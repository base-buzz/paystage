import { CITATIONS, citationIssues, type Citation } from "./citations";
import {
  recordConversion,
  readConversionRows,
  type ConversionEnv,
  type ConversionMetric,
  type ConversionRecord,
} from "./property-conversions";

/**
 * The two conversion producers #1008 left unwired (#1099).
 *
 * `recordConversion` is the one writer for a property conversion. This module decides what a producer has to write:
 *
 *  - **installs** — a scheduled npm-registry sync. npm owns download counts (`api.npmjs.org/downloads`), so the
 *    producer reads the last complete UTC day for every measured package and sums the packages by the property they
 *    belong to. It calls `recordConversion({metric:"installs", property, value, at, evidence})` once per property
 *    whose day reading is new; the run id is the evidence. A re-run for a day already recorded writes nothing.
 *  - **external_citations** — the committed citations ledger (`citations.ts`, #1007). Every citation whose citing URL
 *    is not already in the event log is recorded once with `metric:"external_citations"`, `value:1`, the read date as
 *    `at`, and the citing URL as `evidence`. Re-reading the same ledger writes nothing.
 *
 * The writer has no package column, so the install row is per property (the packages are summed into it) and one row
 * per property per day is the observation. The per-package reads stay in `written`/`skipped` details; inventing a
 * package key in `events` would be the unlabelled number this writer exists to prevent.
 *
 * A registry error or a malformed payload is a named refusal and writes nothing for that run: "npm did not answer" is
 * not "installed zero times", and a number without a source is not a count (rules 3 and 18).
 */

/** One measured npm package and the property whose install count it belongs to. */
export interface InstallPackage {
  package: string;
  property: string;
}

/**
 * The published packages `/api/charts` already measures, mapped to the property they install for.
 *
 * Every package is part of paystage.xyz today; a package that serves another property is added here with that
 * property and the sync then writes a row for it without any other change.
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

/** The citations ledger is 402board's evidence (#1007), so every citation in it counts for that property. */
export const CITATION_PROPERTY = "402board.com";

/** One registry answer: downloads for the last complete UTC day, with npm's own day end as `at`. */
export interface InstallRead {
  package: string;
  property: string;
  downloads: number;
  at: string;
}

export interface ProducerWrite {
  property: string;
  metric: ConversionMetric;
  value: number;
  evidence: string;
}

export interface ProducerOutcome {
  runId: string;
  written: ProducerWrite[];
  /** Deliberately not written, with the reason. Silence here would look like success. */
  skipped: string[];
  errors: string[];
}

export type ProducerFailureReason =
  | "invalid_run_id"
  | "invalid_ledger"
  | "read_failed"
  | "not_configured"
  | "forbidden"
  | "unreachable";

export type ProducerResult =
  | ({ ok: true } & ProducerOutcome)
  | { ok: false; reason: ProducerFailureReason; detail: string };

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

