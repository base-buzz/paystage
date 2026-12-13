import "server-only";

import { PROPERTIES } from "@/lib/properties-query";

/**
 * Conversion counters for the seven properties (#1008).
 *
 * The plan (`docs/plan/property-value.md` §5) asks for **one line per property in the event log** for the
 * conversion its success sentence names. This module is the writer those lines go through, and it exists to make
 * two failures impossible:
 *
 *  1. **An unlabelled number.** `value` cannot be written without an `evidence` string. The event log is where a
 *     published count has to be checkable; a counter row with no evidence is a number with no way back to its cause.
 *  2. **A metric nobody agreed to.** Only `installs`, `external_citations` and `passes_used` are accepted, and an
 *     unknown metric is a named refusal, never a new row shape. The same goes for `property`: the allowed list is
 *     read from `PROPERTIES` in `properties-query.ts`, which is the one place the project's published domains are
 *     written, so this module cannot drift from the page that renders them.
 *
 * ## What the events table can and cannot take today (the drop-if for #1008)
 *
 * The three existing conversion counters are written by `recordEvent` in `apps/hosted/src/telemetry.ts`. Its insert
 * body is the authoritative column list in code: `source`, `tool`, `decision`, `reason_codes`, `network`,
 * `latency_ms`, `amount_usdc`, `pay_to`, `tx_hash`, `payer`, `request_id`, `client_package`, `client_version`,
 * `channel`, `demand_host`, `caller_provenance`, `facilitator_status`, `error_class`. `pageview.ts` writes a
 * narrower row and says in its header that the columns were verified against the live PostgREST schema.
 *
 * **There is no `property` column and no metadata/jsonb field.** `channel` is a directory/listing token (#326) and
 * `demand_host` is a seller host an intel402 caller typed (#662); using either for a property domain would make two
 * different facts share one column and break the report each already feeds. So the drop-if **fires**: a conversion
 * cannot carry its property without the migration that #991 already needs (referrer/destination), and this module
 * does not invent one.
 *
 * That is why `recordConversion` **attempts** the honest row and turns a missing column into a named refusal
 * (`events_missing_column`) instead of dropping the field and writing a row whose property is unknown. The day the
 * migration lands the same call writes the row with no code change. Until then the route refuses, and none of the
 * call sites below is wired:
 *
 *  - **pass-auth path** — `apps/hosted/src/routes/pass-web-service.ts` (Apple Wallet's `ApplePass`-authenticated
 *    web service). It is a different app/Worker with its own tsconfig and dependencies, so it can only call this
 *    through `POST /api/property/conversion`; it is not wired because there is nothing to write yet.
 *  - **listing/install path** — there is no install call site to wire. npm owns download counts
 *    (`api.npmjs.org/downloads`, already read by `app/api/charts/route.ts`); the honest producer is a periodic
 *    ingest of that series, not a page view. External citations have no ledger yet either (`#1007` is that row).
 *    Both producers are blocked by the same missing column.
 *
 * When the migration lands, the columns a conversion row needs are `property text`, `metric text`, `value numeric`
 * and `evidence text` (or one `conversion jsonb` carrying the four); `at` already has a home in `events.ts`,
 * `source` is `our-probe` because the row records our own observation, and `tool`/`decision` are `conversion`.
 */

/** The only metrics this writer accepts. Any other value is refused by name. */
export const CONVERSION_METRICS = ["installs", "external_citations", "passes_used"] as const;
export type ConversionMetric = (typeof CONVERSION_METRICS)[number];

/** The published property list, read from the one place it is written rather than typed again here. */
export const CONVERSION_PROPERTIES: readonly string[] = PROPERTIES.map((property) => property.domain);

const METRIC_LIST = CONVERSION_METRICS.join(", ");
const PROPERTY_LIST = CONVERSION_PROPERTIES.join(", ");

/** What a caller supplies. Every field is `unknown` because it may arrive from a request body. */
export interface ConversionInput {
  property: unknown;
  metric: unknown;
  value: unknown;
  at: unknown;
  evidence: unknown;
}

/** A validated conversion. Only this shape can reach the writer. */
export interface Conversion {
  property: string;
  metric: ConversionMetric;
  value: number;
  /** ISO 8601, normalised from the caller's timestamp. */
  at: string;
  evidence: string;
}

