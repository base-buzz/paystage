/**
 * Set `listedFrom` from the Federal Register notice action date for addresses gained on an
 * already-listed OFAC SDN entity (#2136).
 *
 * The snapshot only dates an address to the read that first saw it. When an existing entity's
 * entry gains addresses, the Federal Register notice that announced the gain prints the notice's
 * action date ("This action was issued on <date>" — the FR document JSON has no action_date
 * field). GARANTEX's 7 gains are in FR 2025-15668 (action 2025-08-14) and SIM Hyon Sop's 8 in FR
 * 2026-05114 (action 2026-03-12).
 *
 * The join:
 *   1. searches documents.json by the address;
 *   2. if no confirming notice is found, searches by the entity name, fetches each candidate's
 *      document JSON and raw text, and;
 *   3. requires the address to be confirmed in the notice body (findAddressInNotice) — never
 *      inferred from the entity alone. The FR search index misses addresses that are in the
 *      notice text: the SDN prints GARANTEX's Tron address as the 26-char
 *      TFwjPScaJRCbSWVAywE1S1WgaU, the FR search for it returns 0, and 2025-15668 prints the full
 *      34-char TFwjPScaJRCbSWVAywE1S1WgaUgSnyYUbD. Reading the body is the only way to confirm it.
 *
 * `findNoticeForAddedAddress` returns the earliest OFAC Sanctions Action notice whose text carries
 * the address, with `matchedIn: "search"` when the address search found it and `matchedIn: "body"`
 * when the entity search + body read did. A notice without a parseable action date is returned
 * but cannot date `listedFrom`; the caller keeps the snapshot first-seen and flags it estimated.
 *
 * A "gain" is a present OFAC SDN address whose entity (ent_num when known) has another present
 * address with an earlier listedFrom. New-entity designations are not gains: all their addresses
 * first appear together, so the snapshot date is all we have and the notice join does not touch
 * them.
 */
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  FR_API_BASE,
  addressKey,
  fetchFrDocument,
  fetchFrRawText,
  findAddressInNotice,
  isOfacActionNotice,
  normaliseNoticeText,
  parseActionDate,
  parseNoticeCurrencyAddresses,
  parseNoticeEntity,
  parseNoticeEntityRole,
  parseNoticeEthAddresses,
  searchFrDocuments,
} from "./fr-ofac-notice.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const DEFAULT_LISTED_FROM_OUT = join(ROOT, "docs", "state", "sanctions", "listed-from-notices.json");

/** The source labels stored on an entry whose listedFrom is a notice date or a snapshot estimate. */
export const LISTED_FROM_SOURCE = Object.freeze({
  NOTICE: "fr-notice",
  SNAPSHOT: "snapshot",
});

/** The rule, stated once for the generated header, the JSON state and every reader. */
export const LISTED_FROM_RULE =
  "listedFrom is the first snapshot (list, address, prefix) was seen in, except for an address gained on an " +
  "already-listed OFAC SDN entity (a present address whose entity has another present address listed earlier): " +
  "when the address is confirmed in the text of a Federal Register OFAC sanctions notice, listedFrom is that " +
  "notice's action date (the DATES sentence 'This action was issued on <date>'; the FR document JSON has no " +
  "action_date field) and listedFromSource is 'fr-notice'. A notice is found by searching the address, or by " +
  "searching the entity and reading the notice body when the address search returns 0 — the entity alone never " +
  "sets a date, the address must be in the notice text. When no notice confirms the address, listedFrom stays the " +
  "snapshot first-seen and listedFromEstimated is true. The FR search index misses addresses that are in the " +
  "notice text (the SDN's truncated Tron TFwjPScaJRCbSWVAywE1S1WgaU returns 0; 2025-15668 prints the full " +
  "TFwjPScaJRCbSWVAywE1S1WgaUgSnyYUbD), so the join reads the body. The join targets address gains only; a " +
  "new-entity designation keeps its snapshot first-seen.";

