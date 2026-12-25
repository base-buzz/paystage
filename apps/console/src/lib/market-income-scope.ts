/**
 * **The income count's real scope: a multi-chain payee set, not the Base chain (#1801 / R730).**
 *
 * The x402 Observatory's 7-day income field is one count per payout address. A host that publishes the same
 * address on several chains (bitrefill: `0x480cd4…` on Polygon, Arbitrum and Base; `5yASL…` on Solana;
 * `03c913…` on Lightning) has that one count summed over the whole set. The source's own field name,
 * `incomeOnBase`, reads as the Base chain; the measurement says otherwise: 1,644 transfers / $146,430.61 in
 * the report over 8 days against 138 transfers / $16,988.42 measured on Base for the same payee set.
 *
 * So every figure from this field is labelled **across the shared payee set (N chains)** and the per-chain
 * split is printed where it was measured. A chain nobody could read says **not measured with its reason**;
 * it never becomes `$0`. And the Base label is refused whenever the report count is 10× the Base count or
 * more (`baseLabelProblem`), which is the fixture this module's test pins.
 *
 * The numbers live in `market-income-scope.record.json`, transcribed from R728/R729/R730 with their method
 * on each row. This module types that record and derives the labels; it types no figure.
 */
import RECORD from "@/lib/market-income-scope.record.json";

export type IncomeScopeChain = {
  chain: string;
  chainName: string;
  status: "measured" | "measured-count-only" | "partial" | "unread";
  transfers7d?: number | null;
  income7dUsd?: number | null;
  signatures?: number;
  fromIso?: string;
  toIso?: string;
  windowHours?: number;
  pacePerDay?: number;
  windowLabel?: string;
  measurement: string;
  note: string;
};

export type IncomeScopeRecord = {
  schema: string;
  recordedOn: string;
  host: string;
  payeeSet: string[];
  payeeSetSource: string;
  scope: { label: string; note: string };
  providerReport: {
    source: string;
    reportedFieldName: string;
    transfers7d: number;
    income7dUsd: number;
    payers7d: number;
    windowDays: number;
    windowNote: string;
  };
  perChain: IncomeScopeChain[];
};

export const INCOME_SCOPE = RECORD as IncomeScopeRecord;

/** Distinct chains in the payee set, derived from the record's own chain ids. Never typed. */
export function payeeSetChainCount(record: IncomeScopeRecord = INCOME_SCOPE): number {
  return new Set(record.perChain.map((row) => row.chain)).size;
}

/** `across the shared payee set (5 chains)` — the label, with N derived from the payee set. */
export function incomeScopeLabel(record: IncomeScopeRecord = INCOME_SCOPE): string {
  const n = payeeSetChainCount(record);
  return `${record.scope.label} (${n} chain${n === 1 ? "" : "s"})`;
}

/** The chains the set spans, named, in the record's order. */
export function payeeSetChains(record: IncomeScopeRecord = INCOME_SCOPE): string[] {
  return [...new Set(record.perChain.map((row) => row.chainName))];
}

