import "server-only";

/**
 * The seven PayStage properties, and the one column on `/properties` the console has to measure.
 *
 * The static facts (state, the success sentence, the first date, whether the sentence is about money) are a product decision, not a
 * query: they are written here once so the page cannot drift from the table the operator approved on 2026-12-12. A property's success
 * sentence is its objective, and the first date is the date that objective first came true — `null` when it never has, never an estimate.
 *
 * The measured column is "rows closed (30d)". It needs `loop.items`, and the `loop` schema is not exposed through PostgREST (see
 * `docs/decisions.md`: the schema stays unexposed, so the console reads the host's loop API with a bearer token rather than adding a
 * production-wide schema grant for one read path). One endpoint, per the contract: `GET ${LOOP_API_URL}/telemetry`.
 *
 * **What that endpoint actually returns today** (`bin/loop-api.mjs`, read 2026-12-12): `{ generated_at, hours, sessions, queue }`, where
 * `hours` is the `loop.loop_perf_hourly` roll-up (48 hours of *totals*), `sessions` is `loop.session_live`, and `queue` is
 * `select state, count(*) from loop.items group by 1` — counts, with no titles and no `closed_at`. So a per-property count cannot be
 * attributed from today's payload, and this module says so (`state: "no_item_rows"`) instead of turning a project-wide total into seven
 * invented ones. If the payload ever carries item rows (an `items` array, or rows in `queue`), they are counted here and the page starts
 * showing numbers with no page change.
 *
 * The failure mode is the one the rest of the admin refuses: a missing credential renders `—` and names the missing thing, never `0`.
 */

export type PropertyState = "live" | "live-but-promise-broken" | "registered-no-site" | "planned";

export interface PropertyFact {
  /** The domain as it is written in the table: no scheme, no trailing slash. */
  domain: string;
  state: PropertyState;
  /** The property's own objective, verbatim. Never a summary of it. */
  successSentence: string;
  /** ISO `YYYY-MM-DD` the sentence first came true, or `null` when it never has. A blank is a fact, not a gap. */
  firstDate: string | null;
  /** True when the success sentence is about money rather than use. Only mint402 is. */
  revenue: boolean;
}

export const PROPERTIES: readonly PropertyFact[] = [
  {
    domain: "paystage.xyz",
    state: "live",
    successSentence: "a package installed and a guard actually run — not a page view",
    firstDate: null,
    revenue: false,
  },
  {
    domain: "402board.com",
    state: "live",
    successSentence:
      "cited by someone outside the project, refreshed every 15 seconds, with the join gap stated on the page",
    firstDate: null,
    revenue: false,
  },
  {
    domain: "vouchguard.app",
    state: "live",
    successSentence: "a pass issued, used for a real purchase, and its limit respected",
    firstDate: null,
    revenue: false,
  },
  {
    domain: "intel402.xyz",
    state: "live-but-promise-broken",
    successSentence: "a first paid intelligence call, and a provenance page that resolves to a snapshot",
    firstDate: null,
    revenue: false,
  },
  {
    domain: "the402pump.fun",
    state: "live",
    successSentence: "endpoints launched, agents pointed at them, and real settlements behind the leaderboard",
    firstDate: null,
    revenue: false,
  },
  {
    domain: "mint402.xyz",
    state: "registered-no-site",
    successSentence: "the first hosted seller serving a paid record that is not ours",
    firstDate: null,
    revenue: true,
  },
  {
    domain: "sift402.com",
    state: "planned",
    successSentence: "a served record resolves to an R2 object and a snapshot_id, visible on one screen",
    firstDate: null,
    revenue: false,
  },
] as const;

export const FIRST_DATE_NOTE =
  "First date is blank where the sentence has never been true; a blank is a fact, not a gap.";

export const COST_NOTE = "not measured yet";
export const LOOP_NOT_CONFIGURED = "loop API not configured";
export const LOOP_NO_ITEM_ROWS = "the loop API reports hourly totals, not item rows";

const LOOP_TIMEOUT_MS = 5_000;
const WINDOW_DAYS = 30;