/**
 * Every reason a conversion can be refused, named so an API caller can act on it.
 *
 * `events_missing_column` is the drop-if made visible: the row is correct and the table is not. It is deliberately
 * not `write_failed`, because "the schema needs a migration" and "the write broke" call for different fixes.
 */
export type ConversionRefusalReason =
  | "unknown_metric"
  | "unknown_property"
  | "missing_evidence"
  | "invalid_value"
  | "invalid_at"
  | "not_configured"
  | "events_missing_column"
  | "write_failed"
  | "read_failed";

export interface ConversionRefusal {
  ok: false;
  reason: ConversionRefusalReason;
  /** A sentence that names what was refused and what is accepted. Never a stack trace, never a silent default. */
  detail: string;
  status?: number;
}

export type ConversionResult = ({ ok: true } & Conversion) | ConversionRefusal;

export interface ConversionEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

/**
 * Validate one conversion. Pure, so the refusal rules are the same whether the caller is the route or a test.
 *
 * The order is deliberate: metric first, because a wrong metric is the failure the plan's line is about; property
 * second; evidence before value so a number without a cause is refused even when it is well formed.
 */
export function validateConversion(input: ConversionInput): { ok: true; conversion: Conversion } | ConversionRefusal {
  const metric = typeof input.metric === "string" ? input.metric.trim() : "";
  if (!(CONVERSION_METRICS as readonly string[]).includes(metric)) {
    return {
      ok: false,
      reason: "unknown_metric",
      detail: `metric must be one of: ${METRIC_LIST}`,
    };
  }

  const property = typeof input.property === "string" ? input.property.trim().toLowerCase() : "";
  if (property === "" || !CONVERSION_PROPERTIES.includes(property)) {
    return {
      ok: false,
      reason: "unknown_property",
      detail: `property must be one of the seven published properties: ${PROPERTY_LIST}`,
    };
  }

  if (typeof input.evidence !== "string" || input.evidence.trim() === "") {
    return {
      ok: false,
      reason: "missing_evidence",
      detail: "evidence is required: a conversion row with no evidence is an unlabelled number",
    };
  }

  if (typeof input.value !== "number" || !Number.isInteger(input.value) || input.value < 1) {
    return {
      ok: false,
      reason: "invalid_value",
      detail: "value must be a positive whole number of conversions",
    };
  }

  if (typeof input.at !== "string" || Number.isNaN(Date.parse(input.at))) {
    return {
      ok: false,
      reason: "invalid_at",
      detail: "at must be an ISO 8601 timestamp",
    };
  }

  return {
    ok: true,
    conversion: {
      property,
      metric: metric as ConversionMetric,
      value: input.value,
      at: new Date(input.at).toISOString(),
      evidence: input.evidence.trim(),
    },
  };
}

/**
 * The `events` row one conversion becomes.
 *
 * `source` is `our-probe`: this row is caused by our own collector observing a number, which is exactly what the
 * provenance vocabulary means by that label. It does **not** say the install or citation was ours — the `evidence`
 * string is where that fact lives, because a counter row is a record of an observation, not of traffic.
 * `network` is `none` for the same reason `pageview.ts` uses it: the row happens on no chain and the column is
 * `NOT NULL`, and borrowing a chain id would be a false statement.
 *
 * `property`, `metric`, `value` and `evidence` are the four fields the migration must add; until it does,
 * PostgREST rejects the row and `recordConversion` reports `events_missing_column`.
 */
export function conversionRow(conversion: Conversion): Record<string, unknown> {
  return {
    source: "our-probe",
    tool: "conversion",
    decision: "conversion",
    reason_codes: [],
    network: "none",
    property: conversion.property,
    metric: conversion.metric,
    value: conversion.value,
    evidence: conversion.evidence,
    ts: conversion.at,
  };
}

/** PostgREST's "unknown column" answers, in both spellings seen in this repo (`telemetry.ts` #360). */
const MISSING_COLUMN_PATTERNS = [
  /Could not find the '([a-z_]+)' column/i,
  /column "([a-z_]+)"(?: of [^ ]+)? does not exist/i,
];

