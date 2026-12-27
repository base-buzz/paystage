/**
 * The JSON representation of `/lists` (#1173).
 *
 * `/lists` already carried the data in `lists.generated.ts` (generated from the shipped deny-list sources) and
 * rendered it as a page. A developer building a payment guard wants the rows as JSON, not HTML, so this module exposes
 * the same data — same counts, same dates, same per-entry citations — under `/lists` when the caller sends
 * `Accept: application/json`.
 *
 * The address arrays for OFAC and non-receivable sinks come from the same evaluator constants the page's counts are
 * derived from, so the JSON cannot include an address the evaluator does not enforce. Absence from every list means
 * unknown, not cleared; the payload says so.
 */
import {
  NON_RECEIVABLE,
  SANCTIONED_ADDRESSES,
  SANCTIONED_ADDRESS_INDEX,
  SANCTIONED_ADDRESS_INDEX_META,
} from "@paystage/preflight";
import type {
  SanctionedAddressEntry,
  SanctionedAddressIndexMeta,
  SanctionedAddressListMeta,
} from "@paystage/preflight";

import { LISTS } from "./lists.generated";

export const LISTS_API_SCHEMA = "paystage-deny-lists/v1";

export interface DenyListAddressEntry {
  address: string;
  source: string | null;
  readDate: string | null;
  retrievedAt?: string | null;
  note?: string | null;
  state?: string | null;
  since?: string | null;
  blockNumber?: number | null;
}

export interface DenyListApiEntry {
  id: string;
  name: string;
  publisher: string | null;
  source: string | null;
  count: number;
  retrievedAt: string | null;
  lastChangedAt: string | null;
  freshness: unknown;
  entries: DenyListAddressEntry[];
  [key: string]: unknown;
}

export interface SanctionedAddressesPayload {
  schema: string;
  readDate: string;
  note: string;
  licenceNote: string;
  correction: SanctionedAddressIndexMeta["correction"];
  lists: Array<SanctionedAddressListMeta & { id: string }>;
  un: SanctionedAddressIndexMeta["un"];
  entries: Array<SanctionedAddressEntry & { label: string }>;
}

export interface ListsPayload {
  schema: typeof LISTS_API_SCHEMA;
  generatedAt: string;
  page: string;
  media: { html: string; json: string };
  counts: typeof LISTS.coverage;
  lists: DenyListApiEntry[];
  addresses: string[];
  /**
   * The labelled multi-list address screen (#2107): OFAC SDN, EU FSF and UK Sanctions List rows, each with
   * its list and licence. Separate from `addresses`, which is still the enforced, deduplicated EVM set.
   */
  sanctionedAddresses: SanctionedAddressesPayload;
  verifiedPayees: typeof LISTS.verifiedPayees;
  caveat: string;
}

const lower = (value: string) => value.toLowerCase();

