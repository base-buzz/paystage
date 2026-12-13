import "server-only";

import { readCitationLedger } from "./citations";
import {
  CONVERSION_PROPERTIES,
  recordConversion,
  readConversionRows,
  type ConversionEnv,
  type ConversionRefusal,
  type ConversionResult,
  type ConversionRecord,
} from "./property-conversions";

/**
 * The two producers #1008 left unwired (#1099).
 *
 * `recordConversion` is the one writer for a property conversion. This module is the read side that decides whether
 * a producer has anything to write:
 *
 *  - **installs** — a scheduled npm-registry sync. npm owns download counts (`api.npmjs.org/downloads`), so the
 *    honest producer is a daily read of its series, not a page view. One call is made per property and run, with the
 *    run id as `evidence`; the packages are read individually and summed by the property they belong to.
 *    It writes nothing when the count has not changed since the last recorded row: a counter row for "still the same"
 *    would be a second observation pretending to be a conversion, and rules 3/18 say label the number, do not pad it.
 *  - **external_citations** — the citations ledger, one call per citation not already in the event log, with the
 *    citing URL as `evidence`. Idempotent by URL: re-reading the same ledger writes nothing.
 *
 * ## Why the install row is per property, while the fetch is per package
 *
 * The writer's row key is `(property, metric)` and its `evidence` must be the run id. A per-package row therefore
 * cannot be told apart from a sibling package's row on the next run: the producer would have no way to read "the last
 * value for @paystage/mcp" back, and comparing a package total against a property total would over-count. So the sync
 * reads every package separately (one registry request each) and writes one row per property whose day total changed.
 * The per-package split is still in the read and in the detail each refusal names; it is not in the row, because the
 * row has no column for it and inventing one here would be the unlabelled number this writer exists to prevent.
 *
 * ## No number without a source
 *
 * A registry request that fails, a payload with no integer `downloads`, or a property the writer does not accept is
 * an error and the sync writes nothing for the affected property. It is never a zero: "npm did not answer" and "the
 * package was installed zero times" are different facts, and only the second is a count.
 */

/** One published npm package and the property whose install count it belongs to. */
export interface InstallPackage {
  package: string;
  property: string;
}

/**
 * The published packages this project measures, and the property each one installs for.
 *
 * The list is the same set `/api/charts` already reads (`PACKAGES` there), so the two surfaces cannot disagree about
 * which packages are counted. Every package currently belongs to `paystage.xyz`; a package that serves another
 * property is added here with that property, and the sync then writes a row for it without any other change.
 */
export const INSTALL_PACKAGES: readonly InstallPackage[] = [
  { package: "@paystage/mcp", property: "paystage.xyz" },
  { package: "@paystage/preflight", property: "paystage.xyz" },
  { package: "@paystage/policy", property: "paystage.xyz" },
  { package: "@paystage/velocity", property: "paystage.xyz" },
  { package: "@paystage/auth-watch", property: "paystage.xyz" },
  { package: "@paystage/trade-preflight", property: "paystage.xyz" },
  { package: "@paystage/x402-guard", property: "paystage.xyz" },
  { package: "@paystage/x-evm", property: "paystage.xyz" },
  { package: "@paystage/skill", property: "paystage.xyz" },
  { package: "@paystage/ai-sdk", property: "paystage.xyz" },
];

/** One registry answer: the downloads for the day the sync covered. */
export interface InstallRead {
  package: string;
  property: string;
  downloads: number;
  /** ISO 8601 end of the covered day, from npm's own `end` field — never computed from a clock by hand. */
  at: string;
}

export interface ProducerWrite {
  property: string;
  metric: "installs" | "external_citations";
  value: number;
  evidence: string;
}

/** What a run did, whether or not it wrote: the route and the script both print this rather than a bare status. */
export interface ProducerOutcome {
  runId: string;
  written: ProducerWrite[];
  /** What was deliberately not written, with the reason. Silence here would look like success. */
  skipped: string[];
  errors: string[];
}

export type ProducerResult = ({ ok: true } & ProducerOutcome) | ConversionRefusal;

const NPM_POINT = "https://api.npmjs.org/downloads/point/last-day";

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function dayEnd(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const start = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(start)) return null;
  return new Date(start + 86_400_000 - 1).toISOString();
}