function displayPath(path) {
  const rel = relative(ROOT, path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path;
}

function minDate(values) {
  const sorted = values.filter(Boolean).sort();
  return sorted[0] ?? null;
}

/**
 * The printed notice token when it is longer than the SDN string (the SDN's Tron address is a
 * prefix of the notice's full Tron address). For EVM addresses the existing token parser already
 * records the printed form; this handles the non-EVM case without weakening confirmation.
 */
function printedNonEvmToken(rawText, address, matchedToken) {
  if (/^0x/i.test(String(address ?? ""))) return null;
  const text = normaliseNoticeText(rawText);
  const needle = String(matchedToken ?? address ?? "").trim();
  if (!needle) return null;
  const index = text.indexOf(needle);
  if (index < 0) return null;
  let end = index + needle.length;
  while (end < text.length && /[A-Za-z0-9]/.test(text[end])) end += 1;
  const printed = text.slice(index, end);
  return printed && printed !== needle ? printed : null;
}

/**
 * Find the Federal Register notice that names an address gained on an already-listed entity.
 *
 * The address search is tried first and results are read oldest first (the notice that added the
 * address precedes later notices that mention it). If no candidate confirms the address, the
 * entity name is searched; every candidate's full text is then read and the address must be in
 * it. The entity name only selects candidates — it never assigns a date by itself.
 *
 * @param {string} address
 * @param {{ fetch: Function, entity?: string|null, entNum?: string|null }} options
 * @returns {Promise<null | {
 *   documentNumber: string, title: string|null, publicationDate: string|null, actionDate: string|null,
 *   entity: string|null, entityRole: "entity"|"individual"|null,
 *   noticeAddresses: string[], noticeCurrencyAddresses: Array<{prefix: string, address: string}>,
 *   documentUrl: string|null, citation: string|null,
 *   addressMatch: "exact"|"one-hex-nibble-omitted-in-notice",
 *   noticeAddressAsPrinted?: string, matchedIn: "search"|"body"
 * }>}
 */
export async function findNoticeForAddedAddress(address, options = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("findNoticeForAddedAddress needs a fetch function");
  const target = addressKey(address);
  const entityHint = options.entity ?? null;

  const lookup = async (term, matchedIn) => {
    const candidates = await searchFrDocuments(fetchImpl, term);
    // Oldest first: listed_from is the notice that added the address, not a later update/removal.
    candidates.sort((a, b) => String(a.publication_date ?? "").localeCompare(String(b.publication_date ?? "")));
    const seen = new Set();
    for (const candidate of candidates) {
      const documentNumber = candidate.document_number;
      if (!documentNumber || seen.has(documentNumber)) continue;
      seen.add(documentNumber);
      if (!isOfacActionNotice({ title: candidate.title })) continue;

      let document;
      let rawText;
      try {
        document = await fetchFrDocument(fetchImpl, documentNumber);
        if (!isOfacActionNotice({ title: document?.title ?? candidate.title })) continue;
        const raw = await fetchFrRawText(fetchImpl, document);
        if (!raw) continue;
        rawText = raw.text;
      } catch (error) {
        // An offline fixture that was not committed cannot verify a candidate; live failures are real errors.
        if (error?.code === "FIXTURE_MISSING") continue;
        throw error;
      }

      const found = findAddressInNotice(rawText, address);
      if (!found) continue;

      const noticeAddresses = parseNoticeEthAddresses(rawText);
      const entity = parseNoticeEntity(rawText, found.token, entityHint);
      const result = {
        documentNumber: document?.document_number ?? documentNumber,
        title: document?.title ?? candidate.title ?? null,
        publicationDate: document?.publication_date ?? candidate.publication_date ?? null,
        actionDate: parseActionDate(document, rawText),
        entity,
        entityRole: parseNoticeEntityRole(rawText, found.token),
        noticeAddresses,
        noticeCurrencyAddresses: parseNoticeCurrencyAddresses(rawText),
        documentUrl: document?.html_url ?? candidate.html_url ?? null,
        citation: document?.citation ?? null,
        addressMatch: found.match,
        matchedIn,
      };
      if (found.match !== "exact") result.noticeAddressAsPrinted = found.token;
      const printed = printedNonEvmToken(rawText, address, found.token);
      if (printed) result.noticeAddressAsPrinted = printed;
      return result;
    }
    return null;
  };

  const fromAddress = await lookup(address, "search");
  if (fromAddress) return fromAddress;
  if (entityHint && addressKey(entityHint) !== target) {
    const fromEntity = await lookup(entityHint, "body");
    if (fromEntity) return fromEntity;
  }
  return null;
}

/**
 * Present OFAC SDN addresses that are gains: the same ent_num (or entity name when the row has no
 * ent_num) already has a present address with an earlier listedFrom. Deterministic in the order of
 * the input entries.
 */
export function gainedOfacEntries(entries) {
  const present = (entries ?? []).filter(
    (entry) => entry && entry.list === "ofac-sdn" && entry.listedUntil == null && !entry.correctedTo && entry.listedFrom,
  );
  const earliestByEnt = new Map();
  const earliestByEntity = new Map();
  const remember = (map, key, date) => {
    if (!key || !date) return;
    const current = map.get(key);
    if (!current || date < current) map.set(key, date);
  };
  for (const entry of present) {
    const ents = Array.isArray(entry.entNums) ? entry.entNums : [];
    if (ents.length > 0) {
      for (const ent of ents) remember(earliestByEnt, `ent:${ent}`, entry.listedFrom);
    } else if (entry.entity) {
      remember(earliestByEntity, `entity:${entry.entity}`, entry.listedFrom);
    }
  }
  return present.filter((entry) => {
    const ents = Array.isArray(entry.entNums) ? entry.entNums : [];
    const dates = [];
    if (ents.length > 0) {
      for (const ent of ents) {
        const date = earliestByEnt.get(`ent:${ent}`);
        if (date) dates.push(date);
      }
    } else if (entry.entity) {
      const date = earliestByEntity.get(`entity:${entry.entity}`);
      if (date) dates.push(date);
    }
    if (dates.length === 0) return false;
    return entry.listedFrom > minDate(dates);
  });
}

/** Normalise the join records into a lookup keyed by the address (both the normalised and raw form). */
export function listedFromNoticeMap(records) {
  const map = Object.create(null);
  for (const record of records ?? []) {
    if (!record || typeof record.address !== "string") continue;
    map[addressKey(record.address)] = record;
    map[record.address] = record;
  }
  return map;
}

function lookupNotice(map, address) {
  if (!map) return undefined;
  if (map instanceof Map) return map.get(addressKey(address)) ?? map.get(address);
  return map[addressKey(address)] ?? map[address];
}

function withNoticeDate(entry, record, actionDate) {
  const previousFrom = entry.listedFrom;
  const prefixHistory = Array.isArray(entry.prefixHistory)
    ? entry.prefixHistory.map((row) =>
        row && row.listedFrom === previousFrom ? { ...row, listedFrom: actionDate } : row,
      )
    : entry.prefixHistory;
  const listedFrom = minDate((prefixHistory ?? []).map((row) => row?.listedFrom)) ?? actionDate;
  const { listedFromEstimated: _estimated, ...rest } = entry;
  return {
    ...rest,
    listedFrom,
    prefixHistory,
    listedFromSource: LISTED_FROM_SOURCE.NOTICE,
    listedFromNotice: {
      documentNumber: record.documentNumber,
      publicationDate: record.publicationDate ?? null,
      actionDate,
    },
  };
}

function withEstimated(entry) {
  const { listedFromNotice: _notice, ...rest } = entry;
  return {
    ...rest,
    listedFromSource: LISTED_FROM_SOURCE.SNAPSHOT,
    listedFromEstimated: true,
  };
}

/**
 * Apply the join records to the entries and set the two meta counts. A record for a gained address
 * with no useable notice (documentNumber null, or no action date) keeps the snapshot first-seen
 * and sets listedFromEstimated. A gained address with no record at all was not checked in this
 * run and is left as it was; an existing listedFromNotice/listedFromEstimated is carried forward.
 */
export function applyListedFromToIndex({ entries, meta, listedFromNotices = null }) {
  const gainedKeys = new Set(
    gainedOfacEntries(entries).map((entry) => `${entry.list}|${addressKey(entry.address)}`),
  );
  const nextEntries = (entries ?? []).map((entry) => {
    if (!entry || !gainedKeys.has(`${entry.list}|${addressKey(entry.address)}`)) return entry;
    const record = lookupNotice(listedFromNotices, entry.address);
    if (record) {
      const actionDate =
        typeof record.actionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.actionDate)
          ? record.actionDate
          : null;
      if (record.documentNumber && actionDate) return withNoticeDate(entry, record, actionDate);
      return withEstimated(entry);
    }
    return entry;
  });
  const present = nextEntries.filter(
    (entry) => entry && entry.listedUntil == null && !entry.correctedTo,
  );
  const listedFromFromNotice = present.filter(
    (entry) => entry.listedFromSource === LISTED_FROM_SOURCE.NOTICE || entry.listedFromNotice,
  ).length;
  const listedFromEstimated = present.filter((entry) => entry.listedFromEstimated === true).length;
  return {
    entries: nextEntries,
    meta: {
      ...(meta ?? {}),
      listedFromFromNotice,
      listedFromEstimated,
      listedFromRule: LISTED_FROM_RULE,
    },
  };
}

