/**
 * The two public discovery indexes, as captured and joined to our census (#1286).
 *
 * Every figure here is derived from the dated snapshot by `scripts/capture-discovery-index.mjs`
 * and re-derived by `scripts/check-discovery-index.mjs`. Nothing on the page retypes a count:
 * resources (advertised URLs), hosts (hostnames) and payees (lower-cased payTo addresses) are
 * three units and are never summed into one market-size number.
 */
import GENERATED from "@/lib/discovery-index.generated.json";

export interface DiscoveryOverlap {
  censusHosts: number;
  censusPayees: number;
  hostsInCensus: number;
  hostsNotInCensus: number;
  payeesInCensus: number;
  payeesNotInCensus: number;
  resourcesWithCensusHost: number;
  resourcesWithCensusPayee: number;
  resourcesWithCensusHostOrPayee: number;
  hostsNotInCensusSample: string[];
}

export interface DiscoveryIndexRow {
  name: string;
  url: string;
  reportedTotal: number;
  fetchedRows: number;
  pages: number;
  requests: number;
  duplicatesDropped: number;
  resources: number;
  hosts: number;
  payees: number;
  accepts: number;
  payeeResourcePairs: number;
  networks: number;
  noPayee: number;
  noAccepts: number;
  overlap: DiscoveryOverlap;
}

export interface DiscoveryIndexSummary {
  schema: string;
  at: string;
  fetchedAt: string;
  sources: { cdp: string; circle: string };
  units: string;
  census: {
    at: string;
    hosts: number;
    payees: number;
    hostAt: string | null;
    payeeAt: string | null;
    hostSource: string | null;
    payeeSource: string | null;
    /** Census hostnames with at least one payTo from CDP/Circle (#1305); absent on older summaries. */
    hostsWithPayeeSet?: number;
    hostsWithoutPayeeSet?: number;
    hostsWithMultiplePayees?: number;
    /** Distinct payees the two indexes publish for census hostnames (#1305). */
    hostPayees?: number;
    sharedPayees?: number;
  };
  indexes: { cdp: DiscoveryIndexRow; circle: DiscoveryIndexRow };
  between: { resources: number; hosts: number; payees: number; hostsInBoth: string[]; payeesInBoth: string[] };
  sourceTotal: number;
  fetched: number;
  complete: boolean;
}

export const DISCOVERY_INDEX = GENERATED as unknown as DiscoveryIndexSummary;

const count = new Intl.NumberFormat("en-US");

export function formatDiscoveryCount(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? count.format(value) : "—";
}

export function discoveryIndexRows(summary: DiscoveryIndexSummary = DISCOVERY_INDEX): DiscoveryIndexRow[] {
  return [summary.indexes.cdp, summary.indexes.circle];
}

/** The fetch date is the snapshot's own date, never the wall clock. */
export function discoveryFetchDate(summary: DiscoveryIndexSummary = DISCOVERY_INDEX): string {
  return String(summary.at);
}

export function discoveryUnitsSentence(summary: DiscoveryIndexSummary = DISCOVERY_INDEX): string {
  return summary.units;
}

/**
 * The index scale beside a host count (#1284). The host count is one unit, not the population of x402:
 * the two indexes report resources (endpoints), and a resource count is not a host count. Both totals,
 * their fetch date and their URLs stay in this sentence so the comparison is readable where the host
 * count is, not only in the discovery panel.
 */
export function discoveryIndexScaleSentence(
  hostnames: number,
  summary: DiscoveryIndexSummary = DISCOVERY_INDEX,
): string {
  const [cdp, circle] = discoveryIndexRows(summary);
  return (
    `Our count is ${formatDiscoveryCount(hostnames)} hostnames — one unit of three, not the population of x402: ` +
    `the ${cdp.name} discovery index reported ${formatDiscoveryCount(cdp.reportedTotal)} resources and the ` +
    `${circle.name} discovery index reported ${formatDiscoveryCount(circle.reportedTotal)} resources, both fetched ` +
    `${summary.at} (${cdp.url}; ${circle.url}). Resources (endpoints), hostnames (providers) and payees (addresses) ` +
    `are three units, not a contradiction, and they are never summed into one market-size number.`
  );
}

/** A short overlap sentence for one index: the two census joins, never a combined percentage. */
export function discoveryOverlapSentence(row: DiscoveryIndexRow): string {
  return (
    `${formatDiscoveryCount(row.overlap.hostsInCensus)} of ${formatDiscoveryCount(row.hosts)} hosts and ` +
    `${formatDiscoveryCount(row.overlap.payeesInCensus)} of ${formatDiscoveryCount(row.payees)} payees are also in our census.`
  );
}
