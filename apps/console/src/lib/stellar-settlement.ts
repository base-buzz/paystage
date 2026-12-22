/**
 * **How a Stellar accept settles: the payer submits, through a channel account (#1890).**
 *
 * The Stellar accept is a real rail, not a checkbox (R581: 1,278 USDC transfers / 19.1732 USDC / 30 senders /
 * 11 payees, 2026-03-31 → 2026-12-18), but nothing on it names an x402 facilitator. R823 pulled the Horizon
 * transaction for 33 sampled transfers and read `source_account`, `fee_account` and `fee_bump_transaction`:
 *
 *  - the transaction source is **never the payee** (0 of 33);
 *  - it equals the **payer** only on `app.heinrichstech.com`'s plain `payment` op;
 *  - every Soroban `invoke_host_function` (USDC SAC transfer) has a **different** source from the payer;
 *  - **23 distinct sources in 33 txs**, some stable per payee, some varying per tx;
 *  - **no fee bump** in any of them.
 *
 * So the model is **payer-submitted via a channel account** (the submitter pays the fee and signs the
 * envelope; the payer authorises the SAC transfer), not facilitator-settled. This module is the one place
 * that wording and the numbers live: a surface prints `STELLAR_SETTLEMENT_STATEMENT`, and
 * `checkStellarSettlement` fails when a Stellar record is labelled with a facilitator, when a figure drifts
 * from the committed capture, or when nothing supports the statement.
 *
 * The capture is `docs/research/r823-stellar-facilitator-2026-12-22.json` (the 33-tx transaction read,
 * carrying R581's totals). Pure: reads one committed JSON file, no network, no clock, no React.
 */
import CAPTURE from "../../../../docs/research/r823-stellar-facilitator-2026-12-22.json";

export const STELLAR_NETWORK = "stellar:pubnet";

export interface StellarSettlementCapture {
  at: string;
  question: string;
  r581: {
    transfers: number;
    usdc: number;
    senders: number;
    payees: number;
    window: string;
    two_senders: string;
  };
  tx_sources: {
    method: string;
    payee_never_the_source: string | boolean;
    fee_bump: string;
    source_equals_payer: string;
    per_payee_sources: Record<string, string[]>;
    distinct_sources_in_sample: number;
  };
  answer: string;
}

export const STELLAR_SETTLEMENT = CAPTURE as unknown as StellarSettlementCapture;

/**
 * 33 transactions were sampled (2–3 per payee across the 11 payees), as the capture's `tx_sources.method`
 * states. The capture stores the source account per payee, not one row per sampled tx, so the sample size is a
 * named constant here; `checkStellarSettlement` refuses it when the per-payee source rows could not fit in it.
 */
export const STELLAR_SETTLEMENT_SAMPLE_TXS = 33;

/** The settlement label a Stellar accept carries. `facilitator` is the wrong word and this names it. */
export const STELLAR_SETTLEMENT_LABEL = "payer-submitted (channel account)";

/** The exact sentence a Stellar surface prints. Every number in it is re-read from the capture by the check. */
export const STELLAR_SETTLEMENT_STATEMENT =
  `Stellar is payer-submitted through a channel account, not facilitator-settled: ` +
  `${STELLAR_SETTLEMENT.r581.transfers.toLocaleString("en-US")} USDC transfers / ` +
  `${STELLAR_SETTLEMENT.r581.usdc.toFixed(4)} USDC / ${STELLAR_SETTLEMENT.r581.senders} senders / ` +
  `${STELLAR_SETTLEMENT.r581.payees} payees to 2026-12-18 (R581). ` +
  `In R823's ${STELLAR_SETTLEMENT_SAMPLE_TXS}-transaction sample the ` +
  `transaction source is never the payee, is the payer only on app.heinrichstech.com's plain payment, ` +
  `${STELLAR_SETTLEMENT.tx_sources.distinct_sources_in_sample} distinct sources submit, and no fee bump or x402 facilitator appears.`;

/**
 * What the statement rests on, so a surface can show the evidence beside the claim and a reader can
 * subtract the confidence from it: the sample is a sample, and the payees are R581's 11.
 */
export const STELLAR_SETTLEMENT_LIMITS = [
  "The 33 transactions are a sample (2–3 per payee), not every transfer: the 23 distinct sources are those seen in it, not a census of Stellar submitters.",
  "The payee and sender counts are R581's Horizon read of 11 payees; a transfer may be a test, a refund or a payout, so the USDC total is receipts, not verified x402 revenue.",
  "No named facilitator appears on these transactions, which is a fact about what the chain shows; a facilitator could still have helped off-chain.",
] as const;

export type StellarSettlementProblem =
  | "no-capture"
  | "payee-is-source"
  | "fee-bump"
  | "facilitator-labelled"
  | "figure-drift"
  | "statement-missing";

/**
 * The guard a test and a surface run: the capture's own facts must agree with the statement, a Stellar
 * record must not be labelled with a facilitator, and every figure in the sentence must be in the capture.
 * Returns the problems; an empty array is a pass.
 */
export function checkStellarSettlement(
  record: { label?: string | null; source?: string | null } = {},
  capture: StellarSettlementCapture = STELLAR_SETTLEMENT,
): StellarSettlementProblem[] {
  const problems: StellarSettlementProblem[] = [];
  if (!capture?.r581 || !capture?.tx_sources) return ["no-capture"];
  if (!/^true\b/i.test(String(capture.tx_sources.payee_never_the_source))) problems.push("payee-is-source");
  if (!/^none\b/i.test(String(capture.tx_sources.fee_bump))) problems.push("fee-bump");
  const sourceRows = Object.values(capture.tx_sources.per_payee_sources).reduce((sum, sources) => sum + sources.length, 0);
  if (sourceRows > STELLAR_SETTLEMENT_SAMPLE_TXS) problems.push("figure-drift");
  const label = `${record.label ?? ""} ${record.source ?? ""}`.toLowerCase();
  if (/\bfacilitator\b/.test(label) && !/no x402 facilitator|not facilitator/.test(label)) problems.push("facilitator-labelled");
  for (const figure of [
    capture.r581.transfers.toLocaleString("en-US"),
    capture.r581.usdc.toFixed(4),
    String(capture.r581.senders),
    String(capture.r581.payees),
    String(capture.tx_sources.distinct_sources_in_sample),
  ]) {
    if (!STELLAR_SETTLEMENT_STATEMENT.includes(figure)) problems.push("figure-drift");
  }
  if (!/channel account/i.test(STELLAR_SETTLEMENT_STATEMENT) || !/not facilitator-settled/i.test(STELLAR_SETTLEMENT_STATEMENT)) {
    problems.push("statement-missing");
  }
  return [...new Set(problems)];
}
