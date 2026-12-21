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
  /** #943: the distinct-payee count for this row, derived from its own `payees`. */
  payeeCount: number;
  payTo: string | null;
  payToAll: string[];
  acceptCount: number;
  failure: string | null;
  noAddressCause: string | null;
  /** #1357: the NZ date this row's no-status probe was re-run, when it was. */
  reprobedOn?: string;
  errorCode?: string | null;
  errorAddress?: string | null;
}

/** #1357 / R436: the dated re-probe of the rows that had given no HTTP status. */
export interface NoAnswerReprobe {
  on: string;
  at: string;
  source: string;
  rowsProbed: number;
  answered: number;
  noAnswer: number;
  answerRate: number;
  note: string;
}

export interface PayeeSweepSummary {
  hostsSwept: number;
  hostsWithPayTo: number;
  distinctPayees: number;
  /** #1786: co-occurrence clusters of payees — payees that share a host are one seller. */
  sellers: number;
  /** #943: raw payee strings exactly as published, before EVM case normalisation. */
  distinctPayeeStrings: number;
  /** The raw strings that were one address in a different EVM checksum casing. */
  caseOnlyDuplicates: number;
  /** The zero address (EVM or Solana) in raw form — published, counted, never a payee. */
  zeroAddressStrings: number;
  /** #1727: known Solana program/mint IDs in raw form — addresses, never payees. */
  programOrMintStrings: number;
  rawCloses: boolean;
  noAddress: number;
  closes: boolean;
  noAddressCause: Record<string, number>;
  /** #1357: the date the `no_answer` count belongs to ("no answer on <date>"). */
  noAnswerOn: string;
  noAnswerLabel?: string;
  largestPayee: { address: string; hosts: number } | null;
  hostsPerPayee: number | null;
  payees: { address: string; hosts: number }[];
}

export interface PayeeSweepRecord {
  schema: string;
  sweepDate: string;
  timeZone: string;
  method: string;
  /** #943: one statement of the counting method, emitted by the generator. */
  payeeCountMethod: string;
  /** #1786: the co-occurrence clustering rule behind `summary.sellers`, emitted by the generator. */
  sellerClusterRule: string;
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
  /** #1357: dated re-probe record for the rows that had status null (absent before the re-probe). */
  reprobe?: NoAnswerReprobe;
  rows: PayeeSweepRow[];
  /** #745 provenance: what the sweep covered, and whether it closed. */
  at: string;
  sourceTotal: number;
  fetched: number;
  complete: boolean;
  reason?: string;
}

export const PAYEE_SWEEP = generated as unknown as PayeeSweepRecord;

/** #1786: the seller cluster rule the artefact carries and the page states. */
export const SELLER_CLUSTER_RULE =
  "A seller is a co-occurrence cluster of payees: payees named on the same host are one seller, " +
  "transitively (connected components of the host-payee graph), so an operator's EVM and Solana addresses " +
  "on one host count as one seller, and one payee appearing on many hosts is still one seller. " +
  "Payees whose hosts never share an address stay separate sellers.";

const count = new Intl.NumberFormat("en-US");

/** Dates are one unit: non-breaking hyphens stop `2026-12-16` splitting across a line. */
const noBreakDate = (value: string): string => String(value).replace(/-/g, "\u2011");

/** How a `no address` cause reads in the sentence; the machine key stays in the artefact. */
const CAUSE_LABELS: Record<string, string> = {
  missing_payee: "named no payee in a readable challenge",
  parse_failure: "answered 402 without a readable accepts[] block",
  stale_path: "answered 404 at the listed path",
  wrong_state: "answered without a 402 challenge",
  zero_address: "published only the zero address",
  program_or_mint: "published only a Solana program or mint ID",
};

function causesSentence(summary: PayeeSweepSummary, record: PayeeSweepRecord): string {
  const entries = Object.entries(summary.noAddressCause).filter(([, value]) => value > 0);
  if (entries.length === 0) return "no cause to name, because no host was in that line";
  return entries
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([cause, value]) => {
      /** #1357: no bare "unreachable" — the count is dated: "no answer on <date>". */
      if (cause === "no_answer" || cause === "unreachable") return `${value} no answer on ${noBreakDate(summary.noAnswerOn ?? record.sweepDate)}`;
      return `${value} ${CAUSE_LABELS[cause] ?? cause}`;
    })
    .join(", ");
}

