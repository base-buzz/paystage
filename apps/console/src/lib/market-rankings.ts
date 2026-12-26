/**
 * The rankings that sit beside the payee catalogue (#907, #1791).
 *
 * The market tab used to publish one table, ranked by transfers, under a copy that called its rows "sellers". A reader could
 * therefore rank by one dimension and read the result as "biggest seller". This module supplies the other two dimensions —
 * transfers per host listing and income per payee cluster — and states the population, the window and the capture date.
 *
 * The rules it keeps:
 *
 *  - **A host listing is not a seller, and a repeated income is not a second income.** The transfers ranking is one row
 *    per host listing. The income ranking is one row per payee cluster (R724's seller unit), drawn from the de-duplicated
 *    2026-12-20 capture: `income7dUsd` is the payee's own 7-day USDC inflow repeated on every host that shares the payee
 *    (R148, R726), so summing or ranking it per host counts one seller many times. The caption says the rows are clusters,
 *    not host listings.
 *  - **Payable only.** The observatory excludes entries whose 402 challenge declares itself an example/template/demo/unpayable
 *    or whose `payTo` is the zero address. Those hosts are omitted from both rankings; the count is named, never hidden.
 *  - **No figure is retyped.** Counts come from `market-observatory.providers.json`; the income rows, the de-duplicated
 *    total and its population come from `payee-clusters.generated.json`.
 */
import OBSERVATORY_JSON from "@/lib/market-observatory.generated.json";
import PROVIDERS_JSON from "@/lib/market-observatory.providers.json";
import { PAYEE_CLUSTERS } from "@/lib/payee-clusters";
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

export interface HostRankingRow {
  rank: number;
  host: string;
  value: number;
}

/** One payee cluster in the income ranking: a seller unit, never a single hostname. */
export interface IncomeRankingRow {
  rank: number;
  label: string;
  hosts: number;
  payees: number;
  value: number;
  /** #1696: the row is a treasury receipt (observatory largeValueAddress), not API sales. */
  largeValueAddress: boolean;
  /** #1696: the dated on-chain split of that receipt, when one was measured. */
  measuredSplit: { treasuryUsd: number; apiSalesUsd: number; research: string } | null;
}

/** The top host listings by USDC transfers in the observatory's 7-day window, payable population only. */
export function transferRanking(limit = 10): HostRankingRow[] {
  return [...PAYABLE_PROVIDERS]
    .filter((row) => row.transfers7d > 0)
    .sort((a, b) => b.transfers7d - a.transfers7d || a.host.localeCompare(b.host))
    .slice(0, limit)
    .map((row, index) => ({ rank: index + 1, host: row.host, value: row.transfers7d }));
}

/**
 * The top payee clusters by de-duplicated income (#1791).
 *
 * One row per cluster (R724's seller unit), never one per hostname: the source field repeats the payee's income on
 * every host sharing it (R726), so a host-level ranking would put one seller in several slots and a host-level sum
 * would count it several times.
 */
export function incomeRanking(limit = 10): IncomeRankingRow[] {
  return PAYEE_CLUSTERS.topClusters.slice(0, limit).map((row) => ({
    rank: row.rank,
    label: row.label,
    hosts: row.hosts,
    payees: row.payees.length,
    value: row.incomeUsd,
    largeValueAddress: row.largeValueAddress,
    measuredSplit: row.measuredSplit,
  }));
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

/**
 * The caption under the income ranking: the de-duplicated payee population, the total and the capture date.
 *
 * `PAYEE_CLUSTERS.income7dUsd.totalUsd` is the exact figure ($705,049.51 on the 2026-12-20 capture). Copy prints it rounded
 * to the dollar ($705,050) because the row it answers states the market total that way; no cents are retyped here.
 */
export function incomeRankingCaption(): string {
  return (
    `Population: ${formatCount(PAYEE_CLUSTERS.population.hostsWithReceivablePayee)} hostnames (providers) with a receivable payee in the ` +
    `${PAYEE_CLUSTERS.source.volume.at} observatory capture, across ${formatCount(PAYEE_CLUSTERS.population.volumeRows)} ` +
    `providers (hostnames) and ${formatCount(PAYEE_CLUSTERS.population.payees)} payees. Income is de-duplicated per payee cluster: ` +
    `${formatCount(PAYEE_CLUSTERS.population.clusters)} clusters hold $${formatCount(Math.round(PAYEE_CLUSTERS.income7dUsd.totalUsd))} ` +
    `of 7-day income, and the top ${formatCount(PAYEE_CLUSTERS.topClusters.length)} hold ` +
    `${(PAYEE_CLUSTERS.income7dUsd.topTenShare * 100).toFixed(1)}%. The row is a payee cluster, not a host listing; ` +
    `income7dUsd is the payee's own inflow repeated on every host that shares the payee (R726) — ` +
    `payee receipts, not API sales: ${formatCount(PAYEE_CLUSTERS.receipts.largeValueClusters)} cluster ` +
    `(${formatCount(Math.round(PAYEE_CLUSTERS.receipts.largeValueUsd))}) is a treasury address's receipts, ` +
    `not sales.`
  );
}
