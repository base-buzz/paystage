/**
 * #1305 — the census host rows and their distinct payees.
 *
 * The observatory snapshot behind the census carries a `payoutAddressShared` boolean but no address.
 * A boolean is not a payee set: it cannot say which address is shared or with whom. The Coinbase CDP
 * and Circle discovery captures do publish each resource's `payTo`, so `host-census.generated.json`
 * carries, per census hostname, `payee_count`, `payee_set` (lower-cased addresses) and `top_payee`
 * where those indexes give an address, and nulls where they do not — "unknown", never zero payees.
 *
 * Every figure printed here comes from that committed artefact, and every count names its unit
 * (hostnames, payees). Two hostnames sharing a payee is a shared settlement address, not proof of
 * one operator or company.
 */
import GENERATED from "@/lib/host-census.generated.json";
import { DISCOVERY_INDEX, formatDiscoveryCount, type DiscoveryIndexSummary } from "@/lib/discovery-index";

export interface HostCensusRow {
  host: string;
  /** Distinct lower-cased payTo addresses on this host; null when neither index has an address for it. */
  payee_count: number | null;
  payee_set: string[] | null;
  top_payee: string | null;
  payee_sources: string[];
}

export interface SharedPayeeRow {
  payee: string;
  host_count: number;
  hosts: string[];
}

export interface HostCensusRecord {
  schema: string;
  at: string;
  source: { cdp: string; circle: string };
  census: {
    hosts: number;
    hostSource: string | null;
    snapshot: string | null;
    payeeSources: string[];
  };
  boundaries: {
    payoutAddressShared: string;
    shared_payee: string;
  };
  summary: {
    hosts: number;
    hosts_with_payee_set: number;
    hosts_without_payee_set: number;
    hosts_with_multiple_payees: number;
    distinct_payees: number;
    shared_payees: number;
  };
  rows: HostCensusRow[];
  shared_payees: SharedPayeeRow[];
}