/** #1357: the answer rate of the dated no-status re-probe, never a bare unreachable count. */
export function noAnswerReprobeSentence(record: PayeeSweepRecord = PAYEE_SWEEP): string {
  const reprobe = record.reprobe;
  if (!reprobe) {
    return `No re-probe of the no-answer rows is recorded; the no-answer count is dated to the ${noBreakDate(record.sweepDate)} sweep.`;
  }
  const rate = `${(reprobe.answerRate * 100).toFixed(1)}%`;
  return (
    `No answer on ${noBreakDate(reprobe.on)}: ${count.format(reprobe.rowsProbed)} rows of the ${noBreakDate(record.sweepDate)} sweep had given no HTTP status; ` +
    `re-probed with a 2\u2011second per-address budget, ${count.format(reprobe.answered)} answered (${rate}) and ` +
    `${count.format(reprobe.noAnswer)} gave no answer on ${noBreakDate(reprobe.on)}.`
  );
}

/**
 * The seller sentence. Distinct payees (the count), the sample it was measured on (the denominator),
 * and the fact that a host is not a seller — in that order, because the first line is what a reader
 * quotes and the second is what keeps it honest.
 */
export function payeeCoverageSentence(record: PayeeSweepRecord = PAYEE_SWEEP): string {
  const { summary, population, sweepDate } = record;
  const payees = count.format(summary.distinctPayees);
  const sellers = count.format(summary.sellers);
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
    `${payees} distinct payees · ${sellers} sellers were measured on ${withAddress} of the ${swept} hosts swept${perPayee}. ` +
    `A seller is a co-occurrence cluster: payees that share a host — an operator's EVM and Solana addresses, for example — count as one seller, and a payee on many hosts is still one seller. ` +
    `A host is not a seller: this count is distinct payTo addresses from the challenge, never a count of hosts. ` +
    sample
  );
}

/**
 * #943 — the raw-vs-normalised audit, said out loud. The count the page publishes is the
 * case-normalised address count; the raw-string count is printed beside it so a reader can see that
 * the smaller number is EVM casing, not a filter, and that the zero address was removed as no payee.
 */
export function payeeCountDiscrepancySentence(record: PayeeSweepRecord = PAYEE_SWEEP): string {
  const { summary } = record;
  const raw = count.format(summary.distinctPayeeStrings);
  const distinct = count.format(summary.distinctPayees);
  const caseOnly = count.format(summary.caseOnlyDuplicates);
  const zero = count.format(summary.zeroAddressStrings);
  const programOrMint = count.format(summary.programOrMintStrings);
  const nonPayees = summary.zeroAddressStrings + summary.programOrMintStrings;
  return (
    `The sweep's rows carry ${raw} raw payee strings, which case-normalise to ${distinct} distinct payees. ` +
    `The gap is ${caseOnly} address${summary.caseOnlyDuplicates === 1 ? "" : "es"} published once in checksum casing and ` +
    `once in lower case, plus ${zero} zero address${summary.zeroAddressStrings === 1 ? "" : "es"} and ` +
    `${programOrMint} Solana program or mint ID${summary.programOrMintStrings === 1 ? "" : "s"} that ${nonPayees === 1 ? "is" : "are"} not a payee. ` +
    `Method: ${record.payeeCountMethod}`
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
    `No address: ${noAddress} of the ${count.format(summary.hostsSwept)} swept hosts carried no readable payTo, and each is counted here rather than in the payee count (${causesSentence(summary, record)}). ` +
    noAnswerReprobeSentence(record)
  );
}

/** Short address for copy: `0xceb6cf…` (EVM) or the first six characters (Solana). */
export function shortPayee(address: string): string {
  return address.startsWith("0x") ? `0x${address.slice(2, 8)}\u2026` : `${address.slice(0, 6)}\u2026`;
}

/** The top shared payee's host concentration, derived — the fleet address on the most hosts. */
export function largestPayeeSentence(record: PayeeSweepRecord = PAYEE_SWEEP): string {
  const largest = record.summary.largestPayee;
  if (largest === null) return "No payee was recorded, so no concentration is stated.";
  return `The top shared payee, ${shortPayee(largest.address)}, holds ${largest.hosts} of the ${count.format(record.summary.hostsWithPayTo)} payee-bearing hosts, so one operator is visible as one seller rather than as ${largest.hosts} hosts.`;
}

export const PAYEE_LIMITS = [
  "A payee is an address, not a host. Distinct payees are counted from the payTo the challenge advertises; the host count is a diagnostic and is never published as a seller count.",
  "A seller is a co-occurrence cluster of payees: payees on the same host count once, transitively (for example one operator with both an EVM and a Solana address), while a single payee on many hosts is still one seller.",
  "A host with no readable payTo — no answer on the dated probe, not a 402, unparseable, or publishing only the zero address or a Solana program/mint ID — is counted in the no address line and never in the payee count.",
  "The sample size is printed with the count. A labelled sample is a measurement of the hosts swept, not a statement about the unswept remainder.",
] as const;
