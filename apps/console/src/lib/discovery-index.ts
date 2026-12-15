/**
 * The scale of the x402 discovery indexes, beside our own host count (#1284).
 *
 * 402board counts **host listings** (hostnames) in its committed listings capture. The two public
 * discovery indexes count **resources** (paid endpoints): Coinbase CDP reported 51,147 and Circle
 * 3,857 when fetched on 2026-12-15. Resources, hostnames and payees are three units — not three
 * estimates of one market size — and a host can advertise several resources, so the counts differ
 * without contradicting each other. The artefact records the totals, the dates and the URLs; no
 * surface types a number and no surface adds the counts together.
 */
import DISCOVERY_INDEX_JSON from "@/lib/discovery-index.generated.json";
import { MARKET, MARKET_SOURCE, marketCounts } from "@/lib/listings";

export interface DiscoveryIndexEntry {
  id: string;
  name: string;
  /** The public endpoint whose `pagination.total` this figure quotes. */
  url: string;
  /** What the index counts: resources (endpoints), never hosts or payees. */
  unit: string;
  /** The JSON field the figure was read from. */
  quote: string;
  total: number;
  fetchedAt: string;
  earlierReads?: { fetchedAt: string; total: number; note?: string }[];
}

export interface DiscoveryIndexRecord {
  schema: number;
  fetchedAt: string;
  method: string;
  indexes: DiscoveryIndexEntry[];
}

export interface HostCount {
  /** Host listings (hostnames) in the committed listings capture. */
  count: number;
  unit: "host listings";
  /** The listings capture's date. */
  captureDate: string;
  /** The snapshots' own generated timestamp, stated as a date. */
  generatedDate: string;
}

const dateOnly = (value: string) => value.slice(0, 10);

/** Validate the committed artefact. A snapshot that loses a total, date or URL fails here rather than rendering. */
export function readDiscoveryIndexes(record: unknown = DISCOVERY_INDEX_JSON): DiscoveryIndexRecord {
  const candidate = record as Partial<DiscoveryIndexRecord> | null;
  if (!candidate || !Array.isArray(candidate.indexes) || candidate.indexes.length < 2) {
    throw new Error("discovery index: the committed artefact must carry both public indexes");
  }
  if (!candidate.fetchedAt || !candidate.method) {
    throw new Error("discovery index: the committed artefact must carry its fetch date and method");
  }
  for (const entry of candidate.indexes) {
    if (!entry || typeof entry.id !== "string" || typeof entry.name !== "string") {
      throw new Error("discovery index: an entry is missing its id or name");
    }
    if (!Number.isInteger(entry.total) || entry.total <= 0) {
      throw new Error(`discovery index: ${entry.id} has no positive integer total`);
    }
    if (!/^https:\/\//.test(entry.url ?? "")) {
      throw new Error(`discovery index: ${entry.id} has no https URL`);
    }
    if (!entry.fetchedAt || Number.isNaN(Date.parse(entry.fetchedAt))) {
      throw new Error(`discovery index: ${entry.id} has no fetch date`);
    }
    if (!entry.unit) throw new Error(`discovery index: ${entry.id} does not state its unit`);
  }
  return candidate as DiscoveryIndexRecord;
}

export const DISCOVERY_INDEXES: readonly DiscoveryIndexEntry[] = readDiscoveryIndexes().indexes;
export const DISCOVERY_INDEX_FETCHED_AT = readDiscoveryIndexes().fetchedAt;
export const DISCOVERY_INDEX_METHOD = readDiscoveryIndexes().method;

const count = new Intl.NumberFormat("en-US");
export function formatDiscoveryCount(value: number): string {
  return count.format(value);
}

/** Our own figure: the host listings (hostnames) in the committed listings capture. */
export function ourHostCount(snapshot: typeof MARKET = MARKET, source: typeof MARKET_SOURCE = MARKET_SOURCE): HostCount {
  return {
    count: marketCounts(snapshot).total,
    unit: "host listings",
    captureDate: source.capturedOn,
    generatedDate: dateOnly(source.generatedAt),
  };
}

/** What 402board counts and in which unit — the sentence every scale surface prints. */
export function hostUnitSentence(host: HostCount = ourHostCount()): string {
  return (
    `402board's unit is the host listing (a hostname): ${formatDiscoveryCount(host.count)} host listings in our ` +
    `committed listings capture (captured ${host.captureDate}, snapshot generated ${host.generatedDate}). ` +
    `That is a count of hosts, not of resources or endpoints and not of sellers (payees).`
  );
}

/** Ratio of one index's resources to our host listings, kept as a whole number because it is an order-of-magnitude comparison. */
export function resourcesPerHost(index: DiscoveryIndexEntry, host: HostCount = ourHostCount()): number {
  return Math.round(index.total / host.count);
}

/** The sentence that makes the three numbers three units, never a contradiction and never one market size. */
export function threeUnitsSentence(
  indexes: readonly DiscoveryIndexEntry[] = DISCOVERY_INDEXES,
  host: HostCount = ourHostCount(),
): string {
  const cdp = indexes.find((entry) => entry.id === "cdp") ?? indexes[0];
  const perHost = cdp ? resourcesPerHost(cdp, host) : null;
  return (
    `These are three different units, not three estimates of one thing: the two discovery indexes count resources ` +
    `(paid endpoints) fetched on ${dateOnly(DISCOVERY_INDEX_FETCHED_AT)}, while this board counts host listings ` +
    `(hostnames) captured ${host.captureDate}. One host can advertise many resources` +
    `${perHost ? ` — across the CDP index that is about ${perHost} per host` : ""} — so the totals differ because ` +
    `they count different things, not because one of them is wrong. The ${formatDiscoveryCount(host.count)} host ` +
    `listings are not the population of x402, and we do not add resources, host listings or payees into one ` +
    `"market size" number.`
  );
}

/** The line naming one index total with its date and URL. */
export function indexTotalLine(entry: DiscoveryIndexEntry): string {
  const earlier = entry.earlierReads?.length
    ? ` (earlier on ${dateOnly(entry.earlierReads[0].fetchedAt)}: ${formatDiscoveryCount(entry.earlierReads[0].total)} ${entry.unit})`
    : "";
  return `${formatDiscoveryCount(entry.total)} ${entry.unit} · fetched ${dateOnly(entry.fetchedAt)}${earlier} · ${entry.url}`;
}
