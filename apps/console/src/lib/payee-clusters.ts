/**
 * Income by payee cluster, with the host count beside it (#1789 / R725 / R726).
 *
 * The market page ranks one payee at a time; this section ranks R724's seller unit instead. A
 * cluster is a connected component of the host-payee graph (payees named on one host are one
 * seller, transitively), so a seller publishing an EVM and a Solana address counts once and a
 * fleet on one address counts once. Income is de-duplicated per cluster, never per host:
 * `income7dUsd` is the payee's own inflow repeated on every host that shares it (R726), so adding
 * hosts would count one seller many times.
 *
 * The finding is the anti-correlation: the top income cluster is a 1-host seller, and the fleets
 * with 124 and 132 hosts earn dollars. The artefact's own guard refuses a record where the largest
 * income cluster does not out-earn the biggest host fleet.
 */
import generated from "@/lib/payee-clusters.generated.json";

import { formatIncomeExclusion } from "@/lib/non-receivable";
import { clusterHasSharedRow, sharedRowClusterLabel } from "@/lib/shared-payee-origins";

export interface PayeeClusterSource {
  path: string;
  at: string;
  rows: number;
  sha256: string;
}

export interface PayeeClusterRow {
  rank: number;
  label: string;
  payees: string[];
  hosts: number;
  incomeUsd: number;
  share: number;
}

export interface PayeeClusterExcludedRow {
  host: string;
  payees: string[];
  incomeUsd: number;
}

export interface PayeeClustersRecord {
  schema: string;
  rule: string;
  incomeRule: string;
  population: {
    volumeRows: number;
    hostsWithReceivablePayee: number;
    excludedNonReceivableHosts: number;
    noPayeeHosts: number;
    payees: number;
    clusters: number;
    singleHostClusters: number;
    clustersOverHostThreshold: number;
  };
  income7dUsd: {
    totalUsd: number;
    /** Sum over every joined host row, including the non-receivable and no-payee hosts. */
    rawHostSumUsd: number;
    /** Income carried by hosts naming a non-receivable sink, excluded whole from `totalUsd`. */
    excludedUsd: number;
    excludedShareOfRawSum: number | null;
    topTenUsd: number;
    topTenShare: number;
  };
  /** The non-receivable hosts and their income, listed beside the total (#1788 / R725). */
  excluded: PayeeClusterExcludedRow[];
  topClusters: PayeeClusterRow[];
  hostFleets: PayeeClusterRow[];
  source: { sweep: PayeeClusterSource; volume: PayeeClusterSource };
  generatedBy: string;
}

export const PAYEE_CLUSTERS = generated as unknown as PayeeClustersRecord;

const count = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

export function formatClusterCount(value: number): string {
  return count.format(value);
}

export function formatClusterUsd(value: number): string {
  return usd.format(value);
}

/**
 * A market total, printed rounded to the dollar: the exact 2026-12-20 figure is $705,049.51 and the
 * row that asks for it states $705,050. Row incomes keep their cents through `formatClusterUsd`; the
 * code always reads the exact figure from the artefact.
 */
export function formatClusterTotalUsd(value: number): string {
  return `$${count.format(Math.round(value))}`;
}

/** A near-zero share is stated as such: "0.00%" would read as zero, and $2.70 is not zero. */
export function formatClusterShare(value: number): string {
  const percent = value * 100;
  if (percent > 0 && percent < 0.01) return "<0.01%";
  return `${percent.toFixed(2)}%`;
}

/** The headline: the concentration and the anti-correlation, both from the record. */
export function clusterHeadlineSentence(record: PayeeClustersRecord = PAYEE_CLUSTERS): string {
  const top = record.topClusters[0];
  const fleet = record.hostFleets[0];
  return (
    `The top ${record.topClusters.length} payee clusters hold ${formatClusterShare(record.income7dUsd.topTenShare)} of the ` +
    `${formatClusterTotalUsd(record.income7dUsd.totalUsd)} de-duplicated 7-day income, and the largest is ` +
    `${top.label}: ${formatClusterUsd(top.incomeUsd)} on ${top.hosts} host${top.hosts === 1 ? "" : "s"}. ` +
    `The cluster with the most hosts, ${fleet.label}, has ${formatClusterCount(fleet.hosts)} hosts and earns ` +
    `${formatClusterUsd(fleet.incomeUsd)}.`
  );
}

