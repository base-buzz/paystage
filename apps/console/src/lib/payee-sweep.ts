/**
 * The published seller count: distinct payees, from the payee sweep (#803 / R144).
 *
 * R144: the observatory snapshot carries `payoutAddressShared`, a boolean that never says with whom,
 * so every "sellers" figure built on it was a count of hosts. The address is in the
 * `PAYMENT-REQUIRED` challenge, `scripts/sweep-payees.mjs` stores it per host, and this module turns
 * that artefact into the **one** seller count the page publishes: distinct payees, with the sample
 * size stated beside it.
 *
 * Two rules the copy may not break, and the test checks:
 *
 *   - **the sample size is printed.** A 300-host sample is not the market, and a count without its
 *     denominator is a claim.
 *   - **a host with no readable `payTo` is counted in a `no address` line and never in the payee
 *     count.** Unreachable, stale, unparseable and zero-address hosts all land there.
 */
import generated from "@/lib/payee-sweep.generated.json";

export interface PayeeSweepRow {
  host: string;
  url: string;
  path: string;
  method: string;
  priceUsd: number | null;
  readAt: string;
  status: number | null;
  bytes: number;
  attempts: number;
  outcome: string;
  challengeClass: string | null;
  x402Version: 1 | 2 | null;
  challengeSource: "header" | "body" | null;
  /** The addresses the challenge named, normalised and non-zero. Stored, never a boolean. */
  payees: string[];
  payTo: string | null;
  payToAll: string[];
  acceptCount: number;
  failure: string | null;
  noAddressCause: string | null;
}

export interface PayeeSweepSummary {
  hostsSwept: number;
  hostsWithPayTo: number;
  distinctPayees: number;
  noAddress: number;
  closes: boolean;
  noAddressCause: Record<string, number>;
  largestPayee: { address: string; hosts: number } | null;
  hostsPerPayee: number | null;
  payees: { address: string; hosts: number }[];
}

export interface PayeeSweepRecord {
  schema: string;
  sweepDate: string;
  timeZone: string;
  method: string;
  population: {
    withListedPath: number;
    swept: number;
    sampled: boolean;
    sampleSize: number;
    remaining: number;
    note: string;
  };
  sweepWindow: { startedAt: string; finishedAt: string };
  summary: PayeeSweepSummary;
  rows: PayeeSweepRow[];
  /** #745 provenance: what the sweep covered, and whether it closed. */
  at: string;
  sourceTotal: number;
  fetched: number;
  complete: boolean;
  reason?: string;
}

export const PAYEE_SWEEP = generated as unknown as PayeeSweepRecord;

const count = new Intl.NumberFormat("en-US");

/** How a `no address` cause reads in the sentence; the machine key stays in the artefact. */
const CAUSE_LABELS: Record<string, string> = {
  missing_payee: "named no payee in a readable challenge",
  parse_failure: "answered 402 without a readable accepts[] block",
  stale_path: "answered 404 at the listed path",
  unreachable: "gave no HTTP answer",
  wrong_state: "answered without a 402 challenge",
  zero_address: "published only the zero address",
};

function causesSentence(summary: PayeeSweepSummary): string {
  const entries = Object.entries(summary.noAddressCause).filter(([, value]) => value > 0);
  if (entries.length === 0) return "no cause to name, because no host was in that line";
  return entries
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([cause, value]) => `${value} ${CAUSE_LABELS[cause] ?? cause}`)
    .join(", ");
}

/**
 * The seller sentence. Distinct payees (the count), the sample it was measured on (the denominator),
 * and the fact that a host is not a seller — in that order, because the first line is what a reader
 * quotes and the second is what keeps it honest.
 */
export function payeeCoverageSentence(record: PayeeSweepRecord = PAYEE_SWEEP): string {
  const { summary, population, sweepDate } = record;
  const payees = count.format(summary.distinctPayees);
  const withAddress = count.format(summary.hostsWithPayTo);
  const swept = count.format(summary.hostsSwept);
  const sample =
    population.sampled
      ? `That is a stated sample: ${swept} of ${count.format(population.withListedPath)} priced hosts with a listed path were swept on ${sweepDate}, and the remaining ${count.format(population.remaining)} are unswept — the count is a labelled sample, not the whole market.`
      : `Every one of the ${count.format(population.withListedPath)} priced hosts with a listed path was swept once on ${sweepDate}.`;
  const perPayee =
    summary.hostsPerPayee === null
      ? ""
      : `, ${summary.hostsPerPayee} host${summary.hostsPerPayee === 1 ? "" : "s"} per payee`;
  return (
    `${payees} distinct payees were measured on ${withAddress} of the ${swept} hosts swept${perPayee}. ` +
    `A host is not a seller: this count is distinct payTo addresses from the challenge, never a count of hosts. ` +
    sample
  );
}

/**
 * The `no address` line. It is a separate sentence on purpose: a host with no readable address has no
 * seller identity, so it cannot be added to the payee count without inventing one.
 */
export function noAddressSentence(record: PayeeSweepRecord = PAYEE_SWEEP): string {
  const { summary } = record;
  const noAddress = count.format(summary.noAddress);
  if (summary.noAddress === 0) {
    return "No address: no swept host lacked a readable payTo, so the no address line is zero.";
  }
  return (
    `No address: ${noAddress} of the ${count.format(summary.hostsSwept)} swept hosts carried no readable payTo, and each is counted here rather than in the payee count (${causesSentence(summary)}).`
  );
}

/** The largest payee's host concentration, derived — R144's 29 subdomains on one address. */
export function largestPayeeSentence(record: PayeeSweepRecord = PAYEE_SWEEP): string {
  const largest = record.summary.largestPayee;
  if (largest === null) return "No payee was recorded, so no concentration is stated.";
  return `The largest single payee holds ${largest.hosts} of the ${count.format(record.summary.hostsWithPayTo)} payee-bearing hosts, so one operator is visible as one seller rather than as ${largest.hosts} hosts.`;
}

export const PAYEE_LIMITS = [
  "A payee is an address, not a host. Distinct payees are counted from the payTo the challenge advertises; the host count is a diagnostic and is never published as a seller count.",
  "A host with no readable payTo — unreachable, not a 402, unparseable, or publishing only the zero address — is counted in the no address line and never in the payee count.",
  "The sample size is printed with the count. A labelled sample is a measurement of the hosts swept, not a statement about the unswept remainder.",
] as const;
