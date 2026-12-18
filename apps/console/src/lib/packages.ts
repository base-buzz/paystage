/**
 * The `/admin/packages` answer: is anyone actually *calling* a package, or are we counting installs?
 *
 * A download is not a call (#52), and a call is not a user. This module is the pure half of the page: it
 * turns `public.events` rows into one row per published package, and it is deliberately separate from the
 * Supabase read so the definition can be tested without a database.
 *
 * **The definition, written down so it cannot drift (#1113).** A *real* (external) call is an evaluated
 * call that carries a `client_package` and whose provenance is **not** `our-probe`, `dev-loadgen` or
 * `operator-agent`. The stored vocabulary has two shapes — `events.caller_provenance`
 * (`own-ci | own-loadgen | own-probe | unknown`) and `events.source`
 * (`dev-loadgen | our-probe | operator-agent | unknown-agent`, plus legacy aliases) — so both are read.
 * `unknown-agent` **is counted**: it is the absence of a label, not a claim that the caller is external.
 * An install that never calls is invisible here, and the page says so rather than implying silence means
 * nobody installed it.
 *
 * The npm figure is shown beside the calls, never instead of them. A measured weekly floor is subtracted
 * because the count includes our own CI; the page labels the subtraction and its measurement date.
 */
import { normalizeSource, type ProvenanceLabel } from "./provenance";
import { RULE_NOT_RECORDED, REFUSAL_DECISION, expandReasonCodes } from "./refusals";

/**
 * Every package `release.yml` publishes, in dependency order.
 *
 * This list is the release list, not a wish list. `apps/console/tests/published-packages.test.ts` fails
 * when it disagrees with `packages/*\/package.json` (`private: false`), so a new published package cannot
 * be absent from the page and a private package cannot appear as if it shipped.
 */
export const PUBLISHED_PACKAGES = [
  "@paystage/policy",
  "@paystage/receipt-verify",
  "@paystage/preflight",
  "@paystage/x402-guard",
  "@paystage/x402-guarded-client",
  "@paystage/x-evm",
  "@paystage/auth-watch",
  "@paystage/velocity",
  "@paystage/trade-preflight",
  "@paystage/skill",
  "@paystage/mcp",
  "@paystage/ai-sdk",
  "@paystage/channel",
  "@paystage/n8n",
  "@paystage/eliza-plugin",
  "@paystage/mandate",
  "@paystage/pass",
  "@paystage/payment-policy",
  "@paystage/session-key",
  "@paystage/agentkit-provider",
  "@paystage/ask",
] as const;

/** The labels that mean this project caused the call. Any one of them keeps a row out of the external count. */
export const OWN_CALL_LABELS: ReadonlySet<ProvenanceLabel> = new Set(["dev-loadgen", "our-probe", "operator-agent"]);

/**
 * The measured npm floor, and where it came from.
 *
 * `traffic-strategy.md` (2026-12-13, audited) measured a ~1,190/week floor shared by 11 of the 13 packages
 * then published,
 * with 76% of downloads attributable to our own CI. The page subtracts it and prints the date, so a stale
 * floor is visible rather than silently baked into a number. A package below the floor shows 0 above it,
 * not a negative number.
 */
export const NPM_CI_FLOOR_PER_WEEK = 1190;
export const NPM_CI_FLOOR_MEASURED_ON = "2026-12-13";
export const NPM_CI_FLOOR_SOURCE =
  "traffic-strategy.md (2026-12-13): ~1,190/week floor shared by 11 of 13 packages; 76% of downloads are our own CI";

/** The columns the page reads from `public.events`. */
export interface PackageCallEvent {
  ts: string;
  client_package: string | null;
  client_version: string | null;
  source: string | null;
  caller_provenance: string | null;
  decision: string | null;
  reason_codes: unknown;
  payer: string | null;
}

export type CountRow = { label: string; count: number };

export interface PackageCallRow {
  package: string;
  /** False for a package seen in telemetry that is not in the published release list. */
  published: boolean;
  externalCalls7d: number;
  distinctExternalPayers7d: number;
  /** ISO timestamp of the first external call ever seen, or null when there has never been one. */
  earliestExternalCall: string | null;
  callsByVersion: CountRow[];
  refusalsByReason: CountRow[];
}

export interface PackageCallView {
  rows: PackageCallRow[];
  windowStart: string;
  windowEnd: string;
  /** Attributed calls in the window (any provenance), the denominator the external count comes from. */
  attributedCalls: number;
  externalCalls: number;
  /** True when the read hit its row limit, so "earliest" is only the earliest row fetched. */
  truncated: boolean;
}

const CALLER_TO_SOURCE: Readonly<Record<string, ProvenanceLabel>> = {
  "own-ci": "dev-loadgen",
  "own-loadgen": "dev-loadgen",
  "own-probe": "our-probe",
  "operator-agent": "operator-agent",
  "unknown": "unknown-agent",
};

/**
 * Fold both stored provenance shapes into the four public labels.
 *
 * `caller_provenance` wins when it names something; `source` is the fallback for rows written before
 * #430 and for callers that only sent the old header. A row labelled ours in either column is ours.
 */
