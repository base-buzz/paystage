/**
 * Lookup over the labelled multi-list sanctioned-address index (#2107, #2122).
 *
 * The evaluator's OFAC EVM check stays in `evaluate.ts` and uses `SANCTIONED_ADDRESSES` only. This module is the
 * separate, list-labelled screen: it returns every entry for an address, names the list and licence, and never
 * treats an EU or UK row as an OFAC SDN match. The EU and UK reuse terms are unverified.
 *
 * #2122 adds the third screen state. A removed address is still in the index (marked with `listedUntil` and
 * `removedAsOf`), so the screen can answer "listed on the OFAC SDN until <date>; not listed as of <snapshot>"
 * instead of "sanctioned" or "no match". Every answer carries `asOf` (the index snapshot date); a cached answer
 * without it is the failure this prevents. "No match" is not a clearance.
 */
import {
  SANCTIONED_ADDRESS_INDEX,
  SANCTIONED_ADDRESS_INDEX_META,
  type SanctionedAddressCurrentStatus,
  type SanctionedAddressEntry,
  type SanctionedAddressEntityRole,
  type SanctionedAddressList,
  type SanctionedAddressRemovalKind,
} from "./sanctioned-address-index.js";

/**
 * Normalise one address for matching. EVM `0x…` values are lowercased; a 34-character Tron address printed with
 * whitespace inside is joined only when the compact form is a valid Tron address. Everything else compares exactly
 * (base58 and bech32 are case-sensitive).
 */
export function normaliseListedAddress(value: string): string {
  const raw = String(value ?? "").trim().replace(/[;,]+$/, "").trim();
  const compact = raw.replace(/\s+/g, "");
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(compact)) return compact;
  if (/^0x[0-9a-fA-F]{40}$/.test(compact)) return compact.toLowerCase();
  return raw;
}

const LIST_NAMES: Record<SanctionedAddressList, string> = {
  "ofac-sdn": "OFAC SDN",
  "eu-fsf-consolidated": "EU FSF consolidated list",
  "uk-sanctions-list": "UK Sanctions List",
};

function buildLookupMaps(entries: readonly SanctionedAddressEntry[]) {
  const byAddress = new Map<string, SanctionedAddressEntry[]>();
  const byPresentAddress = new Map<string, SanctionedAddressEntry[]>();
  for (const entry of entries) {
    const key = normaliseListedAddress(entry.address);
    const group = byAddress.get(key);
    if (group) group.push(entry);
    else byAddress.set(key, [entry]);
    // Present = on the latest read. A corrected alias or removed row is never present.
    if (entry.listedUntil === null && !entry.correctedTo) {
      const present = byPresentAddress.get(key);
      if (present) present.push(entry);
      else byPresentAddress.set(key, [entry]);
    }
  }
  return { byAddress, byPresentAddress };
}

const defaultLookupMaps = buildLookupMaps(SANCTIONED_ADDRESS_INDEX);

/**
 * The index a screen call reads. Defaults to the committed generated index; tests (and a fixture rebuild) can pass
 * an index they built, so the corrected state is exercised against the same code without editing the shipped rows.
 */
export interface SanctionedAddressLookupIndex {
  entries: readonly SanctionedAddressEntry[];
  asOf: string;
  /** OFAC SDN sourceDate of the name index used for removal current-status lookups, when an index carries them. */
  currentStatusAsOf?: string | null;
}

const DEFAULT_LOOKUP: SanctionedAddressLookupIndex = {
  entries: SANCTIONED_ADDRESS_INDEX,
  asOf: SANCTIONED_ADDRESS_INDEX_META.asOf,
  currentStatusAsOf: SANCTIONED_ADDRESS_INDEX_META.removalKinds?.currentStatusAsOf ?? null,
};

function lookupMaps(index: SanctionedAddressLookupIndex) {
  return index.entries === SANCTIONED_ADDRESS_INDEX ? defaultLookupMaps : buildLookupMaps(index.entries);
}

/** The snapshot date every answer carries. Removed rows never answer without it. */
export function sanctionedAddressAsOf(): string {
  return SANCTIONED_ADDRESS_INDEX_META.asOf;
}

/**
 * Every labelled entry whose address equals `address` after normalisation, **present rows only**. A match returns
 * the list, licence, source, read date, entity and printed chains, so the caller can cite which list fired. Empty
 * means no match on the indexed lists, not a clearance. Use `screenSanctionedAddress` for the removed and corrected
 * states.
 */