/**
 * The label the page prints. A cluster that contains the shared 0x480cd4 row names its four
 * x402scan origins (#2012 / R894), not the single host our 2026-12-20 sweep saw; every other
 * cluster keeps the sweep's host-family label.
 */
export function clusterLabel(row: PayeeClusterRow): string {
  return clusterHasSharedRow(row.payees) ? sharedRowClusterLabel() : row.label;
}

/** The named top three, because the row asks for them by name and amount. */
export function clusterNamesSentence(record: PayeeClustersRecord = PAYEE_CLUSTERS): string {
  const [first, second, third] = record.topClusters;
  const part = (row: PayeeClusterRow) => `${clusterLabel(row)} ${formatClusterUsd(row.incomeUsd)} on ${row.hosts} host${row.hosts === 1 ? "" : "s"}`;
  const rest = [first, second, third].filter(Boolean).map(part);
  return `${rest.slice(0, -1).join(", ")} and ${rest[rest.length - 1]} are the top three by income.`;
}

/** The dedupe warning, in the market page's own wording. */
export function clusterRepeatSentence(record: PayeeClustersRecord = PAYEE_CLUSTERS): string {
  return (
    `income7dUsd is per payee and repeated on every host that shares the payee, so a cluster's income is counted once: ` +
    `one host contributes to its primary payTo and an identical value on several hosts is one figure (R726). ` +
    `${formatClusterCount(record.population.hostsWithReceivablePayee)} hosts with a receivable payee give ` +
    `${formatClusterCount(record.population.payees)} payees and ${formatClusterCount(record.population.clusters)} clusters; ` +
    `${formatClusterCount(record.population.singleHostClusters)} clusters are a single host and ` +
    `${formatClusterCount(record.population.clustersOverHostThreshold)} have more than 20.`
  );
}

/**
 * The exclusion line beside the total (#1788 / R725): the included figure, the non-receivable
 * amount and the hosts that carried it, with both the raw host sum and the excluded share.
 */
export function incomeExclusionSentence(record: PayeeClustersRecord = PAYEE_CLUSTERS): string {
  return formatIncomeExclusion({
    totalUsd: record.income7dUsd.totalUsd,
    excludedUsd: record.income7dUsd.excludedUsd,
    rawSumUsd: record.income7dUsd.rawHostSumUsd,
    excludedShareOfRawSum: record.income7dUsd.excludedShareOfRawSum,
    excludedHosts: record.excluded,
  });
}

/** Where the numbers came from, with both dates and the exclusion. */
export function clusterSourceSentence(record: PayeeClustersRecord = PAYEE_CLUSTERS): string {
  return (
    `Derived by ${record.generatedBy} from the ${record.source.sweep.at} host sweep (${record.source.sweep.path}, ` +
    `${record.source.sweep.sha256.slice(0, 12)}) joined to the ${record.source.volume.at} observatory capture ` +
    `(${record.source.volume.path}, ${record.source.volume.sha256.slice(0, 12)}). ` +
    `${formatClusterCount(record.population.excludedNonReceivableHosts)} hosts naming a non-receivable address ` +
    `(the zero address or the burn sentinel) are excluded whole, and ${formatClusterCount(record.population.noPayeeHosts)} ` +
    `carried no payable address in the capture.`
  );
}

export const CLUSTER_LIMITS = [
  "A cluster is a seller unit, not a person: co-occurrence on a host groups addresses, and it cannot prove they share an owner.",
  "Income is the observatory's per-payee 7-day USDC inflow, not x402 revenue, and it is not settled value (R169/R726).",
  "The cluster income is de-duplicated: it is not the host count times any host's figure, and it is not the raw host sum.",
] as const;