export function eventProvenance(event: Pick<PackageCallEvent, "caller_provenance" | "source">): ProvenanceLabel {
  const caller = (event.caller_provenance ?? "").trim().toLowerCase();
  const mapped = CALLER_TO_SOURCE[caller];
  // `unknown` is the absence of a label on new rows, so it must not shadow a real `source` label on an
  // older row. Only a caller label that actually names a cause wins over `source`.
  if (mapped !== undefined && mapped !== "unknown-agent") return mapped;
  return normalizeSource(event.source);
}

/** True when a row is a call we can attribute to a package and did not cause ourselves. */
export function isExternalAttributedCall(event: Pick<PackageCallEvent, "client_package"> & Pick<PackageCallEvent, "caller_provenance" | "source">): boolean {
  if (typeof event.client_package !== "string" || event.client_package.trim() === "") return false;
  return !OWN_CALL_LABELS.has(eventProvenance(event));
}

function countRows(map: Map<string, number>): CountRow[] {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, count]) => ({ label, count }));
}

function inWindow(ts: number, start: number, end: number): boolean {
  return Number.isFinite(ts) && ts >= start && ts <= end;
}

/**
 * Build the one-row-per-package view.
 *
 * `earliestExternalCall` is computed over every row supplied, not just the 7-day window — the row asks
 * for the first call, and a package whose only call was eight days ago has not "never" been called.
 * The counts, versions and refusals are the 7-day window, because those are the signals that move.
 */
export function buildPackageCallView(
  events: readonly PackageCallEvent[],
  options: { now?: Date; windowDays?: number; published?: readonly string[] } = {},
): PackageCallView {
  const now = options.now ?? new Date();
  const days = options.windowDays ?? 7;
  const published = options.published ?? PUBLISHED_PACKAGES;
  const endMs = now.getTime();
  const startMs = endMs - days * 86_400_000;

  const publishedSet = new Set(published);
  const accumulators = new Map<
    string,
    {
      earliest: string | null;
      earliestMs: number;
      calls: number;
      payers: Set<string>;
      versions: Map<string, number>;
      refusals: Map<string, number>;
    }
  >();

  const ensure = (name: string) => {
    let acc = accumulators.get(name);
    if (!acc) {
      acc = {
        earliest: null,
        earliestMs: Number.POSITIVE_INFINITY,
        calls: 0,
        payers: new Set<string>(),
        versions: new Map<string, number>(),
        refusals: new Map<string, number>(),
      };
      accumulators.set(name, acc);
    }
    return acc;
  };

  // Every published package gets a row whether or not it was called. A zero that was never measured
  // and a zero that was measured are different facts; the reader supplies the second one only.
  for (const name of published) ensure(name);

  let attributedCalls = 0;
  let externalCalls = 0;

  for (const event of events) {
    if (typeof event.client_package !== "string" || event.client_package.trim() === "") continue;
    const name = event.client_package.trim().toLowerCase();
    const ts = Date.parse(event.ts);
    if (!Number.isFinite(ts)) continue;

    const acc = ensure(name);
    const external = isExternalAttributedCall(event);

    if (inWindow(ts, startMs, endMs)) {
      attributedCalls += 1;
      if (!external) continue;
      externalCalls += 1;
      acc.calls += 1;

      const payer = (event.payer ?? "").trim().toLowerCase();
      // A payer is an address. Anything else is a malformed receipt, not a distinct payer, and counting
      // it would inflate the column with a value the chain could not have produced.
      if (/^0x[0-9a-f]{40}$/i.test(payer)) acc.payers.add(payer);

      const version = (event.client_version ?? "").trim();
      const versionLabel = version === "" ? "version not sent" : version;
      acc.versions.set(versionLabel, (acc.versions.get(versionLabel) ?? 0) + 1);

      if (event.decision === REFUSAL_DECISION) {
        const codes = expandReasonCodes(event.reason_codes);
        if (codes.length === 0) {
          acc.refusals.set(RULE_NOT_RECORDED, (acc.refusals.get(RULE_NOT_RECORDED) ?? 0) + 1);
        } else {
          for (const code of codes) acc.refusals.set(code, (acc.refusals.get(code) ?? 0) + 1);
        }
      }
    }

    // The first call is all-time, even when it predates the window.
    if (external && ts < acc.earliestMs) {
      acc.earliestMs = ts;
      acc.earliest = new Date(ts).toISOString();
    }
  }

  const rows: PackageCallRow[] = [...accumulators.entries()]
    .map(([name, acc]) => ({
      package: name,
      published: publishedSet.has(name),
      externalCalls7d: acc.calls,
      distinctExternalPayers7d: acc.payers.size,
      earliestExternalCall: acc.earliest,
      callsByVersion: countRows(acc.versions),
      refusalsByReason: countRows(acc.refusals),
    }))
    .sort((a, b) => {
      // Published packages first, in release order; an unlisted package is still shown, after them.
      const ai = published.indexOf(a.package);
      const bi = published.indexOf(b.package);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.package.localeCompare(b.package);
    });

  return {
    rows,
    windowStart: new Date(startMs).toISOString(),
    windowEnd: new Date(endMs).toISOString(),
    attributedCalls,
    externalCalls,
    truncated: false,
  };
}

/** `never` is a word, not a zero: a package with no external call has no date to print. */
export function formatEarliestCall(iso: string | null): string {
  if (iso === null) return "never";
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : iso;
}