/**
 * Read the last complete UTC day of downloads for every package.
 *
 * `last-day` is a complete day (npm's series, not ours), so a daily run covers a non-overlapping window and the sum
 * of the rows over time is the install count, not a multiple of it. A package that is not on npm answers 404: that
 * is reported as an error rather than counted as zero, because "not published" is not "installed zero times".
 */
export async function fetchInstallReads(
  fetchImpl: typeof fetch,
  packages: readonly InstallPackage[] = INSTALL_PACKAGES,
): Promise<{ ok: true; reads: InstallRead[] } | ConversionRefusal> {
  const reads: InstallRead[] = [];
  for (const entry of packages) {
    let res: Response;
    try {
      res = await fetchImpl(`${NPM_POINT}/${encodeURIComponent(entry.package)}`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
    } catch {
      return {
        ok: false,
        reason: "read_failed",
        detail: `the npm registry could not be reached for ${entry.package}; no installs were written`,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        reason: "read_failed",
        detail: `the npm registry answered HTTP ${res.status} for ${entry.package}; no installs were written`,
      };
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return {
        ok: false,
        reason: "read_failed",
        detail: `the npm registry returned unreadable JSON for ${entry.package}; no installs were written`,
      };
    }
    const payload = body !== null && typeof body === "object" ? (body as Record<string, unknown>) : null;
    const at = dayEnd(payload?.end);
    if (payload === null || !isCount(payload.downloads) || at === null) {
      return {
        ok: false,
        reason: "read_failed",
        detail: `the npm registry payload for ${entry.package} has no integer downloads and a day end; no installs were written`,
      };
    }
    reads.push({ package: entry.package, property: entry.property, downloads: payload.downloads, at });
  }
  return { ok: true, reads };
}

/**
 * The value of each property's most recent run, from the rows that run wrote.
 *
 * Rows are read newest first. The rows sharing the newest `ts` for a property are one run's observations; their sum
 * is what the next run compares against. Rows from an older run are ignored, so the comparison is "did the last run
 * already record this reading", not "has this property ever recorded a bigger number".
 */
export function lastRunTotals(rows: readonly ConversionRecord[]): Map<string, { value: number; at: string }> {
  const latest = new Map<string, { value: number; at: string }>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.metric !== "installs") continue;
    if (typeof row.property !== "string" || !CONVERSION_PROPERTIES.includes(row.property)) continue;
    if (typeof row.ts !== "string") continue;
    const property = row.property;
    // Rows are ordered newest first, so the first timestamp seen for a property is that property's latest run.
    if (!seen.has(property)) {
      seen.add(property);
      latest.set(property, { value: 0, at: row.ts });
    }
    const entry = latest.get(property);
    if (entry === undefined || entry.at !== row.ts) continue;
    if (typeof row.value === "number" && Number.isFinite(row.value)) entry.value += row.value;
  }
  return latest;
}

export interface SyncOptions {
  /** The run's own id; this is the `evidence` on every row the run writes. */
  runId: string;
  env?: ConversionEnv;
  fetchImpl?: typeof fetch;
  packages?: readonly InstallPackage[];
  /** The already-read registry answers, for a caller that fetched them separately (a test or a dry run). */
  reads?: readonly InstallRead[];
}