/**
 * Join every gained OFAC address to its notice. Returns one record per gain, including records for
 * gains with no confirming notice (documentNumber null) so the fallback is visible and the
 * estimated flag can be set by applyListedFromToIndex.
 */
export async function joinListedFromAddresses({ entries, fetch, readDate }) {
  const gains = gainedOfacEntries(entries);
  const records = [];
  for (const entry of gains) {
    const entNum = Array.isArray(entry.entNums) && entry.entNums.length > 0 ? entry.entNums[0] : null;
    const notice = await findNoticeForAddedAddress(entry.address, {
      fetch,
      entity: entry.entity ?? null,
      entNum,
    });
    const base = {
      address: entry.address,
      list: entry.list,
      entity: entry.entity ?? null,
      sdnEntity: entry.entity ?? null,
      entNum,
      notificationReadDate: readDate,
    };
    if (notice) {
      const usable = typeof notice.actionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(notice.actionDate);
      const record = {
        ...base,
        entity: notice.entity ?? entry.entity ?? null,
        documentNumber: notice.documentNumber,
        actionDate: notice.actionDate,
        publicationDate: notice.publicationDate,
        matchedIn: notice.matchedIn,
        addressMatch: notice.addressMatch,
        documentUrl: notice.documentUrl,
        citation: notice.citation,
        title: notice.title,
        noticeAddresses: notice.noticeAddresses,
        noticeCurrencyAddresses: notice.noticeCurrencyAddresses,
        listedFrom: usable ? notice.actionDate : entry.listedFrom,
        listedFromSource: usable ? LISTED_FROM_SOURCE.NOTICE : LISTED_FROM_SOURCE.SNAPSHOT,
      };
      if (!usable) {
        record.listedFromEstimated = true;
        record.reason = "the confirming notice has no parseable action date; listedFrom stays the snapshot first-seen";
      }
      if (notice.noticeAddressAsPrinted) record.noticeAddressAsPrinted = notice.noticeAddressAsPrinted;
      records.push(record);
    } else {
      records.push({
        ...base,
        documentNumber: null,
        actionDate: null,
        publicationDate: null,
        matchedIn: null,
        addressMatch: null,
        listedFrom: entry.listedFrom,
        listedFromSource: LISTED_FROM_SOURCE.SNAPSHOT,
        listedFromEstimated: true,
        reason: `no OFAC notice found for this address (FR API search ${readDate})`,
      });
    }
  }
  return records;
}

/** The committed JSON object: metadata, counts and the per-address records. */
export function renderListedFromOutput({
  records,
  readDate,
  mode,
  offlineDir = null,
  input = null,
}) {
  const withNotice = records.filter((record) => record.documentNumber).length;
  const withoutNotice = records.filter((record) => !record.documentNumber).length;
  const withActionDate = records.filter((record) => record.actionDate).length;
  const fromEntityBody = records.filter((record) => record.matchedIn === "body").length;
  return {
    schemaVersion: 1,
    generator: "scripts/join-listed-from-fr.mjs",
    readDate,
    source: {
      search: `${FR_API_BASE}/documents.json?conditions[term]=<address>`,
      entitySearch: `${FR_API_BASE}/documents.json?conditions[term]=<entity>`,
      document: `${FR_API_BASE}/documents/<document_number>.json`,
      rawText: "raw_text_url from the FR document JSON (or body_html_url)",
      mode,
      offlineDir: offlineDir ? displayPath(offlineDir) : null,
    },
    input,
    counts: {
      gains: records.length,
      withNotice,
      withoutNotice,
      withActionDate,
      fromEntityBody,
    },
    addresses: records,
  };
}
