/**
 * R241 — the top eight payees by distinct payers and the cross-seller overlap.
 *
 * Source: docs/state/r241-payer-overlap-2026-12-16.json (committed, dated 2026-12-16).
 * The panel renders from this file; the check in `payer-overlap-top8.test.ts` asserts the
 * 518/9,378 and 449/478 figures against it.
 *
 * Provider grouping uses payee, not host: two hostnames on one Base payee are one seller;
 * one hostname with several Base payees is several sellers. The eight are the observatory's
 * top hostnames by `payers7d` (https://logicnodes.io/v1/observatory/providers, fetched
 * 2026-12-16T03:20Z), resolved to 8 distinct Base payees.
 */

import R241_JSON from "../../../../docs/state/r241-payer-overlap-2026-12-16.json";

export interface R241Payee {
  rank: number;
  address: string;
  addressShort: string;
  hostnames: string[];
  observatoryPayers7d: number;
  ourPayers7d: number;
  ourTransfers7d: number;
  ourUsd7d: number;
  singleSeller: boolean;
  ax1SupplyRunPartner?: boolean;
  additionalPayees?: string[];
}

export interface R241Overlap {
  totalDistinctPayers: number;
  totalTransfers: number;
  totalUsd: number;
  overlapWallets: number;
  overlapSharePct: number;
  overlapUsd: number;
  overlapUsdSharePct: number;
  byCount: { payeesPaid: number; wallets: number }[];
}

export interface R241Ax1ClashOverlap {
  sharedWallets: number;
  ofTotalOverlap: number;
  ofClashPayers: number;
  clashPayersAlsoPayAx1Pct: number;
  ax1PayersAlsoPayClash: number;
  ax1PayersTotal: number;
  ax1PayersAlsoPayClashPct: number;
  clashPayersTotal: number;
  multiSellerWalletsAmongClash: number;
  clashOnlyWallets: number;
  sharedUsd: number;
  label: string;
  ax1Payee: string;
  clashPayee: string;
  ax1Operator: string;
  clashOperator: string;
  separateOperators: boolean;
  oneAgentBase: boolean;
  notIndependentDemand: boolean;
}

export interface R241Payee7d {
  ax1: { address: string; transfers7d: number; usd7d: number };
  clash: { address: string; transfers7d: number; usd7d: number };
  combined: { transfers7d: number; usd7d: number };
}

export interface R241Program {
  at: string;
  source: string;
  runs: number;
  clashPacks: number;
  clashPacksUsd: number;
  ax1Fees: number;
  ax1FeesUsd: number;
  programUsd: number;
  programShareOfPairPct: number;
  programShareOfClashPct: number;
  programShareOfAx1Pct: number;
  programTransfers: number;
  programShareOfPairTransfersPct: number;
  walletsWithBoth: number;
  walletsRunning: number;
  medianGapMinutes: number;
  walletsWithAtLeast3Packs: number;
  within5MinFeePairs: number;
  within15MinFeePairs: number;
  pureProgramWallets: number;
  walletsWithOtherAx1Actions: number;
  otherAx1Transfers: number;
  otherAx1Usd: number;
  otherAx1ShareOfPairUsd: number;
  overlapWalletsTotalUsd: number;
  overlapWalletsTotalUsdNotProgram: boolean;
  overlapWalletsTotalUsdIsProgramDemand: boolean;
  ax1Split: {
    fee: { amount: number; transfers: number; usd: number };
    other: {
      transfers: number;
      usd: number;
      amounts: { amount: number; transfers: number; usd: number }[];
    };
  };
  clashSplit: {
    pack: { amount: number; transfers: number; usd: number };
    other: { transfers: number; usd: number; amounts: { amount: number; transfers: number }[] };
  };
}

export interface R241Source {
  schema: string;
  at: string;
  window: { fromBlock: number; toBlock: number; fromAt: string; toAt: string };
  source: string;
  note: string;
  overlap: R241Overlap;
  ax1ClashOverlap: R241Ax1ClashOverlap;
  payees: R241Payee[];
  payee7d: R241Payee7d;
  r637Program: R241Program;
}

export const R241 = R241_JSON as R241Source;

/** The eight payees, ranked by observatory `payers7d` (the R241 ranking unit). */
export const TOP8_PAYEES = R241.payees;

/** The 518 wallets that paid 2+ of the eight, out of 9,378 distinct payers. */
export const OVERLAP = R241.overlap;

/** 449 of 478 Clash payers also pay AX1; the ax1+clashofcoins partner quest. */
export const AX1_CLASH_OVERLAP = R241.ax1ClashOverlap;

/** The 7-day payee totals from R241's chain scan. */
export const PAYEE_7D = R241.payee7d;

/** The R637 measured Supply Run program. */
export const R637_PROGRAM = R241.r637Program;

/** The pair's combined 7-day volume (AX1 + Clash), from R241. */
export const PAIR_7D = R241.payee7d.combined;

/** The AX1 payee address (first 6 + last 4). */
export const AX1_PAYEE = "0x7284D41b5b852f2bd4c99bdf95043d84452d299C";

/** The Clash of Coins payee address (first 6 + last 4). */
export const CLASH_PAYEE = "0x8b29DABD6fbb5a09dacbc7978eaed66a8540721d";
