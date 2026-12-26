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

export interface PayeeClusterSource {
  path: string;
  at: string;
  rows: number;
  sha256: string;
}

/** #1696: a large-value host's receipts split by a dated on-chain measurement, when one exists. */
export interface MeasuredReceiptSplit {
  treasuryUsd: number;
  apiSalesUsd: number;
  research: string;
}

export interface PayeeClusterRow {
  rank: number;
  label: string;
  payees: string[];
  hosts: number;
  incomeUsd: number;
  share: number;
  /** #1696: the observatory flagged a payee in this cluster as a large-value (treasury) address. */
  largeValueAddress: boolean;
  measuredSplit: MeasuredReceiptSplit | null;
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
  income7dUsd: { totalUsd: number; topTenUsd: number; topTenShare: number };
  /** #1696: the treasury-receipt class inside the total, with its rule. */
  receipts: {
    rule: string;
    largeValueClusters: number;
    largeValueUsd: number;
    measuredSplitUsd: number;
  };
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

/** The named top three, because the row asks for them by name and amount. */
export function clusterNamesSentence(record: PayeeClustersRecord = PAYEE_CLUSTERS): string {
  const [first, second, third] = record.topClusters;
  const part = (row: PayeeClusterRow) => `${row.label} ${formatClusterUsd(row.incomeUsd)} on ${row.hosts} host${row.hosts === 1 ? "" : "s"}`;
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
 * #1696: the receipts sentence. The income total is payee receipts, not API sales, and the one
 * large-value host in it is named with its measured split.
 */
export function clusterReceiptsSentence(record: PayeeClustersRecord = PAYEE_CLUSTERS): string {
  const measured = record.topClusters.filter((row) => row.largeValueAddress && row.measuredSplit);
  const named = measured
    .map(
      (row) =>
        `${row.label} (${formatClusterUsd(row.incomeUsd)}: ${formatClusterUsd(row.measuredSplit!.treasuryUsd)} treasury receipt + ` +
        `${formatClusterUsd(row.measuredSplit!.apiSalesUsd)} x402 sales, ${row.measuredSplit!.research})`,
    )
    .join("; ");
  return (
    `The income above is payee receipts, not API sales: any USDC inflow at a payee address, whatever its source. ` +
    `${formatClusterCount(record.receipts.largeValueClusters)} cluster holds a large-value (treasury) address and ` +
    `${formatClusterUsd(record.receipts.largeValueUsd)} of the total` +
    (named ? `: ${named}.` : ".") +
    ` The observatory's largeValueAddress flag means a payee averaging over $20,000 per payer — its own rule calls that ` +
    `a treasury, exchange or trading address, not API sales. The total is unchanged; this is what part of it is.`
  );
}

/** Where the numbers came from, with both dates and the exclusion. */
export function clusterSourceSentence(record: PayeeClustersRecord = PAYEE_CLUSTERS): string {  return (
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