function missingColumn(body: string): string | null {
  for (const pattern of MISSING_COLUMN_PATTERNS) {
    const match = pattern.exec(body);
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
}

/**
 * Write **one** `events` row for one conversion, or refuse with a named reason.
 *
 * A refusal writes nothing: validation happens before the fetch, and a rejected insert is never retried without the
 * field that caused it (the `telemetry.ts` allowlist exists for calls; a conversion count that silently drops its
 * property would be the unlabelled number this module is here to prevent). One call is one POST.
 *
 * It never throws: a missing service key, a network failure and a 4xx all end in a `ConversionRefusal`.
 */
export async function recordConversion(
  input: ConversionInput,
  env: ConversionEnv = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  },
  fetchImpl: typeof fetch = fetch,
): Promise<ConversionResult> {
  const validated = validateConversion(input);
  if (!validated.ok) return validated;

  const url = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (url === "" || key === "") {
    return {
      ok: false,
      reason: "not_configured",
      detail:
        "events is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required)",
    };
  }

  try {
    const res = await fetchImpl(`${url}/rest/v1/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: "return=minimal",
      },
      body: JSON.stringify(conversionRow(validated.conversion)),
      cache: "no-store",
    });

    if (res.ok) return { ok: true, ...validated.conversion };

    if (res.status === 400) {
      const body = await res.text().catch(() => "");
      const field = missingColumn(body);
      if (field !== null) {
        return {
          ok: false,
          reason: "events_missing_column",
          detail: `the events table has no '${field}' column: the property-dimension migration must add it before a conversion can be counted (#991/#1008). Nothing was written.`,
          status: res.status,
        };
      }
    }

    return {
      ok: false,
      reason: "write_failed",
      detail: `events rejected the conversion row (HTTP ${res.status})`,
      status: res.status,
    };
  } catch {
    return { ok: false, reason: "write_failed", detail: "events could not be reached; nothing was written" };
  }
}

/** One property's count for one metric over the requested window. */
export interface ConversionCount {
  property: string;
  metric: ConversionMetric;
  /** Number of conversion rows, never the sum of `value` (a value is a delta; rows are observations). */
  rows: number;
  /** The sum of `value`; the number the plan's "one conversion" column shows. */
  total: number;
}

/**
 * Aggregate conversion rows into per-property counts.
 *
 * Pure and defensive: a row outside the allowed metric list or property list is dropped rather than counted under a
 * guess, and the caller can tell "no rows" from "rows we cannot read" by comparing `rows` with the input length.
 */
export function summariseConversions(
  rows: ReadonlyArray<{ property?: unknown; metric?: unknown; value?: unknown }>,
): ConversionCount[] {
  const byKey = new Map<string, ConversionCount>();
  for (const row of rows) {
    const property = typeof row.property === "string" ? row.property.trim().toLowerCase() : "";
    const metric = typeof row.metric === "string" ? row.metric.trim() : "";
    if (!CONVERSION_PROPERTIES.includes(property)) continue;
    if (!(CONVERSION_METRICS as readonly string[]).includes(metric)) continue;
    const value = typeof row.value === "number" && Number.isFinite(row.value) ? row.value : 0;
    const key = `${property}\u0000${metric}`;
    const current = byKey.get(key) ?? { property, metric: metric as ConversionMetric, rows: 0, total: 0 };
    current.rows += 1;
    current.total += value;
    byKey.set(key, current);
  }
  return [...byKey.values()].sort((a, b) => a.property.localeCompare(b.property) || a.metric.localeCompare(b.metric));
}

/** The half-open question the /properties column asks: conversions in a window, per property. */
export interface ConversionWindow {
  /** Inclusive ISO 8601 lower bound. */
  from: string;
  /** Inclusive ISO 8601 upper bound. */
  to: string;
}

export interface ConversionCounts {
  counts: ConversionCount[];
  /** Rows read in the window. Compare with the input length when auditing what an aggregate saw. */
  rows: number;
  /** True when the read hit its page limit, so the totals are a floor rather than a silent undercount. */
  truncated: boolean;
}

export type ConversionReadResult = ({ ok: true } & ConversionCounts) | ConversionRefusal;

/**
 * How many rows one read may transfer. High enough for a season of counters, low enough that PostgREST answers.
 * A hit on this limit sets `truncated`; the route turns that into a sentence rather than printing a total that
 * quietly ignores the tail.
 */
const READ_LIMIT = 10_000;

/**
 * Read the conversion rows in a window and aggregate them per property and metric.
 *
 * This is the query the plan's `/properties` column needs. It filters on `tool=conversion`, which is the value
 * `conversionRow` writes, so it reads the same rows this module writes and nothing else. Like the writer it is
 * blocked by the missing columns today: a PostgREST "unknown column" answer becomes `events_missing_column`, never
 * an empty list (an empty list would say "no conversions", which is a different fact).
 */
