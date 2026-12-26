/**
 * Conversion counters for the properties (#1008).
 *
 * The property plan (`docs/plan/property-value.md` §5) says every property's named conversion must exist in the event
 * log, and that `installs`, `external citations` and `passes used` still have no writer. This module is that writer,
 * plus the windowed read the admin needs. It writes to `public.events` — the table the rest of the project already
 * uses — and invents no second store.
 *
 * **The row shape, and why it can be read.** `public.events` has no generic `metric`/`value`/`evidence` columns, so
 * the conversion uses the columns that do exist:
 *
 * | argument | column | note |
 * |---|---|---|
 * | `property` | `referrer` | the #991 property dimension; the property the conversion counts towards |
 * | `metric` | `tool` | one of `installs`, `external_citations`, `passes_used` |
 * | `value` | `amount_usdc` | the numeric slot; `decision = "conversion"` keeps it out of every money read |
 * | `at` | `ts` | the instant the conversion happened, not when it was written |
 * | `evidence` | `request_id` | an opaque reference (a citation URL, a release tag, a pass serial), never a person |
 *
 * `decision = "conversion"` and `source = "property-conversion"` are the two filters a reader uses, and they are why
 * the reused numeric column cannot leak into "USDC settled": every money query in the console selects by `decision`
 * first (`settled` / `pay` / `do_not_pay`). The same convention `pageview.ts` uses for `source = "landing"` and the UA
 * class in `caller_provenance` applies here: an existing column, documented and isolated by a writer-specific value.
 *
 * **Refusals are values, not exceptions.** A counter written on a payment or pass path must never throw into that
 * path, so every failure is a `{ ok: false, reason }` result. An unknown metric, a missing/blank property, an invalid
 * value, an unparseable instant and missing evidence are all refusals — and a missing property is **never** defaulted
 * to `paystage.xyz`. The property allowlist is deliberately absent: a new property should not need a code change, but a
 * blank one must be refused rather than guessed.
 */
import { asAmount } from "./numeric";

export const CONVERSION_METRICS = ["installs", "external_citations", "passes_used"] as const;
export type ConversionMetric = (typeof CONVERSION_METRICS)[number];

/** The writer-specific `source` and `decision` a conversion row carries. Both are read as filters, so they are stable. */
export const CONVERSION_SOURCE = "property-conversion";
export const CONVERSION_DECISION = "conversion";

/** `day` is the last 24 hours, `week` the last 7 days. The API and the admin use the same two values. */
export type ConversionWindow = "day" | "week";

const WINDOW_MS: Record<ConversionWindow, number> = {
  day: 24 * 60 * 60 * 1_000,
  week: 7 * 24 * 60 * 60 * 1_000,
};

/** The event row this module writes. Only the columns above are set; everything else is left to the table's defaults. */
export interface ConversionRow {
  source: string;
  tool: ConversionMetric;
  decision: string;
  reason_codes: string[];
  network: string;
  referrer: string;
  amount_usdc: number;
  ts: string;
  request_id: string;
  caller_provenance: string;
}

export interface ConversionInput {
  property: unknown;
  metric: unknown;
  value: unknown;
  at: unknown;
  evidence: unknown;
}

export type ConversionRefusalReason =
  | "unknown_metric"
  | "missing_property"
  | "invalid_value"
  | "invalid_at"
  | "missing_evidence"
  | "not_configured"
  | "write_failed"
  | "unreachable";

export type ConversionResult =
  | { ok: true; row: ConversionRow }
  | { ok: false; reason: ConversionRefusalReason; detail: string };

export interface ConversionEnv {
  url?: string;
  key?: string;
}

const REFUSAL_DETAIL: Record<Exclude<ConversionRefusalReason, "unreachable">, string> = {
  unknown_metric: `A conversion metric must be one of ${CONVERSION_METRICS.join(", ")}.`,
  missing_property: "A property is required. The writer never defaults one to paystage.xyz.",
  invalid_value: "A conversion value must be a finite number greater than or equal to zero.",
  invalid_at: "The conversion instant must be a valid ISO 8601 timestamp or a Date.",
  missing_evidence: "A conversion needs an evidence reference; a bare count is not evidence.",
  not_configured: "The events table is not configured on this deployment, so nothing was written.",
  write_failed: "The events table refused the conversion row, so nothing was recorded.",
};

function refusal(reason: Exclude<ConversionRefusalReason, "unreachable">): { ok: false; reason: ConversionRefusalReason; detail: string } {
  return { ok: false, reason, detail: REFUSAL_DETAIL[reason] };
}

