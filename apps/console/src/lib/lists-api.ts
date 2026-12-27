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

export interface SanctionedAddressRemovedRow {
  list: SanctionedAddressEntry["list"];
  address: string;
  entity: string | null;
  listedFrom: string;
  /** Last snapshot date the address was verified present. */
  listedUntil: string;
  /** Read date of the rebuild that first saw the address absent. */
  removedAsOf: string | null;
  notice: SanctionedAddressEntry["notice"] | null;
  removedWithoutNotice: boolean;
  /** #2130: how the address left the SDN (entity delisted / entity still listed / no notice found). */
  removalKind: SanctionedAddressEntry["removalKind"];
  /** #2130: the entity named by the notice or removed row. */
  entityName: string | null;
  entityRole: SanctionedAddressEntry["entityRole"];
  /** #2130: whether that entity is in today's name index (listed/delisted/not_found). */
  currentStatus: SanctionedAddressEntry["currentStatus"];
  /** #2130: the current name record id when listed (e.g. ofac-sdn:44718). */
  currentRecordId: string | null;
  /** #2130: action/publication date, or first-seen-absent when no notice exists. */
  removalDate: SanctionedAddressEntry["removalDate"];
  /** #2130: OFAC SDN sourceDate of the name index the current status came from. */
  currentStatusAsOf: string | null;
}

export interface SanctionedAddressCorrectedRow {
  list: SanctionedAddressEntry["list"];
  /** The old typo string — the address a caller may still hold. */
  address: string;
  entity: string | null;
  /** The current address the old string corrected to. */
  correctedTo: string;
  /** Read date of the rebuild that recorded the correction. */
  correctedOn: string | null;
  listedFrom: string;
  /** Last snapshot date the old string was seen present (it is not a current listing). */
  listedUntil: string;
  /** #2132: the OFAC SDN ent_num(s) of the correction, when the row carries them. */
  entNums?: readonly string[];
}

export interface SanctionedAddressesPayload {
  schema: string;
  readDate: string;
  /** The snapshot date every answer carries (#2122). Same value as readDate. */
  asOf: string;
  note: string;
  licenceNote: string;
  correction: SanctionedAddressIndexMeta["correction"];
  lists: Array<SanctionedAddressListMeta & { id: string }>;
  un: SanctionedAddressIndexMeta["un"];
  /** #2130: removal-kind counts and the name-index date the current status was looked up in. */
  removalKinds: SanctionedAddressIndexMeta["removalKinds"];
  /** #2132: number of corrected aliases. Reported separately from `removed` and never summed with it. */
  correctedCount: number;
  /** #2136: present OFAC address gains whose listedFrom is a confirmed Federal Register notice action date. */
  listedFromFromNotice: number;
  /** #2136: present OFAC address gains with no confirming notice; listedFrom is the snapshot first-seen estimate. */
  listedFromEstimated: number;
  /** Present rows only: the 526 current listings. Removed rows are in `removed`; corrected aliases in `corrected`. */
  entries: Array<SanctionedAddressEntry & { label: string }>;
  /** Rows kept after they left a list (#2122): listed until <listedUntil>, not listed as of <asOf>. */
  removed: SanctionedAddressRemovedRow[];
  /** #2132: old typo strings corrected to a current address on the same ent_num (correctedTo/correctedOn). */
  corrected: SanctionedAddressCorrectedRow[];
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