export async function readConversionCounts(
  window: ConversionWindow,
  env: ConversionEnv = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  },
  fetchImpl: typeof fetch = fetch,
): Promise<ConversionReadResult> {
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  if (Number.isNaN(from) || Number.isNaN(to) || from > to) {
    return {
      ok: false,
      reason: "read_failed",
      detail: "window.from and window.to must be ISO 8601 timestamps with from <= to",
    };
  }

  const url = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (url === "" || key === "") {
    return {
      ok: false,
      reason: "not_configured",
      detail:
        "events is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required)",
    };
  }

  const query =
    `select=property,metric,value&tool=eq.conversion` +
    `&ts=gte.${encodeURIComponent(new Date(from).toISOString())}` +
    `&ts=lte.${encodeURIComponent(new Date(to).toISOString())}` +
    `&limit=${READ_LIMIT}`;

  try {
    const res = await fetchImpl(`${url}/rest/v1/events?${query}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      if (res.status === 400) {
        const body = await res.text().catch(() => "");
        const field = missingColumn(body);
        if (field !== null) {
          return {
            ok: false,
            reason: "events_missing_column",
            detail: `the events table has no '${field}' column: the property-dimension migration must add it before conversions can be counted (#991/#1008). No count was returned.`,
            status: res.status,
          };
        }
      }
      return {
        ok: false,
        reason: "read_failed",
        detail: `events refused the conversion read (HTTP ${res.status})`,
        status: res.status,
      };
    }

    const body: unknown = await res.json();
    const rows = Array.isArray(body) ? (body as Array<Record<string, unknown>>) : [];
    return { ok: true, counts: summariseConversions(rows), rows: rows.length, truncated: rows.length >= READ_LIMIT };
  } catch {
    return { ok: false, reason: "read_failed", detail: "events could not be reached; no count was returned" };
  }
}

/**
 * One raw conversion row, as much of it as a producer needs to decide whether anything changed.
 *
 * `evidence` is deliberately part of the read: the citations producer uses it as the citing URL, which is how a
 * re-run knows a citation is already recorded. Nothing here is rendered; this is the read side of the counter.
 */
export interface ConversionRecord {
  property?: unknown;
  metric?: unknown;
  value?: unknown;
  evidence?: unknown;
  ts?: unknown;
}

export interface ConversionRecordRead {
  rows: ConversionRecord[];
  /** True when the read hit its page limit; a caller that decides "no change" from a truncated read is wrong. */
  truncated: boolean;
}

/**
 * Read the raw conversion rows for one metric, newest first.
 *
 * `readConversionCounts` answers "how many in a window"; a producer needs "what did the last run write", so it reads
 * the rows themselves. The same missing-column refusal applies: an empty list would say "no conversions yet", which
 * is a different fact from "the schema cannot store one".
 */
export async function readConversionRows(
  metric: ConversionMetric,
  env: ConversionEnv = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  },
  fetchImpl: typeof fetch = fetch,
): Promise<({ ok: true } & ConversionRecordRead) | ConversionRefusal> {
  const url = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (url === "" || key === "") {
    return {
      ok: false,
      reason: "not_configured",
      detail:
        "events is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required)",
    };
  }

  const query =
    `select=property,metric,value,evidence,ts&tool=eq.conversion&metric=eq.${encodeURIComponent(metric)}` +
    `&order=ts.desc&limit=${READ_LIMIT}`;

  try {
    const res = await fetchImpl(`${url}/rest/v1/events?${query}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      if (res.status === 400) {
        const body = await res.text().catch(() => "");
        const field = missingColumn(body);
        if (field !== null) {
          return {
            ok: false,
            reason: "events_missing_column",
            detail: `the events table has no '${field}' column: the property-dimension migration must add it before a producer can compare counts (#991/#1008). Nothing was read.`,
            status: res.status,
          };
        }
      }
      return {
        ok: false,
        reason: "read_failed",
        detail: `events refused the conversion read (HTTP ${res.status})`,
        status: res.status,
      };
    }

    const body: unknown = await res.json();
    const rows = Array.isArray(body) ? (body as ConversionRecord[]) : [];
    return { ok: true, rows, truncated: rows.length >= READ_LIMIT };
  } catch {
    return { ok: false, reason: "read_failed", detail: "events could not be reached; no rows were returned" };
  }
}
