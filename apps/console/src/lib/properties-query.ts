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
 * **What that endpoint returns** (`bin/loop-api.mjs`): `{ generated_at, hours, sessions, queue }`, plus a `properties` array of
 * `{ property, closed_30d, closed_total, basis }` rows. `#992` gave `loop.items` a real `property` column and the API reads
 * `loop.property_closures`, so each row's `basis` says whether its count came from that column (`exact`), from the title match used
 * before the column existed (`proxy`), or from both (`mixed`). That label is the column's honesty: a number counted from the field is
 * never captioned as a proxy, and a number that still needs the title match says so.
 *
 * Older payloads (no `properties` key, or rows with no `basis`) keep the previous behaviour: a row with no label is read as a proxy
 * because the pre-#992 API only had a title match. If item rows are present they are counted, otherwise the page shows `—` with the
 * caption that says the API reports totals. A missing key is never read as seven zeros, and a property the API omits renders `—`.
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

/** How a count was attributed: from the row's own property field, from its title, or from both. */
export type CountBasis = "exact" | "proxy" | "mixed";

/** One property's measured cell. The basis is part of the number, not a footnote under the table. */
export interface PropertyClosed {
  count: number;
  basis: CountBasis;
}

/** The sentence printed under a measured cell, chosen by the basis the loop API reported. */
export function countBasisNote(basis: CountBasis): string {
  if (basis === "exact") return "counted from loop.items.property — exact";
  if (basis === "mixed") return "property matches, plus title matches for rows with no property";
  return "no property on these rows, so this is a title match — a proxy";
}

/** A property the API answered without a row for: absent is not zero. */
export const PROPERTY_NOT_REPORTED = "the loop API did not report this property";

/** What the page needs from the loop API, and nothing more: a number per property, or the reason it has none. */
export type LoopClosedRows =
  | {
      state: "measured";
      generatedAt: string;
      /** Domain → count and basis. A domain the API did not report is absent, not zero. */
      closed: Readonly<Record<string, PropertyClosed>>;
      /** The overall basis, or the legacy window note, for a caption above/under the column. */
      caption: string;
      basis: CountBasis;
    }
  | { state: "not_configured" }
  | { state: "unreachable" }
  /** The API answered, but the payload carries no per-property rows, so a closure cannot be attributed to a property. */
  | { state: "no_item_rows"; generatedAt: string };

/** The documented shape. Every field is `unknown` because it crosses a network boundary and is validated below. */
interface TelemetryPayload {
  generated_at?: unknown;
  hours?: unknown;
  sessions?: unknown;
  queue?: unknown;
  items?: unknown;
  properties?: unknown;
  properties_basis?: unknown;
}

/** One closed item, as far as this page needs it. */
interface ClosedItem {
  title: string;
  closedAt: number;
  /** The row's own property, when the payload carries it. `null` means the title fallback is the only attribution. */
  property: string | null;
}

function asIsoDate(value: number): string {
  return new Date(value).toISOString().slice(0, 10);
}

/**
 * The API's per-property rows, mapped onto the domain keys the page uses.
 *
 * `closed_30d` is the loop's own count, so it is used exactly as sent — no arithmetic on it, and no zero invented for a property the
 * response omitted (the row renders `—` instead). The `basis` label travels with the number: `exact` only when the loop says the count
 * came from `loop.items.property`; a row without a label is a proxy because that is all the pre-#992 API could measure. Returns `null`
 * when the key is absent or carries nothing usable, which falls back to the legacy item-row logic below.
 */
function closedFromProperties(value: unknown): Record<string, PropertyClosed> | null {
  if (!Array.isArray(value)) return null;
  const closed: Record<string, PropertyClosed> = {};
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const domain = typeof row.property === "string" ? row.property.trim().toLowerCase() : "";
    const count = row.closed_30d;
    if (!domain || typeof count !== "number" || !Number.isFinite(count)) continue;
    closed[domain] = { count: Math.max(0, Math.trunc(count)), basis: countBasis(row) };
  }
  return Object.keys(closed).length > 0 ? closed : null;
}

/** The API's label for one row; anything unrecognised is the proxy the old endpoint measured. */
function countBasis(row: Record<string, unknown>): CountBasis {
  const written = typeof row.basis === "string" ? row.basis.trim().toLowerCase() : "";
  return written === "exact" || written === "mixed" || written === "proxy" ? written : "proxy";
}

/** One label for the whole column: exact only when every reported row is exact. */
function overallBasis(closed: Readonly<Record<string, PropertyClosed>>): CountBasis {
  const kinds = new Set(Object.values(closed).map((entry) => entry.basis));
  if (kinds.size === 1) return [...kinds][0] as CountBasis;
  return "mixed";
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
    const property = typeof row.property === "string" && row.property.trim() ? row.property.trim().toLowerCase() : null;
    if (row.state !== undefined && row.state !== "closed" && row.state !== "done") continue;
    const stamped = row.closed_at ?? row.closedAt;
    const closedAt = typeof stamped === "string" ? Date.parse(stamped) : typeof stamped === "number" ? stamped : Number.NaN;
    if (!Number.isFinite(closedAt) || closedAt < since) continue;
    rows.push({ title, closedAt, property });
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
  const generatedAtIso = new Date(asOf).toISOString();

  /*
   * The API's per-property rows first. Each row labels itself exact/proxy/mixed, and that label — not a sentence typed into this
   * module — decides the caption under the cell, so a count from the property field can never be described as a title match.
   */
  const properties = closedFromProperties(payload.properties);
  if (properties) {
    const basis = overallBasis(properties);
    return {
      state: "measured",
      generatedAt: generatedAtIso,
      closed: properties,
      basis,
      caption: countBasisNote(basis),
    };
  }

  // Older payloads: no per-property rows. Keep the previous behaviour rather than reading the missing key as zeros.
  const since = asOf - WINDOW_DAYS * 24 * 60 * 60 * 1_000;
  const items = closedItems(payload, since);
  if (!items) return { state: "no_item_rows", generatedAt: generatedAtIso };

  // A payload where no row carries a property is pre-#992 throughout: every count is a title match, including a zero.
  const anyProperty = items.some((item) => item.property !== null);
  const closed: Record<string, PropertyClosed> = {};
  for (const property of PROPERTIES) {
    // Exact rows are the ones that carry the field; only a row with no property may fall back to its title.
    const exact = items.filter((item) => item.property === property.domain).length;
    const proxy = items.filter((item) => item.property === null && mentions(item.title, property.domain)).length;
    closed[property.domain] = {
      count: exact + proxy,
      basis: proxy === 0 ? (anyProperty ? "exact" : "proxy") : exact === 0 ? "proxy" : "mixed",
    };
  }
  return {
    state: "measured",
    generatedAt: generatedAtIso,
    closed,
    basis: overallBasis(closed),
    caption: `closed since ${asIsoDate(since)}`,
  };
}
