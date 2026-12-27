/**
 * Classify how a sanctioned address left the OFAC SDN (#2130).
 *
 * The screen must say which removal happened, not just that an address is gone:
 *
 *   - `entity_delisted`                    — the notice part (a) says OFAC removed the entity
 *                                            from the SDN List, and the entity is not in today's
 *                                            name records (Tornado Cash, FR 2025-05096, action
 *                                            2025-03-21);
 *   - `address_removed_entity_still_listed` — the notice updates an individual's entry (or the
 *                                            entity is otherwise still on the SDN today), so the
 *                                            person remains listed and blocked (SEMENOV, Roman,
 *                                            `ofac-sdn:44718`);
 *   - `removed_no_notice_found`            — no matching removal notice exists (FAYZIMATOV,
 *                                            Farrukh Furkatovitch); the only date is first-seen-
 *                                            absent (`removedAsOf`), never an invented FR date.
 *
 * Pure: no file reads and no network at import or call time. Callers pass the notice (with its
 * text when available), today's name records and the removed row. Current status is looked up in
 * the caller's `docs/state/sanctions/index.json` snapshot; the snapshot date travels beside it.
 *
 * A removed address is never reported as sanctioned. The removal kind is an answer about the
 * removal record, not a risk score.
 */
import {
  addressKey,
  findAddressInNotice,
  parseNoticeEntity,
  parseNoticeEntityRole,
  parseNoticeScope,
} from "./fr-ofac-notice.mjs";

export const REMOVAL_KINDS = Object.freeze([
  "entity_delisted",
  "address_removed_entity_still_listed",
  "removed_no_notice_found",
]);

export const REMOVAL_KIND_LABELS = Object.freeze({
  entity_delisted: "entity delisted",
  address_removed_entity_still_listed: "address removed, entity still listed",
  removed_no_notice_found: "removed, no notice found",
});

/** Case, punctuation, diacritics and whitespace are not identity; match names, never substrings. */
export function normaliseEntityName(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Today's name record for an entity, restricted to the OFAC SDN list (the list whose removed
 * addresses this classifies). Exact normalised name or alias match; a partial token overlap is
 * not a match (e.g. the alias "TORNADO" is not TORNADO CASH).
 */
export function findCurrentNameRecord(entityName, currentNameRecords, list = "ofac-sdn") {
  const target = normaliseEntityName(entityName);
  if (!target) return null;
  const records = Array.isArray(currentNameRecords) ? currentNameRecords : [];
  let aliasMatch = null;
  for (const record of records) {
    if (!record || record.list !== list) continue;
    if (normaliseEntityName(record.name) === target) return record;
    if (!aliasMatch && Array.isArray(record.aliases)) {
      for (const alias of record.aliases) {
        if (normaliseEntityName(alias) === target) {
          aliasMatch = record;
          break;
        }
      }
    }
  }
  return aliasMatch;
}

/** OFAC prints individuals as "SURNAME, Given" and entities without the comma. Used only when no record/notice says. */
export function inferEntityRole(entityName) {
  const value = String(entityName ?? "");
  if (!value) return null;
  return value.includes(",") ? "individual" : "entity";
}