/**
 * Validate the five arguments and build the row. Exported so the row shape is testable without a network call.
 *
 * A missing or blank property is `missing_property`, never `paystage.xyz`: the row's done-when exists because the
 * default is the bug, so the code cannot contain that default at all.
 */
export function buildConversionRow(input: ConversionInput): ConversionResult {
  const metric = input.metric;
  if (typeof metric !== "string" || !(CONVERSION_METRICS as readonly string[]).includes(metric)) {
    return refusal("unknown_metric");
  }

  if (typeof input.property !== "string" || input.property.trim() === "") {
    return refusal("missing_property");
  }
  const property = input.property.trim().toLowerCase();

  if (typeof input.value !== "number" || !Number.isFinite(input.value) || input.value < 0) {
    return refusal("invalid_value");
  }

  const parsedAt =
    input.at instanceof Date
      ? input.at.getTime()
      : typeof input.at === "string" || typeof input.at === "number"
        ? new Date(input.at).getTime()
        : Number.NaN;
  if (!Number.isFinite(parsedAt)) {
    return refusal("invalid_at");
  }

  if (typeof input.evidence !== "string" || input.evidence.trim() === "") {
    return refusal("missing_evidence");
  }

  return {
    ok: true,
    row: {
      source: CONVERSION_SOURCE,
      tool: metric as ConversionMetric,
      decision: CONVERSION_DECISION,
      reason_codes: [],
      network: "none",
      referrer: property,
      amount_usdc: input.value,
      ts: new Date(parsedAt).toISOString(),
      request_id: input.evidence.trim(),
      caller_provenance: "unknown",
    },
  };
}