function defaultEnv(): ConversionEnv {
  return {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

/**
 * Read the last complete UTC day of downloads for every package.
 *
 * A package that is not published answers 404: that is a named `read_failed`, not a zero install count.
 */
export async function fetchInstallReads(
  fetchImpl: typeof fetch,
  packages: readonly InstallPackage[] = INSTALL_PACKAGES,
): Promise<{ ok: true; reads: InstallRead[] } | Extract<ProducerResult, { ok: false }>> {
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
 * The latest recorded install reading per property, summing rows that share its newest timestamp.
 *
 * Rows with an unreadable value or timestamp are ignored rather than treated as zero; the record shape comes from
 * `readConversionRows`, which already decodes `amount_usdc` through `asAmount`.
 */
export function lastRunTotals(rows: readonly ConversionRecord[]): Map<string, { value: number; at: string }> {
  const latest = new Map<string, { value: number; at: string }>();
  for (const row of rows) {
    if (row.metric !== "installs" || row.value === null || !Number.isFinite(row.value)) continue;
    const atMs = Date.parse(row.ts);
    if (!Number.isFinite(atMs)) continue;
    const current = latest.get(row.property);
    if (current === undefined) {
      latest.set(row.property, { value: row.value, at: row.ts });
      continue;
    }
    const currentMs = Date.parse(current.at);
    if (atMs > currentMs) latest.set(row.property, { value: row.value, at: row.ts });
    else if (atMs === currentMs) current.value += row.value;
  }
  return latest;
}

export interface SyncOptions {
  /** The run's own id; this is the `evidence` on every install row the run writes. */
  runId: string;
  env?: ConversionEnv;
  fetchImpl?: typeof fetch;
  packages?: readonly InstallPackage[];
  /** Pre-read registry answers for a test or dry run. */
  reads?: readonly InstallRead[];
}

/**
 * Run the installs sync: npm registry → per-property day total → one conversion row per property with a new day.
 *
 * A run writes nothing when every property's day is already recorded (same `at`) or the day's total is zero. A zero
 * is not a conversion observation: writing a row with value zero would increment the conversion row count without an
 * install having happened.
 */
export async function syncNpmInstalls(options: SyncOptions): Promise<ProducerResult> {
  const runId = options.runId.trim();
  if (runId === "") {
    return {
      ok: false,
      reason: "invalid_run_id",
      detail: "a run id is required: it is the evidence on every install row",
    };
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
  if (!history.ok) return { ok: false, reason: history.reason, detail: history.detail };
  if (history.truncated) {
    return {
      ok: false,
      reason: "read_failed",
      detail: "the install history hit the read limit, so the last recorded day cannot be trusted; nothing was written",
    };
  }

  const latest = lastRunTotals(history.rows);
  const totals = new Map<string, { value: number; at: string }>();
  for (const read of reads) {
    if (read.property.trim() === "") {
      return { ok: false, reason: "read_failed", detail: `${read.package} has no property; nothing was written` };
    }
    const property = read.property.trim().toLowerCase();
    const current = totals.get(property) ?? { value: 0, at: read.at };
    current.value += read.downloads;
    current.at = read.at;
    totals.set(property, current);
  }

  const written: ProducerWrite[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  for (const [property, total] of totals) {
    if (total.value === 0) {
      skipped.push(`${property}: the registry reports zero installs for the day, so no conversion was recorded`);
      continue;
    }
    const previous = latest.get(property);
    if (previous !== undefined && previous.at === total.at) {
      skipped.push(`${property}: the day ending ${total.at} is already recorded (${previous.value} installs)`);
      continue;
    }

    const result = await recordConversion(
      { property, metric: "installs", value: total.value, at: total.at, evidence: runId },
      env,
      fetchImpl,
    );
    if (result.ok) {
      written.push({ property, metric: "installs", value: total.value, evidence: runId });
    } else {
      errors.push(`${property}: ${result.reason}: ${result.detail}`);
    }
  }

  return { ok: true, runId, written, skipped, errors };
}

export interface CitationSyncOptions {
  runId: string;
  /** The ledger to read; defaults to the committed `CITATIONS` ledger in `citations.ts`. */
  citations?: readonly Citation[];
  /** Today's ISO date for the ledger's own future-date check; overridable for tests. */
  today?: string;
  env?: ConversionEnv;
  fetchImpl?: typeof fetch;
}

/**
 * Run the citations producer: every ledger entry whose citing URL is not already in `events` becomes one row.
 *
 * The citing URL is both the evidence and the idempotency key. A URL already recorded is skipped even if its quote or
 * read date changed, because a second row would inflate the citation count. An invalid ledger is refused whole
 * rather than partially recorded, matching the citations page's own `assertCitations` behaviour.
 */
export async function syncExternalCitations(options: CitationSyncOptions): Promise<ProducerResult> {
  const runId = options.runId.trim();
  if (runId === "") {
    return {
      ok: false,
      reason: "invalid_run_id",
      detail: "a run id is required: it identifies the run that read the ledger",
    };
  }
  const env = options.env ?? defaultEnv();
  const fetchImpl = options.fetchImpl ?? fetch;
  const citations = options.citations ?? CITATIONS;
  const today = options.today ?? new Date().toISOString().slice(0, 10);

  const issues = citationIssues(citations, today);
  if (issues.length > 0) {
    return {
      ok: false,
      reason: "invalid_ledger",
      detail: `the citations ledger is invalid, so nothing was recorded: ${issues.join("; ")}`,
    };
  }

  const history = await readConversionRows("external_citations", env, fetchImpl);
  if (!history.ok) return { ok: false, reason: history.reason, detail: history.detail };
  if (history.truncated) {
    return {
      ok: false,
      reason: "read_failed",
      detail: "the citations history hit the read limit, so a recorded URL could be missed; nothing was written",
    };
  }

  const recorded = new Set<string>();
  for (const row of history.rows) recorded.add(row.evidence);

  const written: ProducerWrite[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  for (const citation of citations) {
    const url = citation.citingUrl.trim();
    if (recorded.has(url)) {
      skipped.push(`${url}: already recorded`);
      continue;
    }
    if (seen.has(url)) {
      skipped.push(`${url}: duplicated in the ledger`);
      continue;
    }
    seen.add(url);

    const result = await recordConversion(
      {
        property: CITATION_PROPERTY,
        metric: "external_citations",
        value: 1,
        at: `${citation.dateRead.trim()}T00:00:00.000Z`,
        evidence: url,
      },
      env,
      fetchImpl,
    );
    if (result.ok) {
      written.push({
        property: CITATION_PROPERTY,
        metric: "external_citations",
        value: 1,
        evidence: url,
      });
    } else {
      errors.push(`${url}: ${result.reason}: ${result.detail}`);
    }
  }

  return { ok: true, runId, written, skipped, errors };
}