export function matchSanctionedAddress(
  address: string,
  index: SanctionedAddressLookupIndex = DEFAULT_LOOKUP,
): readonly SanctionedAddressEntry[] {
  return lookupMaps(index).byPresentAddress.get(normaliseListedAddress(address)) ?? [];
}

export type SanctionedAddressScreenState = "listed" | "listed_until" | "corrected" | "not_listed";

export interface SanctionedAddressRemovalDate {
  kind: "action" | "publication" | "first_seen_absent";
  value: string | null;
  label: string;
}

/**
 * The removal kind (#2130) and who the removed address belonged to. It is an answer about the
 * removal record, never a risk score: a removed address is not reported as sanctioned.
 */
export interface SanctionedAddressRemoval {
  kind: SanctionedAddressRemovalKind;
  entity: {
    name: string | null;
    role: SanctionedAddressEntityRole | null;
    currentStatus: SanctionedAddressCurrentStatus;
    recordId: string | null;
  };
  /** Same as entity.currentStatus, kept flat for callers that only read the removal object. */
  currentStatus: SanctionedAddressCurrentStatus;
  date: SanctionedAddressRemovalDate;
  /** FR document number when a notice exists; null for `removed_no_notice_found`. */
  documentNumber: string | null;
  /** OFAC SDN sourceDate of the name index the current status was looked up in. */
  currentStatusAsOf: string | null;
  firstSeenAbsent: boolean;
}

export interface SanctionedAddressScreen {
  /** The snapshot date of this answer; a cached answer must carry it. */
  asOf: string;
  state: SanctionedAddressScreenState;
  /** Every stored entry for the address (present, removed and corrected aliases). Empty for `not_listed`. */
  entries: readonly SanctionedAddressEntry[];
  /** Present for `listed_until` when the removal kind is recorded; null otherwise. */
  removal: SanctionedAddressRemoval | null;
  /** #2132: for `corrected`, the current address the old string corrected to; null in every other state. */
  correctedTo: string | null;
  /** #2132: for `corrected`, the read date of the rebuild that saw the correction; null otherwise. */
  correctedOn: string | null;
  message: string;
}

function removalDateLabel(
  kind: SanctionedAddressRemovalDate["kind"],
  value: string | null,
  documentNumber: string | null,
): string {
  if (kind === "first_seen_absent") {
    return value ? `first seen absent ${value}` : "first seen absent (no date recorded)";
  }
  const base = kind === "publication" ? "FR publication date" : "OFAC action date";
  const withDoc = documentNumber ? ` (FR ${documentNumber})` : "";
  return value ? `${base}${withDoc}` : `${base}${withDoc} (not stated)`;
}

/** Build the removal answer from the generated fields; entries without a kind yield null. */
export function sanctionedAddressRemovalForEntry(
  entry: SanctionedAddressEntry,
  fallbackCurrentStatusAsOf: string | null = SANCTIONED_ADDRESS_INDEX_META.removalKinds?.currentStatusAsOf ?? null,
): SanctionedAddressRemoval | null {
  if (!entry.removalKind) return null;
  const kind = entry.removalKind;
  const currentStatus: SanctionedAddressCurrentStatus =
    entry.currentStatus ??
    (kind === "entity_delisted"
      ? "delisted"
      : kind === "address_removed_entity_still_listed"
        ? "listed"
        : "not_found");
  const defaultDateKind: SanctionedAddressRemovalDate["kind"] =
    kind === "removed_no_notice_found" ? "first_seen_absent" : "action";
  const dateKind = entry.removalDate?.kind ?? defaultDateKind;
  const dateValue =
    entry.removalDate?.value ??
    (dateKind === "first_seen_absent"
      ? (entry.removedAsOf ?? null)
      : (entry.notice?.actionDate ?? entry.notice?.publicationDate ?? null));
  const documentNumber = entry.notice?.documentNumber ?? null;
  return {
    kind,
    entity: {
      name: entry.entityName ?? entry.entity ?? null,
      role: entry.entityRole ?? null,
      currentStatus,
      recordId: entry.currentRecordId ?? null,
    },
    currentStatus,
    date: {
      kind: dateKind,
      value: dateValue,
      label: removalDateLabel(dateKind, dateValue, documentNumber),
    },
    documentNumber,
    currentStatusAsOf: entry.currentStatusAsOf ?? fallbackCurrentStatusAsOf,
    firstSeenAbsent: kind === "removed_no_notice_found",
  };
}

