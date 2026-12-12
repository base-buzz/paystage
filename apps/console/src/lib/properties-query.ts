import "server-only";

import generated from "./properties.generated.json";

/**
 * The seven PayStage properties, and the one column on `/properties` the console has to measure.
 *
 * **The four editorial facts are not typed here.** They are the committed artefact `properties.generated.json`, emitted from the
 * property record by `apps/console/scripts/emit-properties.mjs` — the source of each value is carried in the artefact itself
 * (`docs/plan/properties/<domain>.md · success looks like`, the plan's state cell, and so on). The page renders those strings and
 * nothing it was given inline: a fact typed into JSX could not be traced, and this page exists to show what the record says.
 *
 * A fact the record does not carry is `{ value: null, missing: true, name }`; the page renders `missing` and names it. First date is
 * that case for every property today: `property-value.md` §5.3 and the 2026-12-12 review both say the cell stays blank rather than
 * estimated, and no file records a date the sentence first came true.
 *
 * The measured column is "rows closed (30d)". It needs `loop.items`, and the `loop` schema is not exposed through PostgREST (see
 * `docs/decisions.md`: the schema stays unexposed, so the console reads the host's loop API with a bearer token rather than adding a
 * production-wide schema grant for one read path). One endpoint, per the contract: `GET ${LOOP_API_URL}/telemetry`.
 *
 * **What that endpoint returns** (`bin/loop-api.mjs`): `{ generated_at, hours, sessions, queue }`, plus — since 2026-12-12 — a
 * `properties` array of `{ property, closed_30d, closed_total }` rows and a `properties_basis` sentence. The rows are the loop's own
 * count, so they are mapped straight onto the table and shown with their basis printed verbatim under the column. The drop-if for
 * `#992` found the property dimension is already in `loop.items.raw` (the verbatim backlog block carries `· property:`), so the
 * exact count is a view away rather than a new column; the API's title proxy stays labelled until that view is wired.
 *
 * Older payloads (no `properties` key) keep the previous behaviour: if item rows are present they are counted, otherwise the page shows
 * `—` with the caption that says the API reports totals. A missing key is never read as seven zeros.
 *
 * The failure mode is the one the rest of the admin refuses: a missing credential renders `—` and names the missing thing, never `0`.
 */

export type PropertyState = "live" | "live-but-promise-broken" | "registered-no-site" | "planned";

/** One fact, with the file and field it came from. `missing` is a value the page prints; a blank cell is not. */
export interface PropertyFactValue<T> {
  value: T;
  source: string;
  missing?: boolean;
  name?: string;
}

export interface PropertyRecord {
  domain: string;
  recordFile: string;
  state: PropertyFactValue<PropertyState>;
  successSentence: PropertyFactValue<string>;
  firstDate: PropertyFactValue<string | null>;
  revenue: PropertyFactValue<boolean>;
}

export interface PropertyArtefact {
  generatedFrom: Record<string, string>;
  readOn: string | null;
  counts: { properties: number; missingFacts: number };
  properties: PropertyRecord[];
}

/** The committed artefact, as emitted. The page imports this and never a second copy of the facts. */
export const PROPERTY_ARTEFACT = generated as PropertyArtefact;

/**
 * The property list the plan's drift check compares against. Domains only on purpose: the facts live in the artefact, and a second
 * full copy here is exactly the drift `#737` exists to catch.
 */
export const PROPERTIES: readonly { domain: string }[] = PROPERTY_ARTEFACT.properties.map((property) => ({
  domain: property.domain,
}));

export const COST_NOTE = "not measured yet";
export const LOOP_NOT_CONFIGURED = "loop API not configured";
export const LOOP_NO_ITEM_ROWS = "the loop API reports hourly totals, not item rows";

const LOOP_TIMEOUT_MS = 5_000;
const WINDOW_DAYS = 30;

/** What the page needs from the loop API, and nothing more: a number per property, or the reason it has none. */
export type LoopClosedRows =
  | {
      state: "measured";
      generatedAt: string;
      /** Domain → count. A domain the API did not report is absent, not zero. */
      closed: Readonly<Record<string, number>>;
      /** The API's own basis sentence, or the legacy window note, printed verbatim under the column. */
      caption: string;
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
}

function asIsoDate(value: number): string {
  return new Date(value).toISOString().slice(0, 10);
}

/**
 * The API's per-property rows, mapped onto the domain keys the page uses.
 *
 * `closed_30d` is the loop's own count, so it is used exactly as sent — no arithmetic on it, and no zero invented for a property the
 * response omitted (the row renders `—` instead). Returns `null` when the key is absent or carries nothing usable, which is the older
 * API's shape and falls back to the legacy item-row logic below.
 */
function closedFromProperties(value: unknown): Record<string, number> | null {
  if (!Array.isArray(value)) return null;
  const closed: Record<string, number> = {};
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const domain = typeof row.property === "string" ? row.property.trim().toLowerCase() : "";
    const count = row.closed_30d;
    if (!domain || typeof count !== "number" || !Number.isFinite(count)) continue;
    closed[domain] = Math.max(0, Math.trunc(count));
  }
  return Object.keys(closed).length > 0 ? closed : null;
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
  const generatedAtIso = new Date(asOf).toISOString();

  /*
   * The API's own per-property count first. The basis sentence goes through verbatim — it says "a proxy until loop.items carries a
   * property field", which is the fact the column has to carry.
   */
  const properties = closedFromProperties(payload.properties);
  if (properties) {
    const basis = typeof payload.properties_basis === "string" ? payload.properties_basis : null;
    return {
      state: "measured",
      generatedAt: generatedAtIso,
      closed: properties,
      caption: basis ?? `closed in the last ${WINDOW_DAYS} days`,
    };
  }

  // Older payloads: no per-property rows. Keep the previous behaviour rather than reading the missing key as zeros.
  const since = asOf - WINDOW_DAYS * 24 * 60 * 60 * 1_000;
  const items = closedItems(payload, since);
  if (!items) return { state: "no_item_rows", generatedAt: generatedAtIso };

  const closed: Record<string, number> = {};
  for (const property of PROPERTIES) {
    closed[property.domain] = items.filter((item) => mentions(item.title, property.domain)).length;
  }
  return {
    state: "measured",
    generatedAt: generatedAtIso,
    closed,
    caption: `closed since ${asIsoDate(since)}`,
  };
}