/** The same manifest the `/lists` page reads, with the address rows attached. */
export function listsPayload(): ListsPayload {
  const ofac = LISTS.ofac;
  const drainers = LISTS.drainers;
  const sinks = LISTS.nonReceivable;
  const circle = LISTS.circleBlacklist;

  const ofacEntries: DenyListAddressEntry[] = [...SANCTIONED_ADDRESSES]
    .map(lower)
    .sort()
    .map((address) => ({
      address,
      source: ofac.source,
      readDate: ofac.retrieved ? ofac.retrieved.slice(0, 10) : null,
      note: "OFAC SDN Digital Currency Address - ETH entry",
      retrievedAt: ofac.retrieved,
    }));

  // The generated manifest is `as const`; widen `source` so the historical "unattributed" branch still type-checks.
  const drainerRows: readonly { address: string; source: string; readDate: string | null; note?: string }[] =
    drainers.entries;
  const drainerEntries: DenyListAddressEntry[] = drainerRows.map((entry) => ({
    address: entry.address,
    source: entry.source === "unattributed" ? null : entry.source,
    readDate: entry.readDate,
    note: entry.note,
  }));

  const sinkEntries: DenyListAddressEntry[] = NON_RECEIVABLE.map((address) => ({
    address: lower(address),
    source: null,
    readDate: null,
    note: "protocol sink; funds sent here cannot be recovered",
  }));

  const circleEntries: DenyListAddressEntry[] = circle.states.map((entry) => ({
    address: entry.address,
    source: circle.source,
    readDate: entry.since ? entry.since.slice(0, 10) : null,
    state: entry.state,
    since: entry.since,
    blockNumber: entry.blockNumber,
    note: `Circle ${entry.state === "blacklisted" ? "Blacklisted" : "UnBlacklisted"}(address) on Base`,
  }));

  const lists: DenyListApiEntry[] = [
    {
      id: "ofac",
      name: ofac.name,
      publisher: ofac.publisher,
      source: ofac.source,
      count: ofacEntries.length,
      retrievedAt: ofac.retrieved,
      lastChangedAt: ofac.lastChangeAt,
      maxAgeDays: ofac.maxAgeDays,
      freshness: ofac.freshness,
      entries: ofacEntries,
    },
    {
      id: "drainers",
      name: drainers.name,
      publisher: "curated (per-entry citations)",
      source: null,
      count: drainerEntries.length,
      retrievedAt: drainers.freshness.reviewedAt,
      lastChangedAt: null,
      freshness: drainers.freshness,
      entries: drainerEntries,
    },
    {
      id: "nonReceivable",
      name: sinks.name,
      publisher: "protocol constants",
      source: null,
      count: sinkEntries.length,
      retrievedAt: null,
      lastChangedAt: null,
      freshness: sinks.freshness,
      entries: sinkEntries,
    },
    {
      id: "circleBlacklist",
      name: circle.name,
      publisher: circle.publisher,
      source: circle.source,
      contract: circle.contract,
      chainId: circle.chainId,
      count: circle.addresses,
      states: circle.states.length,
      retrievedAt: circle.collectedAt,
      lastChangedAt: circle.lastEventAt,
      coverageNote: circle.coverageNote,
      fromBlock: circle.fromBlock,
      toBlock: circle.toBlock,
      freshness: circle.freshness,
      entries: circleEntries,
    },
  ];

  /** One deduplicated list of every enforced address; its length must equal the coverage numerator the page prints. */
  const enforcedEntries = lists.flatMap((list) =>
    list.id === "circleBlacklist" ? list.entries.filter((entry) => entry.state !== "unblacklisted") : list.entries,
  );
  const addresses = [...new Set(enforcedEntries.map((entry) => lower(entry.address)))].sort();

  const sanctionedAddresses: SanctionedAddressesPayload = {
    schema: "paystage-sanctioned-addresses/v1",
    readDate: SANCTIONED_ADDRESS_INDEX_META.readDate,
    note:
      "The labelled multi-list address screen. OFAC SDN is public domain (US gov); the EU and UK reuse terms are " +
      "unverified. These rows are not merged into the enforced OFAC-only EVM set in `addresses`.",
    licenceNote: SANCTIONED_ADDRESS_INDEX_META.licenceNote,
    correction: SANCTIONED_ADDRESS_INDEX_META.correction,
    lists: (["ofac-sdn", "eu-fsf-consolidated", "uk-sanctions-list"] as const).map((id) => ({
      id,
      ...SANCTIONED_ADDRESS_INDEX_META.lists[id],
    })),
    un: SANCTIONED_ADDRESS_INDEX_META.un,
    entries: SANCTIONED_ADDRESS_INDEX.map((entry) => ({
      ...entry,
      label: SANCTIONED_ADDRESS_INDEX_META.lists[entry.list].screenLabel,
    })),
  };

  return {
    schema: LISTS_API_SCHEMA,
    generatedAt: LISTS.generatedAt,
    page: "https://paystage.xyz/lists",
    media: {
      html: "https://paystage.xyz/lists",
      json: "https://paystage.xyz/lists with Accept: application/json",
    },
    counts: LISTS.coverage,
    lists,
    addresses,
    sanctionedAddresses,
    verifiedPayees: LISTS.verifiedPayees,
    caveat:
      "These lists are exact-address checks, not screening or identity resolution. Absence from a list means unknown, not cleared. " +
      "Counts and dates are generated from the shipped evaluator sources; see https://paystage.xyz/lists for the method and limits.",
  };
}