/** What the page needs from the loop API, and nothing more: a number per property, or the reason it has none. */
export type LoopClosedRows =
  | { state: "measured"; generatedAt: string; since: string; closed: Readonly<Record<string, number>> }
  | { state: "not_configured" }
  | { state: "unreachable" }
  /** The API answered, but the payload carries no item rows, so a closure cannot be attributed to a property. */
  | { state: "no_item_rows"; generatedAt: string };

/** The documented shape. Every field is `unknown` because it crosses a network boundary and is validated below. */
interface TelemetryPayload {
  generated_at?: unknown;
  hours?: unknown;
  sessions?: unknown;
  queue?: unknown;
  items?: unknown;
}

/** One closed item, as far as this page needs it. */
interface ClosedItem {
  title: string;
  closedAt: number;
}

function asIsoDate(value: number): string {
  return new Date(value).toISOString().slice(0, 10);
}

/**
 * Read the closed items out of a telemetry payload.
 *
 * Today's `/telemetry` returns `queue` as `[{ state, n }]` count rows, which this filters out for want of a title or a closing date. The
 * `items` array is not in the current contract either; both are read so a payload that starts carrying rows is counted rather than
 * ignored. Returns `null` when there is nothing row-shaped to count.
 */
function closedItems(payload: TelemetryPayload, since: number): ClosedItem[] | null {
  const candidates = [payload.items, payload.queue].flatMap((value) => (Array.isArray(value) ? value : []));
  const rows: ClosedItem[] = [];
  let itemShaped = false;
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const row = candidate as Record<string, unknown>;
    const title = typeof row.title === "string" ? row.title : null;
    if (!title) continue;
    itemShaped = true;
    if (row.state !== undefined && row.state !== "closed" && row.state !== "done") continue;
    const stamped = row.closed_at ?? row.closedAt;
    const closedAt = typeof stamped === "string" ? Date.parse(stamped) : typeof stamped === "number" ? stamped : Number.NaN;
    if (!Number.isFinite(closedAt) || closedAt < since) continue;
    rows.push({ title, closedAt });
  }
  return itemShaped ? rows : null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Does an item title mention this property? The domain itself, or the domain's first label as a whole word — a title saying
 * "mint402" is about mint402.xyz, while a title saying "paystages" is not about paystage.xyz.
 */
function mentions(title: string, domain: string): boolean {
  const lower = title.toLowerCase();
  if (lower.includes(domain.toLowerCase())) return true;
  const label = domain.split(".")[0]?.toLowerCase() ?? "";
  if (label.length < 4) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(label)}([^a-z0-9]|$)`).test(lower);
}

/**
 * The one read the page does. A failure of any kind is a named state, never a number: an unreachable endpoint and an empty queue are
 * different facts, and a `0` here would publish the second when the first is true.
 */
export async function readLoopClosedRows(): Promise<LoopClosedRows> {
  const base = process.env.LOOP_API_URL?.trim();
  const token = process.env.LOOP_API_TOKEN?.trim();
  if (!base || !token) return { state: "not_configured" };

  let payload: TelemetryPayload;
  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/telemetry`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
    if (!response.ok) return { state: "unreachable" };
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") return { state: "unreachable" };
    payload = body as TelemetryPayload;
  } catch {
    // A missing host, a refused token, a timeout, invalid JSON — one unreachable state. The page names it.
    return { state: "unreachable" };
  }

  const generatedAt = typeof payload.generated_at === "string" ? payload.generated_at : null;
  const asOf = generatedAt ? Date.parse(generatedAt) : Number.NaN;
  if (!Number.isFinite(asOf)) return { state: "unreachable" };

  const since = asOf - WINDOW_DAYS * 24 * 60 * 60 * 1_000;
  const items = closedItems(payload, since);
  if (!items) return { state: "no_item_rows", generatedAt: new Date(asOf).toISOString() };

  const closed: Record<string, number> = {};
  for (const property of PROPERTIES) {
    closed[property.domain] = items.filter((item) => mentions(item.title, property.domain)).length;
  }
  return {
    state: "measured",
    generatedAt: new Date(asOf).toISOString(),
    since: asIsoDate(since),
    closed,
  };
}