const SCHEMA = "paystage-host-census/v1";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const count = new Intl.NumberFormat("en-US");

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** Validate the committed snapshot; a malformed payee row fails here rather than rendering. */
export function readHostCensus(record: unknown = GENERATED): HostCensusRecord {
  const candidate = record as Partial<HostCensusRecord> | null;
  if (!candidate || typeof candidate !== "object") throw new Error("host-census: the committed snapshot is not an object");
  if (candidate.schema !== SCHEMA) throw new Error(`host-census: schema is "${String(candidate.schema)}", expected ${SCHEMA}`);
  if (!DATE.test(String(candidate.at ?? ""))) throw new Error("host-census: the snapshot has no YYYY-MM-DD date");
  const boundaries = candidate.boundaries;
  if (!boundaries || !/not a payee_set/i.test(String(boundaries.payoutAddressShared ?? ""))) {
    throw new Error("host-census: boundaries.payoutAddressShared must say the boolean is not a payee_set");
  }
  if (!Array.isArray(candidate.rows) || candidate.rows.length === 0) throw new Error("host-census: rows[] is missing or empty");
  const hosts = new Set<string>();
  let withPayeeSet = 0;
  let multi = 0;
  const payeeHosts = new Map<string, number>();
  for (const row of candidate.rows) {
    if (!row || typeof row.host !== "string" || row.host.trim() === "") throw new Error("host-census: a row has no host");
    if (row.host !== row.host.toLowerCase()) throw new Error(`host-census: ${row.host} is not lower-cased`);
    if (hosts.has(row.host)) throw new Error(`host-census: duplicate host row ${row.host}`);
    hosts.add(row.host);
    if ("payoutAddressShared" in (row as unknown as Record<string, unknown>)) {
      throw new Error(`host-census: ${row.host} stores payoutAddressShared as if it were a payee set`);
    }
    if (row.payee_count === null || row.payee_set === null) {
      if (row.payee_count !== null || row.payee_set !== null || row.top_payee !== null) {
        throw new Error(`host-census: ${row.host} mixes unknown payee fields with values`);
      }
      continue;
    }
    if (!isCount(row.payee_count) || !Array.isArray(row.payee_set)) throw new Error(`host-census: ${row.host} has an invalid payee_set`);
    if (row.payee_count !== row.payee_set.length) throw new Error(`host-census: ${row.host} payee_count != payee_set length`);
    for (const payee of row.payee_set) {
      if (typeof payee !== "string" || payee !== payee.toLowerCase() || payee.trim() === "") {
        throw new Error(`host-census: ${row.host} has a non-lower-cased payee`);
      }
    }
    if (row.payee_set.length > 0 && (typeof row.top_payee !== "string" || !row.payee_set.includes(row.top_payee))) {
      throw new Error(`host-census: ${row.host} top_payee is not in payee_set`);
    }
    if (row.payee_set.length > 0) withPayeeSet += 1;
    if (row.payee_set.length > 1) multi += 1;
    for (const payee of row.payee_set) payeeHosts.set(payee, (payeeHosts.get(payee) ?? 0) + 1);
  }
  const summary = candidate.summary;
  if (!summary || typeof summary !== "object") throw new Error("host-census: summary is missing");
  if (summary.hosts !== hosts.size) throw new Error(`host-census: summary.hosts ${summary.hosts} != rows ${hosts.size}`);
  if (summary.hosts_with_payee_set !== withPayeeSet) throw new Error("host-census: summary.hosts_with_payee_set disagrees with rows");
  if (summary.hosts_without_payee_set !== hosts.size - withPayeeSet) throw new Error("host-census: summary.hosts_without_payee_set disagrees with rows");
  if (summary.hosts_with_multiple_payees !== multi) throw new Error("host-census: summary.hosts_with_multiple_payees disagrees with rows");
  if (summary.distinct_payees !== payeeHosts.size) throw new Error("host-census: summary.distinct_payees disagrees with rows");
  const sharedCount = [...payeeHosts.values()].filter((value) => value > 1).length;
  if (summary.shared_payees !== sharedCount) throw new Error("host-census: summary.shared_payees disagrees with rows");
  if (!Array.isArray(candidate.shared_payees) || candidate.shared_payees.length !== sharedCount) {
    throw new Error("host-census: shared_payees[] does not cover every payee on more than one host");
  }
  for (const entry of candidate.shared_payees) {
    if (!entry || typeof entry.payee !== "string" || entry.payee !== entry.payee.toLowerCase()) {
      throw new Error("host-census: shared_payees has an invalid payee");
    }
    const expected = payeeHosts.get(entry.payee) ?? 0;
    if (!isCount(entry.host_count) || entry.host_count !== expected) throw new Error(`host-census: shared payee ${entry.payee} host_count disagrees`);
    if (!Array.isArray(entry.hosts) || entry.hosts.length !== entry.host_count) throw new Error(`host-census: shared payee ${entry.payee} hosts[] disagrees`);
  }
  return candidate as HostCensusRecord;
}

export const HOST_CENSUS: HostCensusRecord = readHostCensus();

/** `3,902` — a count formatted in one place. */
export function formatHostCensusCount(value: number): string {
  return count.format(value);
}

/**
 * The coverage line: the hosts and the payees each source publishes, beside one another (#1305).
 * Only CDP and Circle name payees; PayAI, x402-list.com and the tools atlas publish hosts without
 * addresses, so they are not given a payee count here.
 */