function defaultEnv(): ConversionEnv {
  return {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

/**
 * Run the installs sync: registry → per-property day total → one conversion row per changed property.
 *
 * A run with no change writes nothing. "No change" is either a zero total for the day or a total equal to the value
 * of the property's latest recorded run. The returned `skipped` list names which one applied per property.
 */
export async function syncNpmInstalls(options: SyncOptions): Promise<ProducerResult> {
  const runId = options.runId.trim();
  if (runId === "") {
    return { ok: false, reason: "invalid_at", detail: "a run id is required: it is the evidence on every install row" };
  }
  const env = options.env ?? defaultEnv();
  const fetchImpl = options.fetchImpl ?? fetch;

  let reads: readonly InstallRead[];
  if (options.reads !== undefined) {
    reads = options.reads;
  } else {
    const fetched = await fetchInstallReads(fetchImpl, options.packages ?? INSTALL_PACKAGES);
    if (!fetched.ok) return fetched;
    reads = fetched.reads;
  }

  const history = await readConversionRows("installs", env, fetchImpl);
  if (!history.ok) return history;
  if (history.truncated) {
    return {
      ok: false,
      reason: "read_failed",
      detail: "the install history hit the read limit, so the last run's value cannot be trusted; nothing was written",
    };
  }

  const latest = lastRunTotals(history.rows);
  const totals = new Map<string, { value: number; at: string }>();
  for (const read of reads) {
    if (!CONVERSION_PROPERTIES.includes(read.property)) {
      return {
        ok: false,
        reason: "unknown_property",
        detail: `${read.package} is mapped to ${read.property}, which is not one of the seven published properties; nothing was written`,
      };
    }
    const current = totals.get(read.property) ?? { value: 0, at: read.at };
    current.value += read.downloads;
    totals.set(read.property, current);
  }

  const written: ProducerWrite[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  for (const [property, total] of totals) {
    if (total.value === 0) {
      skipped.push(`${property}: the registry reports no installs for the day, so a count would be an empty observation`);
      continue;
    }
    const previous = latest.get(property);
    if (previous !== undefined && previous.value === total.value) {
      skipped.push(`${property}: unchanged since the last recorded value (${previous.value})`);
      continue;
    }

    const result: ConversionResult = await recordConversion(
      { property, metric: "installs", value: total.value, at: total.at, evidence: runId },
      env,
      fetchImpl,
    );
    if (result.ok) {
      written.push({ property, metric: "installs", value: result.value, evidence: result.evidence });
    } else {
      errors.push(`${property}: ${result.reason}: ${result.detail}`);
    }
  }

  return { ok: true, runId, written, skipped, errors };
}

export interface CitationSyncOptions {
  runId: string;
  /** The raw ledger document. The route passes the imported file; a test passes a fixture. */
  ledger?: unknown;
  env?: ConversionEnv;
  fetchImpl?: typeof fetch;
}

/**
 * Run the citations producer: every citation in the ledger that is not already in the event log becomes one row.
 *
 * Idempotency is the citing URL itself, because that is what the writer stores as `evidence`. A re-run with the same
 * ledger reads the existing evidence set and writes nothing; a citation whose URL is already recorded is skipped even
 * if its quote or read date changed, because a second row for the same URL would inflate the count.
 */
export async function syncExternalCitations(options: CitationSyncOptions): Promise<ProducerResult> {
  const runId = options.runId.trim();
  if (runId === "") {
    return { ok: false, reason: "invalid_at", detail: "a run id is required: it identifies the run that read the ledger" };
  }
  const env = options.env ?? defaultEnv();
  const fetchImpl = options.fetchImpl ?? fetch;

  const ledger = readCitationLedger(options.ledger);
  const history = await readConversionRows("external_citations", env, fetchImpl);
  if (!history.ok) return history;
  if (history.truncated) {
    return {
      ok: false,
      reason: "read_failed",
      detail: "the citations history hit the read limit, so a recorded URL could be missed; nothing was written",
    };
  }

  const recorded = new Set<string>();
  for (const row of history.rows) {
    if (typeof row.evidence === "string" && row.evidence.trim() !== "") recorded.add(row.evidence.trim());
  }

  const written: ProducerWrite[] = [];
  const skipped: string[] = [];
  const errors: string[] = [...ledger.problems];
  const seen = new Set<string>();

  for (const citation of ledger.citations) {
    if (recorded.has(citation.url)) {
      skipped.push(`${citation.url}: already recorded`);
      continue;
    }
    if (seen.has(citation.url)) {
      skipped.push(`${citation.url}: duplicated in the ledger`);
      continue;
    }
    seen.add(citation.url);
    const result = await recordConversion(
      {
        property: citation.property,
        metric: "external_citations",
        value: 1,
        at: `${citation.readAt}T00:00:00.000Z`,
        evidence: citation.url,
      },
      env,
      fetchImpl,
    );
    if (result.ok) {
      written.push({ property: citation.property, metric: "external_citations", value: result.value, evidence: result.evidence });
    } else {
      errors.push(`${citation.url}: ${result.reason}: ${result.detail}`);
    }
  }

  return { ok: true, runId, written, skipped, errors };
}