/** The sentence appended after "not listed as of <asOf>". It never says "sanctioned". */
export function sanctionedAddressRemovalPhrase(removal: SanctionedAddressRemoval): string {
  const name = removal.entity.name ?? "entity";
  const doc = removal.documentNumber;
  const date = removal.date;
  const dateClause =
    date.value === null
      ? ""
      : date.kind === "publication"
        ? `, published ${date.value}`
        : date.kind === "action"
          ? `, action ${date.value}`
          : "";
  switch (removal.kind) {
    case "entity_delisted":
      return `entity delisted (${name})${doc ? `, FR ${doc}` : ""}${dateClause}`;
    case "address_removed_entity_still_listed":
      return `address removed, ${name} still listed${removal.entity.recordId ? ` (${removal.entity.recordId})` : ""}${doc ? `, FR ${doc}` : ""}${dateClause}`;
    case "removed_no_notice_found": {
      const status =
        removal.currentStatus === "not_found"
          ? "not found on the SDN"
          : removal.currentStatus === "listed"
            ? "entity still listed"
            : "entity delisted";
      return `no OFAC notice found (${name}), first seen absent${date.value ? ` ${date.value}` : ""}, ${status}`;
    }
  }
}

/**
 * The screen states (#2122, #2132):
 *  - present rows → `listed` with the list and licence;
 *  - only corrected alias rows → `corrected`, exactly "corrected to <new> on <date>" — never the word
 *    "sanctioned", never "no match"/"never listed". The old string is a typo of the current address;
 *  - only removed rows → `listed_until`, exactly "listed on the OFAC SDN until <listedUntil>; not listed as of
 *    <asOf>" — never the word "sanctioned", never "no match";
 *  - no rows → `not_listed` and an explicit "not a clearance".
 * Every answer carries `asOf`. An address that is present now is `listed` even if it was also removed earlier.
 */
export function screenSanctionedAddress(
  address: string,
  index: SanctionedAddressLookupIndex = DEFAULT_LOOKUP,
): SanctionedAddressScreen {
  const asOf = index.asOf;
  const { byAddress } = lookupMaps(index);
  const entries = byAddress.get(normaliseListedAddress(address)) ?? [];
  const present = entries.filter((entry) => entry.listedUntil === null && !entry.correctedTo);
  if (present.length > 0) {
    const listText = [...new Set(present.map((entry) => LIST_NAMES[entry.list]))].join(" and ");
    const licences = [...new Set(present.map((entry) => entry.licence))].join("; ");
    return {
      asOf,
      state: "listed",
      entries,
      removal: null,
      correctedTo: null,
      correctedOn: null,
      message: `listed on the ${listText} (read ${asOf}); licence: ${licences}`,
    };
  }
  const corrected = entries.filter((entry) => Boolean(entry.correctedTo));
  if (corrected.length > 0) {
    const row = corrected[0];
    const correctedTo = row.correctedTo ?? null;
    const correctedOn = row.correctedOn ?? null;
    return {
      asOf,
      state: "corrected",
      entries,
      removal: null,
      correctedTo,
      correctedOn,
      message: correctedTo
        ? `corrected to ${correctedTo} on ${correctedOn ?? "an unrecorded date"}`
        : "corrected to an unrecorded address",
    };
  }
  // Corrected aliases are not removals; a corrected row carries no removalKind.
  const removed = entries.filter((entry) => entry.listedUntil !== null && !entry.correctedTo);
  if (removed.length > 0) {
    const listText = [...new Set(removed.map((entry) => LIST_NAMES[entry.list]))].join(" and ");
    const listedUntil = removed
      .map((entry) => entry.listedUntil)
      .filter((value): value is string => typeof value === "string")
      .sort()
      .at(-1);
    const removedForRemoval = removed.find((entry) => entry.removalKind) ?? null;
    const removal = removedForRemoval
      ? sanctionedAddressRemovalForEntry(removedForRemoval, index.currentStatusAsOf ?? null)
      : null;
    const base = `listed on the ${listText} until ${listedUntil}; not listed as of ${asOf}`;
    return {
      asOf,
      state: "listed_until",
      entries,
      removal,
      correctedTo: null,
      correctedOn: null,
      message: removal ? `${base} — ${sanctionedAddressRemovalPhrase(removal)}` : base,
    };
  }
  return {
    asOf,
    state: "not_listed",
    entries: [],
    removal: null,
    correctedTo: null,
    correctedOn: null,
    message: `no match on the indexed lists as of ${asOf} — not a clearance`,
  };
}