function scopeFromNote(note) {
  const text = String(note ?? "");
  if (!text) return null;
  if (/removed\s+(?:from the SDN List\s+)?the entity|removed from the SDN List/i.test(text)) {
    return "entity_removed";
  }
  if (/(?:updating|amended|amends?|updates?)\s+(?:one\s+|the\s+|a\s+)?(?:following\s+)?individual(?:'s|’s)?\s+entry/i.test(text)) {
    return "entry_updated";
  }
  if (/individual(?:'s|’s)?\s+entry\s+on\s+the\s+SDN List/i.test(text)) return "entry_updated";
  return null;
}

/**
 * Resolve the notice facts: text, when present, wins over pre-parsed metadata; the notice's own
 * note is a fallback scope for records that carry only the joined notice. An address not found
 * in the notice text means the notice is not a match for this address.
 */
function readNotice(notice, address, removedRow) {
  if (!notice) {
    return {
      present: false,
      entityName: removedRow?.entity ?? null,
      entityRole: null,
      scope: null,
      actionDate: null,
      publicationDate: null,
      documentNumber: null,
    };
  }
  const text =
    typeof notice.text === "string"
      ? notice.text
      : typeof notice.noticeText === "string"
        ? notice.noticeText
        : null;
  let token = null;
  let textEntity = null;
  let textRole = null;
  let textScope = null;
  if (text !== null) {
    const found = findAddressInNotice(text, address);
    if (!found) {
      return {
        present: false,
        entityName: removedRow?.entity ?? notice.entity ?? null,
        entityRole: null,
        scope: null,
        actionDate: null,
        publicationDate: null,
        documentNumber: null,
        textMismatch: true,
      };
    }
    token = found.token;
    textEntity = parseNoticeEntity(text, token, notice.entity ?? removedRow?.entity ?? null);
    textRole = parseNoticeEntityRole(text, token);
    textScope = parseNoticeScope(text, token);
  }
  return {
    present: true,
    entityName: textEntity ?? notice.entity ?? removedRow?.entity ?? null,
    entityRole: textRole ?? notice.entityRole ?? notice.role ?? null,
    scope: textScope ?? notice.removalScope ?? notice.scope ?? scopeFromNote(notice.note),
    actionDate: notice.actionDate ?? null,
    publicationDate: notice.publicationDate ?? null,
    documentNumber: notice.documentNumber ?? null,
    textMismatch: false,
  };
}

/**
 * Classify one removed address.
 *
 * @param {object} input
 * @param {string} input.address
 * @param {null|{documentNumber?:string|null, actionDate?:string|null, publicationDate?:string|null,
 *   entity?:string|null, entityRole?:string|null, removalScope?:string|null, scope?:string|null,
 *   note?:string|null, text?:string|null, noticeText?:string|null}} input.notice
 * @param {Array<{id:string,name:string,aliases?:string[],list:string,kind?:string}>} [input.currentNameRecords]
 * @param {{entity?:string|null, removedAsOf?:string|null, listedUntil?:string|null, list?:string}} [input.removedRow]
 * @param {string|null} [input.currentStatusAsOf]  Date of the name index the status was looked up in.
 * @returns {{
 *   removalKind: "entity_delisted"|"address_removed_entity_still_listed"|"removed_no_notice_found",
 *   entity: { name: string|null, role: "entity"|"individual"|null,
 *             currentStatus: "listed"|"delisted"|"not_found", recordId: string|null },
 *   date: { kind: "action"|"publication"|"first_seen_absent", value: string|null, label: string },
 *   firstSeenAbsent: boolean,
 *   currentStatusAsOf: string|null
 * }}
 */
export function classifyRemoval({
  address,
  notice = null,
  currentNameRecords = [],
  removedRow = {},
  currentStatusAsOf = null,
}) {
  const facts = readNotice(notice, address, removedRow);
  // Current status is a fact about today's name index, not about whether a notice was found: SOUTHFRONT's
  // BCH address was removed with no notice while SOUTHFRONT is still listed (#2132).
  const record = facts.entityName
    ? findCurrentNameRecord(facts.entityName, currentNameRecords, removedRow?.list ?? "ofac-sdn")
    : null;

  // The entity role: what today's record says first, then the notice block, then the name shape
  // (a "SURNAME, Given" name is an individual; a company/entity name has no comma).
  const recordKind = record?.kind === "entity" || record?.kind === "individual" ? record.kind : null;
  const role = facts.entityRole ?? recordKind ?? inferEntityRole(facts.entityName);

  let currentStatus;
  if (record) currentStatus = "listed";
  else if (facts.present && (facts.scope === "entity_removed" || (facts.scope === null && role === "entity"))) {
    currentStatus = "delisted";
  } else currentStatus = "not_found";

  let removalKind;
  if (!facts.present) {
    removalKind = "removed_no_notice_found";
  } else if (record) {
    // A notice may update an entry without removing the person; either way the entity is still
    // listed today, so the address was removed while its owner remains blocked.
    removalKind = "address_removed_entity_still_listed";
  } else if (facts.scope === "entity_removed" || (facts.scope === null && role === "entity")) {
    removalKind = "entity_delisted";
  } else {
    // A notice that only updates an individual's entry, with no individual in today's records, is
    // not a matching removal notice. The third kind covers "no match" as well as "no notice".
    removalKind = "removed_no_notice_found";
  }

  let date;
  if (removalKind === "removed_no_notice_found") {
    const value = removedRow?.removedAsOf ?? removedRow?.firstSeenAbsentDate ?? null;
    date = {
      kind: "first_seen_absent",
      value,
      label: value ? `first seen absent ${value}` : "first seen absent (no date recorded)",
    };
  } else if (facts.actionDate) {
    date = {
      kind: "action",
      value: facts.actionDate,
      label: `OFAC action date${facts.documentNumber ? ` (FR ${facts.documentNumber})` : ""}`,
    };
  } else if (facts.publicationDate) {
    date = {
      kind: "publication",
      value: facts.publicationDate,
      label: `FR publication date${facts.documentNumber ? ` (FR ${facts.documentNumber})` : ""}`,
    };
  } else {
    date = { kind: "action", value: null, label: "OFAC action date (not stated)" };
  }

  return {
    removalKind,
    entity: {
      name: facts.entityName,
      role,
      currentStatus,
      recordId: record?.id ?? null,
    },
    date,
    firstSeenAbsent: removalKind === "removed_no_notice_found",
    currentStatusAsOf: currentStatusAsOf ?? null,
    documentNumber: facts.documentNumber,
    noticeScope: facts.scope,
  };
}

/** The one-line phrase the screen appends after "not listed as of <asOf>". Never says "sanctioned". */
export function removalKindPhrase(result) {
  const entity = result?.entity ?? {};
  const date = result?.date ?? {};
  const name = entity.name ?? "entity";
  const documentNumber = result?.documentNumber ?? null;
  switch (result?.removalKind) {
    case "entity_delisted":
      return `entity delisted (${name})${documentNumber ? `, FR ${documentNumber}` : ""}${date.value ? `, action ${date.value}` : ""}`;
    case "address_removed_entity_still_listed":
      return `address removed, ${name} still listed${entity.recordId ? ` (${entity.recordId})` : ""}${documentNumber ? `, FR ${documentNumber}` : ""}${date.value ? `, action ${date.value}` : ""}`;
    case "removed_no_notice_found":
      return `no OFAC notice found (${name}), first seen absent${date.value ? ` ${date.value}` : ""}, not found on the SDN`;
    default:
      return "removal kind not recorded";
  }
}

/** Per-kind counts for the generated index meta. */
export function removalKindCounts(entries) {
  const counts = {
    entity_delisted: 0,
    address_removed_entity_still_listed: 0,
    removed_no_notice_found: 0,
  };
  for (const entry of entries ?? []) {
    if (entry?.listedUntil === null || entry?.listedUntil === undefined) continue;
    // #2132: a corrected old typo string is not a removal and carries no removal kind.
    if (entry.correctedTo) continue;
    if (entry.removalKind in counts) counts[entry.removalKind] += 1;
  }
  return counts;
}

/**
 * Enrich removed index rows with the #2130 classification. Present rows are untouched.
 *
 * `noticeMetaByAddress` lets the caller supply the join output's per-address notice facts
 * (`entity`, `entityRole`, `removalScope`, `documentNumber`, ...), because the index itself only
 * stores the joined notice summary.
 */
export function applyRemovalKindsToIndex({
  entries,
  meta,
  currentNameRecords = [],
  currentStatusAsOf = null,
  currentStatusSource = "docs/state/sanctions/index.json",
  noticeMetaByAddress = null,
}) {
  const enrichedEntries = (entries ?? []).map((entry) => {
    if (!entry || entry.listedUntil === null || entry.listedUntil === undefined) return entry;
    // #2132: corrected aliases are not removals; leave them without removalKind/notice fields.
    if (entry.correctedTo) return entry;
    const extra = noticeMetaByAddress
      ? noticeMetaByAddress[addressKey(entry.address)] ?? noticeMetaByAddress[entry.address] ?? null
      : null;
    let noticeArg = null;
    if (entry.notice) {
      noticeArg = { ...entry.notice };
      if (extra) {
        if (!noticeArg.entity && extra.entity) noticeArg.entity = extra.entity;
        if (!noticeArg.entityRole && extra.entityRole) noticeArg.entityRole = extra.entityRole;
        if (!noticeArg.removalScope && extra.removalScope) noticeArg.removalScope = extra.removalScope;
        if (!noticeArg.documentNumber && extra.documentNumber) noticeArg.documentNumber = extra.documentNumber;
        if (!noticeArg.actionDate && extra.actionDate) noticeArg.actionDate = extra.actionDate;
        if (!noticeArg.publicationDate && extra.publicationDate) noticeArg.publicationDate = extra.publicationDate;
      }
    } else if (extra && extra.documentNumber) {
      noticeArg = { ...extra };
    }
    const classification = classifyRemoval({
      address: entry.address,
      notice: noticeArg,
      currentNameRecords,
      removedRow: entry,
      currentStatusAsOf,
    });
    return {
      ...entry,
      removalKind: classification.removalKind,
      entityName: classification.entity.name,
      entityRole: classification.entity.role,
      currentStatus: classification.entity.currentStatus,
      currentRecordId: classification.entity.recordId,
      removalDate: { kind: classification.date.kind, value: classification.date.value },
      currentStatusAsOf: classification.currentStatusAsOf,
    };
  });
  const counts = removalKindCounts(enrichedEntries);
  return {
    entries: enrichedEntries,
    meta: {
      ...meta,
      removalKinds: {
        currentStatusSource,
        currentStatusAsOf: currentStatusAsOf ?? null,
        counts,
      },
    },
  };
}