  const presentIndexEntries = SANCTIONED_ADDRESS_INDEX.filter((entry) => entry.listedUntil === null);
  const removedIndexEntries = SANCTIONED_ADDRESS_INDEX.filter(
    (entry): entry is SanctionedAddressEntry & { listedUntil: string } =>
      entry.listedUntil !== null && !entry.correctedTo,
  );
  const correctedIndexEntries = SANCTIONED_ADDRESS_INDEX.filter(
    (entry): entry is SanctionedAddressEntry & { listedUntil: string; correctedTo: string } =>
      Boolean(entry.correctedTo),
  );
  const sanctionedAddresses: SanctionedAddressesPayload = {
    schema: "paystage-sanctioned-addresses/v1",
    readDate: SANCTIONED_ADDRESS_INDEX_META.readDate,
    asOf: SANCTIONED_ADDRESS_INDEX_META.asOf,
    note:
      "The labelled multi-list address screen. OFAC SDN is public domain (US gov); the EU and UK reuse terms are " +
      "unverified. These rows are not merged into the enforced OFAC-only EVM set in `addresses`. " +
      "`entries` are the current listings; `removed` are addresses that were listed until `listedUntil` and are not " +
      "listed as of `asOf` (first seen absent; the SDN carries no removal date). Each removed row carries a " +
      "`removalKind` (entity_delisted, address_removed_entity_still_listed or removed_no_notice_found), the entity " +
      "name/role, its current status looked up in today's sanctions name index and the removal date when known; a " +
      "removed address is never a current listing. `corrected` are old typo strings corrected to a current address " +
      "on the same OFAC SDN ent_num: each carries `correctedTo`/`correctedOn`, is excluded from `removed`, and is " +
      "answered `corrected to <new> on <date>` — never `sanctioned` and never `removed`. `correctedCount` is that " +
      "count, reported separately from `removed` and never summed with it. Each entry's `listedFrom` is the snapshot " +
      "first-seen, except for an address gained on an already-listed OFAC SDN entity: when the address is confirmed " +
      "in a Federal Register notice's text, `listedFrom` is the notice action date and `listedFromNotice` names the " +
      "notice (`listedFromSource` is `fr-notice`); where no notice confirms it, `listedFromEstimated` is true. " +
      "`listedFromFromNotice` and `listedFromEstimated` are the counts. The FR search index misses some addresses " +
      "that are in the notice text (the SDN's truncated Tron address), so the join reads the body.",
    licenceNote: SANCTIONED_ADDRESS_INDEX_META.licenceNote,
    correction: SANCTIONED_ADDRESS_INDEX_META.correction,
    lists: (["ofac-sdn", "eu-fsf-consolidated", "uk-sanctions-list"] as const).map((id) => ({
      id,
      ...SANCTIONED_ADDRESS_INDEX_META.lists[id],
    })),
    un: SANCTIONED_ADDRESS_INDEX_META.un,
    removalKinds: SANCTIONED_ADDRESS_INDEX_META.removalKinds,
    correctedCount: SANCTIONED_ADDRESS_INDEX_META.corrected ?? 0,
    listedFromFromNotice: SANCTIONED_ADDRESS_INDEX_META.listedFromFromNotice ?? 0,
    listedFromEstimated: SANCTIONED_ADDRESS_INDEX_META.listedFromEstimated ?? 0,
    entries: presentIndexEntries.map((entry) => ({
      ...entry,
      label: SANCTIONED_ADDRESS_INDEX_META.lists[entry.list].screenLabel,
    })),
    corrected: correctedIndexEntries.map((entry) => ({
      list: entry.list,
      address: entry.address,
      entity: entry.entity,
      correctedTo: entry.correctedTo,
      correctedOn: entry.correctedOn ?? null,
      listedFrom: entry.listedFrom,
      listedUntil: entry.listedUntil,
      ...(entry.entNums?.length ? { entNums: entry.entNums } : {}),
    })),
    removed: removedIndexEntries.map((entry) => ({
      list: entry.list,
      address: entry.address,
      entity: entry.entity,
      listedFrom: entry.listedFrom,
      listedUntil: entry.listedUntil,
      removedAsOf: entry.removedAsOf ?? null,
      notice: entry.notice ?? null,
      removedWithoutNotice: entry.removedWithoutNotice === true,
      removalKind: entry.removalKind ?? null,
      entityName: entry.entityName ?? entry.entity ?? null,
      entityRole: entry.entityRole ?? null,
      currentStatus: entry.currentStatus ?? null,
      currentRecordId: entry.currentRecordId ?? null,
      removalDate: entry.removalDate ?? null,
      currentStatusAsOf: entry.currentStatusAsOf ?? SANCTIONED_ADDRESS_INDEX_META.removalKinds?.currentStatusAsOf ?? null,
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
