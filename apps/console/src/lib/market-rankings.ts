/**
 * The two host-listing rankings that sit beside the payee catalogue (#907).
 *
 * The market tab used to publish one table, ranked by transfers, under a copy that called its rows "sellers". A reader could
 * therefore rank by one dimension and read the result as "biggest seller". This module supplies the other two dimensions —
 * transfers and payable income — from the committed observatory provider capture, and states the population, the window and
 * the capture date that every row is drawn from.
 *
 * The rules it keeps:
 *
 *  - **A host listing is not a seller.** Every ranking here is one row per host, and the captions say so. The payee
 *    ranking beside them (the #906 catalogue) is one row per payee, ranked by its host listings.
 *  - **Payable only.** The observatory excludes entries whose 402 challenge declares itself an example/template/demo/unpayable
 *    or whose `payTo` is the zero address. Those hosts are omitted from both rankings; the count is named, never hidden.
 *  - **No figure is retyped.** Counts come from `market-observatory.providers.json`; the published income total, the
 *    per-transfer ceiling and the flagged count come from `market-observatory.generated.json`.
 */
import OBSERVATORY_JSON from "@/lib/market-observatory.generated.json";
import PROVIDERS_JSON from "@/lib/market-observatory.providers.json";
import { formatCount } from "@/lib/payee-map";

interface ProviderRow {
  host: string;
  income7dUsd: number;
  transfers7d: number;
  payers7d: number;
}

interface ProvidersFile {
  at: string;
  source: string;
  sourceTotal: number;
  fetched: number;
  complete: boolean;
  rows: ProviderRow[];
}

interface ObservatoryFile {
  at: string;
  providers: number;
  withTransfer: number;
  income7dUsd: {
    countedUsd: number;
    excluded: { host: string }[];
    validity?: {
      excluded: { host: string; transfers7d: number }[];
      countedTransfers: number;
      ceiling: { valueUsd: number };
      flaggedCount: number;
    } | null;
  };
}

const PROVIDERS = PROVIDERS_JSON as unknown as ProvidersFile;
const OBSERVATORY = OBSERVATORY_JSON as unknown as ObservatoryFile;

/** The capture every row in these rankings comes from. Never "today". */
export const RANKING_CAPTURE_DATE = PROVIDERS.at;
export const RANKING_SOURCE = PROVIDERS.source;

/** The hosts the observatory's payable-only rule removes. One list, so the two rankings cannot disagree. */
const EXCLUDED_HOSTS = new Set(
  (OBSERVATORY.income7dUsd.validity?.excluded ?? OBSERVATORY.income7dUsd.excluded).map((row) => row.host.trim().toLowerCase()),
);

/** The payable population — every provider in the capture except the example/unpayable/zero-payTo entries. */
export const PAYABLE_PROVIDERS = PROVIDERS.rows.filter((row) => !EXCLUDED_HOSTS.has(row.host.trim().toLowerCase()));

/** The capture's population, stated once. */
export const RANKING_POPULATION = {
  providers: PROVIDERS.rows.length,
  withTransfer: PROVIDERS.rows.filter((row) => row.transfers7d > 0).length,
  payableProviders: PAYABLE_PROVIDERS.length,
  payableWithTransfer: PAYABLE_PROVIDERS.filter((row) => row.transfers7d > 0).length,
  excludedProviders: PROVIDERS.rows.length - PAYABLE_PROVIDERS.length,
  excludedWithTransfer: PROVIDERS.rows.filter(
    (row) => EXCLUDED_HOSTS.has(row.host.trim().toLowerCase()) && row.transfers7d > 0,
  ).length,
} as const;

/** The published payable-only income and the ceiling it was screened with, read from the committed capture. */
export const PAYABLE_INCOME = {
  countedUsd: OBSERVATORY.income7dUsd.countedUsd,
  countedTransfers: OBSERVATORY.income7dUsd.validity?.countedTransfers ?? null,
  ceilingUsd: OBSERVATORY.income7dUsd.validity?.ceiling.valueUsd ?? null,
  flaggedCount: OBSERVATORY.income7dUsd.validity?.flaggedCount ?? null,
} as const;

export interface HostRankingRow {
  rank: number;
  host: string;
  value: number;
}

/** The top host listings by USDC transfers in the observatory's 7-day window, payable population only. */
export function transferRanking(limit = 10): HostRankingRow[] {
  return [...PAYABLE_PROVIDERS]
    .filter((row) => row.transfers7d > 0)
    .sort((a, b) => b.transfers7d - a.transfers7d || a.host.localeCompare(b.host))
    .slice(0, limit)
    .map((row, index) => ({ rank: index + 1, host: row.host, value: row.transfers7d }));
}

/** The top host listings by income, payable population only. Income is the observatory's reported figure, not settled value. */
export function incomeRanking(limit = 10): HostRankingRow[] {
  return [...PAYABLE_PROVIDERS]
    .filter((row) => row.income7dUsd > 0)
    .sort((a, b) => b.income7dUsd - a.income7dUsd || a.host.localeCompare(b.host))
    .slice(0, limit)
    .map((row, index) => ({ rank: index + 1, host: row.host, value: row.income7dUsd }));
}

/** The caption under the transfers ranking: dimension, population, window and capture date. */
export function transfersRankingCaption(): string {
  return (
    `Population: the ${formatCount(RANKING_POPULATION.providers)} hostnames (providers) in the ${RANKING_CAPTURE_DATE} observatory ` +
    `capture; ${formatCount(RANKING_POPULATION.withTransfer)} had a USDC transfer in the 7-day window, and ` +
    `${formatCount(RANKING_POPULATION.excludedWithTransfer)} of the ${formatCount(RANKING_POPULATION.excludedProviders)} ` +
    `excluded example/unpayable/zero-payTo entries had one, leaving ` +
    `${formatCount(RANKING_POPULATION.payableWithTransfer)} payable hostnames with a transfer. ` +
    `The row is a host listing, not a seller.`
  );
}

/** The caption under the income ranking: payable-only population, total, ceiling and capture date. */
export function incomeRankingCaption(): string {
  const ceiling = PAYABLE_INCOME.ceilingUsd === null ? "an unstated ceiling" : `$${PAYABLE_INCOME.ceilingUsd.toFixed(2)}`;
  const flagged = PAYABLE_INCOME.flaggedCount === null ? "an unstated number of" : formatCount(PAYABLE_INCOME.flaggedCount);
  return (
    `Population: ${formatCount(RANKING_POPULATION.payableProviders)} payable hostnames (providers) in the ${RANKING_CAPTURE_DATE} ` +
    `observatory capture, after ${formatCount(RANKING_POPULATION.excludedProviders)} example/unpayable/zero-payTo entries left ` +
    `the payable-only total of $${formatCount(PAYABLE_INCOME.countedUsd)}. ${flagged} hostnames above the ${ceiling}-per-transfer ` +
    `99th-percentile ceiling are flagged and kept visible. The row is a host listing, not a seller.`
  );
}