export function hostCensusCoverageSentence(
  record: HostCensusRecord = HOST_CENSUS,
  summary: DiscoveryIndexSummary = DISCOVERY_INDEX,
): string {
  const cdp = summary.indexes.cdp;
  const circle = summary.indexes.circle;
  return (
    `Coverage: the Coinbase CDP discovery index reports ${formatDiscoveryCount(cdp.hosts)} hostnames and ` +
    `${formatDiscoveryCount(cdp.payees)} payees; Circle reports ${formatDiscoveryCount(circle.hosts)} hostnames and ` +
    `${formatDiscoveryCount(circle.payees)} payees. The census host list holds ` +
    `${formatHostCensusCount(record.summary.hosts)} hostnames, of which ` +
    `${formatHostCensusCount(record.summary.hosts_with_payee_set)} carry a payee set — ` +
    `${formatHostCensusCount(record.summary.distinct_payees)} distinct payees, ` +
    `${formatHostCensusCount(record.summary.shared_payees)} shared across hostnames. Hosts are not sellers and a ` +
    `payee is not proof of one operator.`
  );
}

/** The summary sentence: every count names hostnames or payees, and unknown is separated from zero. */
export function hostCensusSummarySentence(record: HostCensusRecord = HOST_CENSUS): string {
  const s = record.summary;
  return (
    `${formatHostCensusCount(s.hosts_with_payee_set)} of the ${formatHostCensusCount(s.hosts)} census hostnames ` +
    `carry a payee set from CDP and Circle: ${formatHostCensusCount(s.distinct_payees)} distinct payees, ` +
    `${formatHostCensusCount(s.hosts_with_multiple_payees)} hostnames list more than one payee, and ` +
    `${formatHostCensusCount(s.shared_payees)} payees sit on more than one hostname. ` +
    `The remaining ${formatHostCensusCount(s.hosts_without_payee_set)} hostnames have no payee address in either ` +
    `index — unknown, not zero payees.`
  );
}

/** Why the observatory's boolean is not a payee set. */
export function payoutAddressSharedBoundarySentence(record: HostCensusRecord = HOST_CENSUS): string {
  const boundary = record.boundaries.payoutAddressShared.trim();
  const sentence = boundary.charAt(0).toUpperCase() + boundary.slice(1);
  return (
    `${sentence.replace(/[.;]+$/, "")}. A host's payee_set comes only from the lower-cased payTo addresses CDP and ` +
    `Circle publish in accepts[].`
  );
}

/** The shared-payee caveat, beside the shared-payee table. */
export function sharedPayeeCaveatSentence(record: HostCensusRecord = HOST_CENSUS): string {
  return (
    `A payee shared across hostnames is a shared settlement address. ${record.boundaries.shared_payee}. ` +
    `A hostname is not a seller, and two hostnames sharing a payee are not proof of the same company.`
  );
}

/** The census host rows with more than one payee, largest distinct-payee count first. */
export function hostsWithMultiplePayees(record: HostCensusRecord = HOST_CENSUS, limit = 12): HostCensusRow[] {
  return [...record.rows]
    .filter((row) => (row.payee_count ?? 0) > 1)
    .sort((a, b) => (b.payee_count ?? 0) - (a.payee_count ?? 0) || a.host.localeCompare(b.host))
    .slice(0, limit);
}

/** The payees on the most hostnames, so a shared payee is visible rather than implied. */
export function topSharedPayees(record: HostCensusRecord = HOST_CENSUS, limit = 10): SharedPayeeRow[] {
  return [...record.shared_payees]
    .sort((a, b) => b.host_count - a.host_count || a.payee.localeCompare(b.payee))
    .slice(0, limit);
}

/** The first few addresses of a host's payee set, plus how many the row does not print. */
export function payeeSetPreview(row: HostCensusRow, limit = 2): { shown: string[]; more: number } {
  const set = row.payee_set ?? [];
  const cap = Math.max(0, Math.floor(limit));
  const shown = set.slice(0, cap);
  return { shown, more: Math.max(0, set.length - shown.length) };
}

/** Shorten an address for a table cell while keeping both ends visible. */
export function shortPayee(address: string): string {
  return address.length <= 16 ? address : `${address.slice(0, 8)}…${address.slice(-6)}`;
}
