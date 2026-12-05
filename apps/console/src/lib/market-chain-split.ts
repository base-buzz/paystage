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

/**
 * #782: a 24-hour on-chain sample of the multi-chain sellers. This is **address inflow**, not x402
 * revenue, and it is joined to the week by its capture date. A chain that was not scanned, refused or
 * has no committed payout address is `null` with a reason; it is never `$0`.
 */
export type MeasuredChainCell = {
  chain: string;
  chainName: string;
  address: string | null;
  asset: string | null;
  status: "measured" | "not measured";
  transfers: number | null;
  valueAtomic: string | null;
  valueUsd: number | null;
  valuesAtomic: string[] | null;
  reason: string | null;
};

export type MeasuredSeller = {
  host: string;
  aliasHosts: string[];
  income7dUsd: number;
  status: "measured" | "not measured";
  perChain: MeasuredChainCell[];
};

export type MeasuredBlock = {
  schema: string;
  generatedAt: string;
  capture: { at: string; sha256: string; file: string };
  method: {
    source: string;
    value: string;
    addressSource: string;
    chains: Record<string, { name: string; rpc: string }>;
  };
  requestedWindow: { label: string; seconds: number };
  window: { label: string; seconds: number; fromIso: string; toIso: string; note: string };
  sizing: Array<{
    chain: string;
    chainName: string;
    rpc: string;
    blockSeconds: number;
    blocksRequested: number;
    maxRangeBlocks: number | null;
    probe?: string;
    requestedWindow?: string;
    chosenWindowSeconds: number | null;
    chosenBlocks: number | null;
    chunks: number;
    reason: string | null;
  }>;
  sample: {
    measuredSellers: number;
    chains: number;
    transfers: number;
    byChain: Record<string, number>;
  };
  coverage: {
    candidateSellers: number;
    measuredSellers: number;
    notMeasuredSellers: number;
    measuredChains: string[];
    notMeasuredChains: string[];
  };
  sellers: MeasuredSeller[];
};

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
  measured?: MeasuredBlock | null;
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

/** The measured row for a seller, matching either its canonical host or an alias host. */
export function measuredForSeller(week: ChainSplitWeek | null, seller: ChainSplitSeller): MeasuredSeller | null {
  if (!week?.measured) return null;
  const hosts = new Set([seller.host, ...(seller.aliasHosts ?? [])]);
  return week.measured.sellers.find((entry) => entry.host === seller.host || entry.aliasHosts.some((host) => hosts.has(host))) ?? null;
}

/** The coverage sentence's three numbers, derived from the measured block rather than typed. */
export function measuredCoverage(week: ChainSplitWeek | null): { candidateSellers: number; measuredSellers: number; notMeasuredSellers: number } {
  if (!week?.measured) return { candidateSellers: 0, measuredSellers: 0, notMeasuredSellers: 0 };
  return {
    candidateSellers: week.measured.coverage.candidateSellers,
    measuredSellers: week.measured.coverage.measuredSellers,
    notMeasuredSellers: week.measured.coverage.notMeasuredSellers,
  };
}

/** A measured cell; a null is `not measured`, never `$0`. */
export function formatMeasuredCell(cell: MeasuredChainCell | null | undefined): string {
  if (!cell || cell.valueUsd === null || !Number.isFinite(cell.valueUsd)) return NOT_MEASURED;
  // Micro-settlements are common here; two decimals would print a measured $0.001 as if it were zero.
  if (cell.valueUsd > 0 && cell.valueUsd < 1) return `$${cell.valueUsd.toFixed(6)}`;
  return formatUsd(cell.valueUsd);
}