/** The source's own field name, quoted as a name and never used as a label for the figure. */
export function sourceFieldName(record: IncomeScopeRecord = INCOME_SCOPE): string {
  return record.providerReport.reportedFieldName;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const count = new Intl.NumberFormat("en-US");

export function formatScopeUsd(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? "not measured" : usd.format(value);
}

export function formatScopeCount(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? "not measured" : count.format(value);
}

/** One chain's cell: the measured figure, or `not measured` with the reason. Never a zero for unread. */
export function chainCell(row: IncomeScopeChain): string {
  if (row.status === "measured" || row.status === "partial") {
    const prefix = row.status === "partial" ? "at least " : "";
    return `${prefix}${formatScopeCount(row.transfers7d)} transfers / ${formatScopeUsd(row.income7dUsd)}`;
  }
  if (row.status === "measured-count-only") {
    const hours = row.windowHours?.toFixed(1) ?? "?";
    const pace = row.pacePerDay ? ` (~${formatScopeCount(row.pacePerDay)}/day)` : "";
    return `at least ${formatScopeCount(row.signatures)} signatures in ${hours} h${pace}; amounts not measured`;
  }
  return `not measured — ${row.note}`;
}

/** The headline: the report's figure, the scope it covers, and the Base share inside it. */
export function incomeScopeSentence(record: IncomeScopeRecord = INCOME_SCOPE): string {
  const chainCount = payeeSetChainCount(record);
  const base = record.perChain.find((row) => row.chain === "eip155:8453");
  const report = record.providerReport;
  const baseTransfers = base?.transfers7d ?? null;
  const baseIncome = base?.income7dUsd ?? null;
  const transfersShare =
    baseTransfers === null ? "not measured" : `${((baseTransfers / report.transfers7d) * 100).toFixed(1)}%`;
  const incomeShare = baseIncome === null ? "not measured" : `${((baseIncome / report.income7dUsd) * 100).toFixed(1)}%`;
  return (
    `The ${record.host} income count is ${incomeScopeLabel(record)}: ${formatScopeCount(report.transfers7d)} transfers / ` +
    `${formatScopeUsd(report.income7dUsd)} over ${report.windowDays} days, summed over the payee set the host publishes on ` +
    `${payeeSetChains(record).join(", ")}. The Base chain is ${formatScopeCount(baseTransfers)} transfers / ` +
    `${formatScopeUsd(baseIncome)} of it (${transfersShare} of the transfers, ${incomeShare} of the value). ` +
    `The source calls the field "${sourceFieldName(record)}"; that name is not this figure's scope.`
  );
}

/** The scope note, without a figure: what the label means and what it refuses. */
export function incomeScopeNote(record: IncomeScopeRecord = INCOME_SCOPE): string {
  return (
    `${incomeScopeLabel(record)} means the source reports one count for the host's whole payout set, so a dollar ` +
    `in it is not a Base-chain dollar. A chain that was not read is printed as not measured with its reason, ` +
    `never as $0.`
  );
}

/**
 * **The guard the row asks for: a report count 10× the Base count or more may not carry the Base label.**
 *
 * Returns the refusal message when the label would be false, or `null` when the Base label is still honest.
 * The threshold is the row's: `reported >= base * 10` fails. It is deliberately one function so the page,
 * the check script and the test all refuse the same way.
 */
export function baseLabelProblem(
  reportedTransfers: number,
  baseTransfers: number,
  multiple = 10,
): string | null {
  if (!Number.isFinite(reportedTransfers) || !Number.isFinite(baseTransfers)) {
    return "the Base label cannot be checked against a non-finite count";
  }
  if (baseTransfers <= 0) {
    return `the Base label is refused: the Base-chain count is ${baseTransfers}, so a report of ${reportedTransfers} has no Base denominator`;
  }
  if (reportedTransfers >= baseTransfers * multiple) {
    return (
      `the Base label is refused: the report counts ${formatScopeCount(reportedTransfers)} transfers against ` +
      `${formatScopeCount(baseTransfers)} on the Base chain (${(reportedTransfers / baseTransfers).toFixed(1)}×, ` +
      `at or above the ${multiple}× limit) — the count is across the shared payee set, not the Base chain`
    );
  }
  return null;
}

/** The committed record's own case: it must be refused the Base label, or the record is not the multi-chain one. */
export function committedBaseLabelProblem(record: IncomeScopeRecord = INCOME_SCOPE): string | null {
  const base = record.perChain.find((row) => row.chain === "eip155:8453");
  if (!base || base.transfers7d === null || base.transfers7d === undefined) {
    return "the record carries no measured Base-chain count, so the Base label cannot be checked";
  }
  return baseLabelProblem(record.providerReport.transfers7d, base.transfers7d);
}
