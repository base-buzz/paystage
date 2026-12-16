/**
 * Read-side model for the weekly per-chain split series (#691).
 *
 * The income and seller rows are **not derived here**: `scripts/gen-market-chain-split.mjs` writes the
 * committed series from the observatory capture and the market-series row, and
 * `scripts/check-market-chain-split.mjs` re-derives every aggregate. This module types the committed bytes,
 * derives the two #708 figures from the committed `measured` block (transaction count and settled value,
 * separately), and formats them, so a page cannot invent a per-chain figure the capture does not support.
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
  transfers24h: number | null;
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
    transfers24h: number;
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

/**
 * #962: the population and date label for the JSON's `split.sellersTotal` count.
 *
 * The count is the week's top 50 **host listings** by observatory income; it is not a distinct-payee count, and the
 * capture date is the week's own `capture.used.at`. The API route attaches these two fields beside the count.
 */
export const SELLER_COUNT_POPULATION =
  "the week's top 50 host listings by observatory income, one row per host listing (not distinct payees)";

/** Human labels for the chains a figure can name. An unknown id is printed as itself, never guessed. */
const CHAIN_LABELS: Record<string, string> = {
  "eip155:1": "Ethereum",
  "eip155:10": "Optimism",
  "eip155:137": "Polygon PoS",
  "eip155:143": "Monad",
  "eip155:196": "X Layer",
  "eip155:42161": "Arbitrum One",
  "eip155:42220": "Celo",
  "eip155:43114": "Avalanche",
  "eip155:4663": "Robinhood Chain",
  "eip155:480": "World Chain",
  "eip155:8453": "Base",
  "eip155:84532": "Base Sepolia",
  "lnbtc:000000000019d6689c085ae165831e93": "Lightning",
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "Solana",
  "stellar:pubnet": "Stellar",
  "xrpl:0": "XRP Ledger",
};

/** The label a reader sees. The id stays beside it in the table. */
export function chainLabel(id: string, fallback?: string): string {
  return CHAIN_LABELS[id] ?? fallback ?? id;
}

/** A per-chain cell of a two-figure market measure. Only measured cells carry a number. */
export type MarketFigureChain = {
  chain: string;
  chainName: string;
  transfers: number;
  valueUsd: number;
  addresses: number;
};

/** A chain or seller cell the sample could not measure. It carries no number, not a zero. */
export type MarketFigureGap = {
  chain: string;
  chainName: string;
  cells: number;
  reasons: string[];
};

/**
 * #708 — transactions and settled value as two independent figures, each with its own per-chain mix.
 *
 * Both totals come from the committed `measured` block, never from a typed number. The two figures are
 * derived separately because they answer different questions: Base can carry almost every transfer and a
 * minority of the value, so one headline cannot stand in for the other.
 *
 * The rules the derivation enforces, and the tests pin:
 *
 *  - **A shared payout address is counted once per chain.** Two seller rows can point at the same address;
 *    summing seller rows would count the same transfers twice. The duplicate is reported, not hidden.
 *  - **A `not measured` cell is never added as zero.** Such a chain is returned in `notMeasured` or
 *    `partiallyMeasured`, and the totals are labelled as covering measured addresses only.
 *  - **A measured zero is a zero.** A scanned address with no transfers is included as `0`, which is a
 *    different claim from `not measured`.
 */
export type MarketFigures = {
  week: string;
  capture: string;
  window: MeasuredBlock["window"];
  chains: MarketFigureChain[];
  transactions: number;
  valueUsd: number;
  notMeasured: MarketFigureGap[];
  partiallyMeasured: MarketFigureGap[];
  sellersWithoutMeasurement: number;
  addresses: number;
  sellerRowTransfers: number;
  sellerRowValueUsd: number;
  duplicateTransfers: number;
  duplicateValueUsd: number;
};

const round6 = (value: number): number => Math.round(value * 1_000_000) / 1_000_000;

export function deriveMarketFigures(week: ChainSplitWeek | null | undefined): MarketFigures | null {
  const measured = week?.measured;
  if (!week || !measured) return null;

  const chains = new Map<string, MarketFigureChain>();
  const gaps = new Map<string, MarketFigureGap>();
  const seenAddresses = new Set<string>();
  let addressCount = 0;
  let sellerRowTransfers = 0;
  let sellerRowValueUsd = 0;
  let duplicateTransfers = 0;
  let duplicateValueUsd = 0;

  const recordGap = (chain: string, chainName: string, reason: string | null) => {
    const entry = gaps.get(chain) ?? { chain, chainName: chainLabel(chain, chainName), cells: 0, reasons: [] };
    entry.cells += 1;
    if (reason && !entry.reasons.includes(reason)) entry.reasons.push(reason);
    gaps.set(chain, entry);
  };

  for (const seller of measured.sellers) {
    for (const cell of seller.perChain) {
      if (cell.status !== "measured" || cell.transfers24h === null || cell.valueUsd === null) {
        recordGap(cell.chain, cell.chainName, cell.reason);
        continue;
      }
      sellerRowTransfers += cell.transfers24h;
      sellerRowValueUsd += cell.valueUsd;
      // The same payee can appear under more than one host row; the chain + address is the unit that
      // received the transfers, so it is counted once.
      const address = (cell.address ?? "").toLowerCase();
      const key = `${cell.chain}|${address}`;
      if (seenAddresses.has(key)) {
        duplicateTransfers += cell.transfers24h;
        duplicateValueUsd += cell.valueUsd;
        continue;
      }
      seenAddresses.add(key);
      addressCount += 1;
      const entry = chains.get(cell.chain) ?? {
        chain: cell.chain,
        chainName: chainLabel(cell.chain, cell.chainName),
        transfers: 0,
        valueUsd: 0,
        addresses: 0,
      };
      entry.transfers += cell.transfers24h;
      entry.valueUsd += cell.valueUsd;
      entry.addresses += 1;
      chains.set(cell.chain, entry);
    }
  }

  const ordered = [...chains.values()].sort(
    (a, b) => b.transfers - a.transfers || b.valueUsd - a.valueUsd || a.chain.localeCompare(b.chain),
  );
  const notMeasured = [...gaps.values()].filter((gap) => !chains.has(gap.chain)).sort((a, b) => a.chain.localeCompare(b.chain));
  const partiallyMeasured = [...gaps.values()].filter((gap) => chains.has(gap.chain)).sort((a, b) => a.chain.localeCompare(b.chain));

  return {
    week: week.week,
    capture: week.capture.used.at,
    window: measured.window,
    chains: ordered,
    transactions: ordered.reduce((sum, chain) => sum + chain.transfers, 0),
    valueUsd: round6(ordered.reduce((sum, chain) => sum + chain.valueUsd, 0)),
    notMeasured,
    partiallyMeasured,
    sellersWithoutMeasurement: measured.coverage.notMeasuredSellers,
    addresses: addressCount,
    sellerRowTransfers,
    sellerRowValueUsd: round6(sellerRowValueUsd),
    duplicateTransfers,
    duplicateValueUsd: round6(duplicateValueUsd),
  };
}

/** A share of a derived total, to one decimal. A zero total is `not measured`, never `0.0%`. */
export function formatShare(part: number, total: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return NOT_MEASURED;
  return `${((part / total) * 100).toFixed(1)}%`;
}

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
