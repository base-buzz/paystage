import RAW from "./payout-address-clusters.generated.json";

/**
 * #1368 — the payout-address attribution rule behind 402board's address-level figures.
 *
 * The generated JSON is byte-identical to the ops member list
 * `docs/state/payout-address-clusters-2026-12-16.json`: the 2026-12-16 observatory provider snapshot joined
 * to the 2026-12-14 host sweep on lowercase hostname, grouped by lowercased non-zero `payTo`. A shared
 * address is one payee, not necessarily one seller, and its income is counted once — never summed per host.
 */
export interface PayoutAddressCluster {
  payTo: string;
  hostCount: number;
  income7dUsd: number;
  sumIncome7dUsd: number;
  identical: boolean;
  flaggedShared: number;
  flaggedNotShared: number;
  hosts: string[];
}

interface PayoutAddressArtifact {
  schema: string;
  measuredAt: string;
  sources: { snapshot: { providers: number }; sweep: { rows: number; at: string } };
  method: string;
  totals: {
    obsProviders: number;
    joined: number;
    noSweepRow: number;
    joinedWithUsablePayTo: number;
    joinedNoUsablePayTo: number;
    distinctAddresses: number;
    multiHostAddresses: number;
    hostsInMultiHostAddresses: number;
    incomeHostSum: number;
    incomePerAddress: number;
    duplicateUsd: number;
    duplicatePct: number;
    allFlaggedTrueClusters: number;
    allFlaggedFalseClusters: number;
    mixedFlagClusters: number;
    falseFlaggedHostsInMulti: number;
  };
  zeroAddress: { payTo: string; hosts: Array<{ host: string }> };
  clusters: PayoutAddressCluster[];
}

const ARTIFACT = RAW as unknown as PayoutAddressArtifact;
const CLUSTERS = ARTIFACT.clusters;

export const PAYOUT_ADDRESS_DATE = ARTIFACT.measuredAt.slice(0, 10);
export const PAYOUT_ADDRESS_MEMBER_LIST_URL = "https://402board.com/payout-address-clusters-2026-12-16.json";

export const PAYOUT_ADDRESS_COVERAGE = {
  providers: ARTIFACT.totals.obsProviders,
  addressableHosts: ARTIFACT.totals.joinedWithUsablePayTo,
  distinctAddresses: ARTIFACT.totals.distinctAddresses,
  outsideMap: ARTIFACT.totals.obsProviders - ARTIFACT.totals.joinedWithUsablePayTo,
  noSweepRow: ARTIFACT.totals.noSweepRow,
  noUsablePayTo: ARTIFACT.totals.joinedNoUsablePayTo,
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export const PAYOUT_ADDRESS_SHARED = {
  addresses: CLUSTERS.length,
  hosts: CLUSTERS.reduce((sum, cluster) => sum + cluster.hostCount, 0),
  incomeOnceUsd: round2(CLUSTERS.reduce((sum, cluster) => sum + cluster.income7dUsd, 0)),
  flagFalseClusters: CLUSTERS.filter((cluster) => cluster.flaggedNotShared === cluster.hostCount).length,
  flagTrueClusters: CLUSTERS.filter((cluster) => cluster.flaggedNotShared === 0).length,
  mixedFlagClusters: CLUSTERS.filter(
    (cluster) => cluster.flaggedNotShared > 0 && cluster.flaggedShared > 0,
  ).length,
  flagFalseHosts: CLUSTERS.reduce((sum, cluster) => sum + cluster.flaggedNotShared, 0),
  duplicateUsd: round2(ARTIFACT.totals.duplicateUsd),
  duplicatePct: ARTIFACT.totals.duplicatePct,
};

/** The largest shared payees by address-level income — one row per payee, counted once. */
export const TOP_SHARED_ADDRESSES: PayoutAddressCluster[] = [...CLUSTERS]
  .sort((a, b) => b.income7dUsd - a.income7dUsd)
  .slice(0, 15);

export function formatPayoutUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** `payoutAddressShared` is per host, so a shared address can be mixed. */
export function flagLabel(cluster: PayoutAddressCluster): string {
  if (cluster.flaggedNotShared === 0) return `true on all ${cluster.hostCount} hosts`;
  if (cluster.flaggedShared === 0) return `false on all ${cluster.hostCount} hosts`;
  return `mixed (${cluster.flaggedShared} true · ${cluster.flaggedNotShared} false)`;
}
