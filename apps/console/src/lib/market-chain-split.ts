/**
 * Read-side model for the weekly per-chain split series (#691).
 *
 * The numbers are **not derived here**: `scripts/gen-market-chain-split.mjs` writes the committed series
 * from the observatory capture and the market-series row, and `scripts/check-market-chain-split.mjs`
 * re-derives every aggregate. This module only types the committed bytes and formats them, so a page
 * cannot invent a per-chain figure that the capture does not support.
 *
 * The one rule the formatter enforces: a cell whose `incomeUsd` is `null` renders as **"not measured"**.
 * It never renders as `$0`, because a chain the capture cannot split is not a chain with no money.
 */

import SERIES_JSON from "@/lib/market-chain-split.generated.json";

export type ChainCell = {
  chain: string;
  chainName: string;
  status: "counted" | "not measured";
  incomeUsd: number | null;
};

export type ChainSplitSeller = {
  host: string;
  name: string | null;
  income7dUsd: number;
  transfers7d: number | null;
  payers7d: number | null;
  networks: string[];
  aliasHosts: string[];
  aliasCount: number;
  payoutAddressShared: boolean;
  largeValueAddress: boolean;
  status: "counted" | "multi-chain" | "shared payout address" | "no chain stated";
  incomeCountedUsd: number | null;
  perChain: ChainCell[];
};

export type ChainSplitChain = {
  chain: string;
  chainName: string;
  listedSellers: number;
  countedSellers: number;
  countedIncomeUsd: number | null;
  notMeasuredSellers: number;
  status: "counted" | "not measured";
  shareOfCountedIncome: number | null;
};

export type ChainSplitWeek = {
  schema: string;
  week: string;
  window: { label: string | null; endsAt: string };
  capture: {
    used: { at: string; file: string; sha256: string; rows: number };
    candidatesInWeek: Array<{ at: string; file: string; sha256: string }>;
  };
  population: {
    rankBy: string;
    topN: number;
    distinctSellers: number;
    hostRows: number;
    aliasGroups: number;
    excluded: Array<{ host: string; income7dUsd: number; reason: string }>;
    sharedAddressSellersInTop: number;
  };
  market: {
    at: string;
    income7dCounted: number | null;
    providers: number | null;
    withTransfer: number | null;
    top50IncomeUsd: number;
    top50ShareOfCounted: number | null;
  };
  split: {
    sellersTotal: number;
    sellersCounted: number;
    sellersNotMeasured: number;
    countedIncomeUsd: number;
    notMeasuredIncomeUsd: number;
    multiChainIncomeUsd: number;
    sharedAddressIncomeUsd: number;
    noChainIncomeUsd: number;
    shareOfIncomeCounted: number | null;
    attributionBasis: string;
    notMeasuredLabel: string;
  };
  chains: ChainSplitChain[];
  sellers: ChainSplitSeller[];
  x402Share: {
    status: "not measured";
    numerator: string;
    denominator: string;
    reason: string;
  };
};

export type ChainSplitSeries = {
  schema: string;
  generatedAt: string;
  source: {
    marketSeries: string;
    observatory: string;
    captureDir: string;
    note: string;
  };
  weeks: ChainSplitWeek[];
  latest: ChainSplitWeek | null;
  gaps: unknown[];
};

export const CHAIN_SPLIT = SERIES_JSON as ChainSplitSeries;
export const LATEST = CHAIN_SPLIT.latest;
export const NOT_MEASURED = "not measured";

/** Money, to the cent. */
export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Compact whole dollars for the seller table, where cents are noise. */
export function formatUsdWhole(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

/** A share, to one decimal. Null is "not measured", never 0%. */
export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return `${(value * 100).toFixed(1)}%`;
}

/** The exact cell text for a seller-on-chain figure. */
export function formatChainCell(seller: ChainSplitSeller, chainId: string): string {
  const cell = seller.perChain.find((entry) => entry.chain === chainId);
  if (!cell) return NOT_MEASURED;
  return cell.incomeUsd === null ? NOT_MEASURED : formatUsdWhole(cell.incomeUsd);
}