function defaultEnv(): ConversionEnv {
  return {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

/**
 * Write exactly one `events` row for one conversion.
 *
 * Returns `{ ok: true, row }` when the insert was accepted and a refusal otherwise. It never throws: a conversion
 * recorded on the pass path must not be able to fail a pass response.
 */
export async function recordConversion(
  input: ConversionInput,
  env: ConversionEnv = defaultEnv(),
  fetchImpl: typeof fetch = fetch,
): Promise<ConversionResult> {
  const built = buildConversionRow(input);
  if (!built.ok) return built;

  const base = (env.url ?? "").replace(/\/+$/, "");
  const key = env.key ?? "";
  if (base === "" || key === "") return refusal("not_configured");

  try {
    const res = await fetchImpl(`${base}/rest/v1/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: "return=minimal",
      },
      body: JSON.stringify(built.row),
      cache: "no-store",
    });
    if (!res.ok) return refusal("write_failed");
    return built;
  } catch {
    return { ok: false, reason: "unreachable", detail: "The events table could not be reached, so nothing was written." };
  }
}

/** The event row as the windowed read needs it. */
interface ConversionReadRow {
  referrer?: unknown;
  amount_usdc?: unknown;
}

export interface ConversionCount {
  property: string;
  /** Number of conversion rows for the property in the window. */
  count: number;
  /** The sum of `value` across those rows; a count of one is not the same as one conversion of value ten. */
  value: number;
}

export type ConversionCountsResult =
  | { ok: true; window: ConversionWindow; since: string; until: string; counts: ConversionCount[] }
  | { ok: false; reason: "not_configured" | "forbidden" | "unreachable" | "too_large" };

const PAGE_SIZE = 1_000;
/** A runaway guard, not a normal ceiling: conversions are far rarer than requests. Hitting it is named, never truncated. */
const MAX_PAGES = 20;

/**
 * Per-property conversion counts for a window.
 *
 * PostgREST's aggregate syntax is disabled on the deployed surface (`PGRST123`) and its row cap is 1,000, so this
 * follows the console's existing read convention (`admin-overview.ts`): a narrow ordered select over a bounded range,
 * paginated, grouped in memory. A row with no `referrer` is skipped rather than bucketed as `unknown`, because a
 * conversion that cannot be attributed to a property is not that property's count.
 */
export async function readConversionCounts(
  options: {
    window: ConversionWindow;
    now?: Date;
    env?: ConversionEnv;
    fetchImpl?: typeof fetch;
  } = { window: "day" },
): Promise<ConversionCountsResult> {
  const env = options.env ?? defaultEnv();
  const base = (env.url ?? "").replace(/\/+$/, "");
  const key = env.key ?? "";
  if (base === "" || key === "") return { ok: false, reason: "not_configured" };

  const untilMs = (options.now ?? new Date()).getTime();
  if (!Number.isFinite(untilMs)) return { ok: false, reason: "unreachable" };
  const sinceMs = untilMs - WINDOW_MS[options.window];
  const since = new Date(sinceMs).toISOString();
  const until = new Date(untilMs).toISOString();

  const fetchImpl = options.fetchImpl ?? fetch;
  const counts = new Map<string, ConversionCount>();

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query =
      `select=referrer,amount_usdc::text&decision=eq.${CONVERSION_DECISION}` +
      `&ts=gte.${encodeURIComponent(since)}&ts=lt.${encodeURIComponent(until)}` +
      `&order=ts.asc&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`;

    let rows: ConversionReadRow[];
    try {
      const res = await fetchImpl(`${base}/rest/v1/events?${query}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) return { ok: false, reason: "forbidden" };
      if (!res.ok) return { ok: false, reason: "unreachable" };
      rows = (await res.json()) as ConversionReadRow[];
      if (!Array.isArray(rows)) return { ok: false, reason: "unreachable" };
    } catch {
      return { ok: false, reason: "unreachable" };
    }

    for (const row of rows) {
      if (typeof row.referrer !== "string" || row.referrer.trim() === "") continue;
      const property = row.referrer.trim().toLowerCase();
      const value = asAmount(row.amount_usdc);
      if (value === null) continue;
      const current = counts.get(property) ?? { property, count: 0, value: 0 };
      current.count += 1;
      current.value += value;
      counts.set(property, current);
    }

    if (rows.length < PAGE_SIZE) {
      return {
        ok: true,
        window: options.window,
        since,
        until,
        counts: [...counts.values()].sort((a, b) => a.property.localeCompare(b.property)),
      };
    }
  }

  return { ok: false, reason: "too_large" };
}

/** One existing conversion row as a producer needs it to decide whether anything changed. */
export interface ConversionRecord {
  property: string;
  metric: ConversionMetric;
  /** Decoded with `asAmount`; `null` when the stored cell cannot be read (never coerced to zero). */
  value: number | null;
  /** The row's `request_id`, i.e. the evidence the writer recorded. */
  evidence: string;
  ts: string;
}

export type ConversionRowsResult =
  | { ok: true; rows: ConversionRecord[]; truncated: boolean }
  | {
      ok: false;
      reason: "not_configured" | "forbidden" | "unreachable";
      detail: string;
    };

/**
 * Read the raw conversion rows for one metric, newest first (#1099).
 *
 * A producer cannot decide "nothing changed" from a windowed count: it needs the rows the last run wrote. This is
 * the same narrow PostgREST read as `readConversionCounts`, paginated for the same reason (PostgREST caps a response
 * at 1,000 rows), and it reports `truncated` so a caller that would infer "nothing new" from a partial list can fail
 * closed instead of writing a duplicate. The read only selects rows this module wrote (`decision = conversion`).
 */
export async function readConversionRows(
  metric: ConversionMetric,
  env: ConversionEnv = defaultEnv(),
  fetchImpl: typeof fetch = fetch,
): Promise<ConversionRowsResult> {
  const base = (env.url ?? "").replace(/\/+$/, "");
  const key = env.key ?? "";
  if (base === "" || key === "") {
    return {
      ok: false,
      reason: "not_configured",
      detail: "The events table is not configured on this deployment, so no conversion history was read.",
    };
  }

  const rows: ConversionRecord[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query =
      `select=referrer,amount_usdc::text,tool,request_id,ts&decision=eq.${CONVERSION_DECISION}` +
      `&tool=eq.${encodeURIComponent(metric)}&order=ts.desc&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`;

    let raw: unknown;
    try {
      const res = await fetchImpl(`${base}/rest/v1/events?${query}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          reason: "forbidden",
          detail: `The events table refused the conversion history read for ${metric} (HTTP ${res.status}).`,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          reason: "unreachable",
          detail: `The events table could not be read for ${metric} (HTTP ${res.status}).`,
        };
      }
      raw = await res.json();
    } catch {
      return {
        ok: false,
        reason: "unreachable",
        detail: `The events table could not be reached for the ${metric} history read.`,
      };
    }
    if (!Array.isArray(raw)) {
      return { ok: false, reason: "unreachable", detail: `The ${metric} history read was not a JSON array.` };
    }

    for (const entry of raw) {
      const row = entry !== null && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
      if (row === null) continue;
      const property = typeof row.referrer === "string" ? row.referrer.trim().toLowerCase() : "";
      const evidence = typeof row.request_id === "string" ? row.request_id.trim() : "";
      const ts = typeof row.ts === "string" ? row.ts.trim() : "";
      if (property === "" || evidence === "" || ts === "" || row.tool !== metric) continue;
      rows.push({ property, metric, value: asAmount(row.amount_usdc), evidence, ts });
    }

    if (raw.length < PAGE_SIZE) return { ok: true, rows, truncated: false };
  }

  return { ok: true, rows, truncated: true };
}
