/**
 * Read Federal Register OFAC notices for sanctioned addresses (#2127 removals, #2136 gains).
 *
 * #2127 joins a removed sanctioned address to the notice that removed it. #2136 joins an address
 * gained on an already-listed entity to the notice that announced it — the notice's action date is
 * the listed_from date, and the address must be confirmed in the notice body. The FR search index
 * misses some addresses that are in the notice text (the SDN's truncated Tron address returns 0),
 * so the body is read and matched, never inferred from the entity alone.
 *
 * The SDN file carries no removal date: an address simply disappears. The Federal Register
 * publishes a "Notice of OFAC Sanctions Action" for most removals, and the FR API finds the
 * notice by the address string. For each removed address this module:
 *
 *   1. searches documents.json with `conditions[term]=<address>`;
 *   2. keeps candidate notices whose title/abstract is an OFAC Sanctions Action that removes
 *      from the SDN List or updates an individual's entry (a designation notice that merely
 *      mentions the same address is rejected before its full text is fetched);
 *   3. fetches each candidate's raw text and returns the notice whose text contains the
 *      address (newest first, so a 2025 removal wins over a 2022 notice that also names it).
 *
 * actionDate is parsed from the FR document JSON `dates` field ("This action was issued on
 * March 21, 2025.") or the notice text's DATES line — the FR API has no action_date field.
 * publicationDate, documentNumber, title and html_url come from the FR document JSON.
 * entity is read from the notice text block that contains the address (Entity ...; or
 * Individual --From-- ...). noticeAddresses is every `Digital Currency Address--ETH 0x...`
 * token in the notice text, normalised, sorted and deduplicated.
 *
 * Matching is exact first. One guarded exception is recorded, never silent: the 2025-05096
 * notice prints the Tornado Cash address 0x03893a7c7463ae47d46bc7f091665f1893656003 as the
 * 39-hex token 0x03893a7c463ae47d46bc7f091665f1893656003 (one nibble omitted). A notice
 * token that is the target with exactly one hex nibble removed matches with
 * `addressMatch: "one-hex-nibble-omitted-in-notice"` and the printed token preserved.
 *
 * The notice prints 90 TORNADO CASH ETH tokens (89 valid 40-hex addresses plus that one
 * malformed 39-hex token) and 8 SEMENOV, Roman addresses (printed twice, in --From-- and
 * --To--), so noticeAddresses has 98 unique tokens. R955's "35" is what a plain regex over
 * the raw text finds, because most prefix/address pairs wrap across lines and page breaks;
 * it is not the notice's address count.
 *
 * The `fetch` option is injectable so tests run offline against committed fixtures in
 * scripts/fixtures/fr-ofac-notice. Only the optional --live CLI mode calls the real API.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const FR_API_BASE = "https://www.federalregister.gov/api/v1";
export const FR_FIXTURE_DIR = join(ROOT, "scripts", "fixtures", "fr-ofac-notice");
/** The date the committed #2127 fixtures were read from the Federal Register API. */
export const FR_FIXTURE_READ_DATE = "2026-12-27";
export const FR_SEARCH_URL_PREFIX = `${FR_API_BASE}/documents.json`;

/** The two boolean states of the join. */
export const REMOVED_WITH_NOTICE = false;
export const REMOVED_WITHOUT_NOTICE = true;

/** Build the FR API search URL for one address. Brackets are encoded exactly as fetched. */
export function frSearchUrl(address, { page = 1 } = {}) {
  const base = `${FR_SEARCH_URL_PREFIX}?conditions%5Bterm%5D=${encodeURIComponent(address)}`;
  return page > 1 ? `${base}&page=${page}` : base;
}

export function frDocumentUrl(documentNumber) {
  return `${FR_API_BASE}/documents/${encodeURIComponent(documentNumber)}.json`;
}

/** EVM addresses are case-insensitive; other address forms are compared as printed. */
export function addressKey(address) {
  const value = String(address ?? "").trim();
  return /^0x/i.test(value) ? value.toLowerCase() : value;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* notice text parsing                                                                                                */
/* ---------------------------------------------------------------------------------------------------------------- */

/** Strip HTML tags, page markers and line wrapping so a split address/phrase can be found. */
export function normaliseNoticeText(rawText) {
  return String(rawText ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\[\[Page \d+\]\]/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Every `Digital Currency Address--ETH 0x...` token in the notice text, lowercased, sorted,
 * deduplicated. Line-wrapped prefixes and addresses split across lines/page breaks are joined.
 * The notice's own malformed 39-hex token is kept as printed (see the file header); callers
 * that only want valid EVM addresses should filter on /^0x[0-9a-f]{40}$/.
 */
export function parseNoticeEthAddresses(rawText) {
  const text = normaliseNoticeText(rawText);
  const tokens = new Set();
  const prefix = /Digital Currency Address--ETH\s+/gi;
  let match;
  while ((match = prefix.exec(text))) {
    let i = match.index + match[0].length;
    if (text.slice(i, i + 2).toLowerCase() !== "0x") continue;
    let raw = "0x";
    i += 2;
    let hex = 0;
    while (i < text.length && hex < 40) {
      const char = text[i];
      if (/[0-9a-fA-F]/.test(char)) {
        raw += char;
        i += 1;
        hex += 1;
        continue;
      }
      // A line break/page marker inside an address leaves one space between hex characters.
      if (/\s/.test(char) && /[0-9a-fA-F]/.test(text[i + 1] ?? "") && hex < 40) {
        i += 1;
        continue;
      }
      break;
    }
    // 41+ contiguous hex characters is not an EVM address; do not record a truncated prefix.
    if (/[0-9a-fA-F]/.test(text[i] ?? "")) continue;
    if (hex === 39 || hex === 40) tokens.add(raw.toLowerCase());
  }
  return [...tokens].sort();
}

/**
 * Every `Digital Currency Address--<PREFIX> <address>` token in the notice text, for all chain
 * prefixes (not only ETH) — used to show which of a notice's printed addresses are the SDN gains
 * (#2136). Addresses are normalised: EVM lowercased, other forms compared as printed. The parser
 * is intentionally the same line-wrapped reader for ETH and a contiguous-token reader for the
 * other prefixes; the new notices do not wrap a non-ETH token.
 */
export function parseNoticeCurrencyAddresses(rawText) {
  const text = normaliseNoticeText(rawText);
  const tokens = new Map();
  const prefix = /Digital Currency Address--([A-Za-z0-9]+)\s+/gi;
  let match;
  while ((match = prefix.exec(text))) {
    const chain = match[1].toUpperCase();
    const rest = text.slice(match.index + match[0].length);
    let address = null;
    if (/^0x/i.test(rest)) {
      let raw = "0x";
      let i = 2;
      let hex = 0;
      while (i < rest.length && hex < 40) {
        const char = rest[i];
        if (/[0-9a-fA-F]/.test(char)) {
          raw += char;
          i += 1;
          hex += 1;
          continue;
        }
        if (/\s/.test(char) && /[0-9a-fA-F]/.test(rest[i + 1] ?? "") && hex < 40) {
          i += 1;
          continue;
        }
        break;
      }
      if (/[0-9a-fA-F]/.test(rest[i] ?? "")) continue;
      if (hex === 39 || hex === 40) address = raw.toLowerCase();
    } else {
      const printed = rest.match(/^[A-Za-z0-9]+/)?.[0];
      if (printed) address = addressKey(printed);
    }
    if (!address) continue;
    tokens.set(`${chain}|${addressKey(address)}`, { prefix: chain, address: addressKey(address) });
  }
  return [...tokens.values()].sort(
    (a, b) => a.prefix.localeCompare(b.prefix) || a.address.localeCompare(b.address),
  );
}

/** True when `shorter` is `longer` with exactly one hex nibble removed. */
function isOneHexNibbleOmitted(longer, shorter) {
  if (longer.length - shorter.length !== 1) return false;
  for (let i = 0; i < longer.length; i += 1) {
    if (longer.slice(0, i) + longer.slice(i + 1) === shorter) return true;
  }
  return false;
}

/**
 * Find the address in the notice text. Returns `{ match, token }` where `match` is
 * "exact" or "one-hex-nibble-omitted-in-notice", or null when the text does not carry it.
 */
export function findAddressInNotice(rawText, address) {
  const target = addressKey(address);
  if (!target) return null;
  if (target.startsWith("0x")) {
    const tokens = parseNoticeEthAddresses(rawText);
    if (tokens.includes(target)) return { match: "exact", token: target };
    const near = tokens.filter((token) => isOneHexNibbleOmitted(target, token));
    if (near.length === 1) return { match: "one-hex-nibble-omitted-in-notice", token: near[0] };
    if (near.length > 1) return null;
    return null;
  }
  // Non-EVM forms (e.g. the XBT address in the 13-address test) are compared as printed.
  const text = normaliseNoticeText(rawText);
  return text.includes(String(address).trim()) ? { match: "exact", token: String(address).trim() } : null;
}

const MONTHS = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function isoFromMonthName(name, day, year) {
  const month = MONTHS[String(name).toLowerCase()];
  if (!month || !Number.isInteger(day) || day < 1 || day > 31) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** "This action was issued on March 21, 2025." → "2025-03-21". */
export function parseIssuedDate(text) {
  const match = String(text ?? "").match(/This action was issued on\s+([A-Z][a-z]+)\s+(\d{1,2}),\s*(\d{4})/i);
  return match ? isoFromMonthName(match[1], Number(match[2]), Number(match[3])) : null;
}

/**
 * Parse the action date from the FR document JSON or the notice text. The FR API has no
 * action_date field: its `dates` field prints "This action was issued on March 21, 2025."
 * If a future document JSON exposes action_date (ISO or the same sentence), that is used too.
 */
export function parseActionDate(documentJson, rawText) {
  const actionDate = documentJson?.action_date;
  if (typeof actionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(actionDate)) return actionDate;
  if (typeof actionDate === "string") {
    const parsed = parseIssuedDate(actionDate);
    if (parsed) return parsed;
  }
  const fromDates = parseIssuedDate(documentJson?.dates);
  if (fromDates) return fromDates;
  return parseIssuedDate(normaliseNoticeText(rawText));
}

/**
 * The entity named by the notice block that carries this address. The 2025-05096 notice has an
 * `Entity` block (TORNADO CASH) and an `Individual --From--` block (SEMENOV, Roman).
 */
export function parseNoticeEntity(rawText, matchedToken, entityHint = null) {
  const text = normaliseNoticeText(rawText);
  const needle = String(matchedToken ?? "").toLowerCase();
  const index = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (index >= 0) {
    // The headings are capitalised (Entity / Individual). Lowercase "entity" and "individual"
    // appear earlier in the SUMMARY, so a case-insensitive search finds the wrong block.
    const individualAt = text.lastIndexOf("Individual", index);
    const entityAt = text.lastIndexOf("Entity", index);
    if (individualAt >= 0 && individualAt > entityAt) {
      const block = text.slice(individualAt);
      const from = block.match(/\bIndividual\s+(?:--From--\s+)?([^;(]+?)(?:\s*\(|;|$)/);
      const name = from?.[1]?.trim();
      if (name) return name;
    } else if (entityAt >= 0) {
      const block = text.slice(entityAt);
      const from = block.match(/\bEntity\s+(?:\d+\.\s*)?([^;]+?);/);
      const name = from?.[1]?.trim();
      if (name) return name;
    }
  }
  const firstEntity = text.match(/\bEntity\s+(?:\d+\.\s*)?([^;]+?);/)?.[1]?.trim();
  if (firstEntity) return firstEntity;
  // Designation notices print an "Entities" section with numbered items ("5. GARANTEX EUROPE OU ...;").
  // Only use it when the address is inside that section, not a --From--/--To-- individual update block.
  if (index >= 0) {
    const entitiesAt = text.lastIndexOf("Entities", index);
    if (entitiesAt >= 0) {
      const section = text.slice(entitiesAt, index);
      if (!/--From--|--To--/.test(section)) {
        const items = [
          ...section.matchAll(/\b\d+\.\s+([A-Z][A-Za-z0-9 ,.'’&-]{1,120}?)(?=\s*[;(]|\s*$)/g),
        ];
        const name = items.at(-1)?.[1]?.trim();
        if (name) return name;
      }
    }
  }
  return entityHint ?? null;
}

/**
 * Whether the block that carries this address is an `Entity` block or an `Individual` block
 * (#2130). The headings are capitalised; the SUMMARY's lowercase prose must not decide.
 */
export function parseNoticeEntityRole(rawText, matchedToken) {
  const text = normaliseNoticeText(rawText);
  const needle = String(matchedToken ?? "").toLowerCase();
  const index = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (index < 0) return null;
  const individualAt = text.lastIndexOf("Individual", index);
  const entityAt = text.lastIndexOf("Entity", index);
  if (individualAt >= 0 && individualAt > entityAt) return "individual";
  if (entityAt >= 0) return "entity";
  return null;
}

/**
 * What the notice says it did, for the block that carries this address (#2130):
 *  - "entity_removed"  — part (a): "OFAC removed from the SDN List the entity listed below" (the
 *    entity is delisted; the addresses under it belong to the delisted entity);
 *  - "entry_updated"   — part (b): "OFAC amended/updating one individual's entry on the SDN List"
 *    (the individual remains listed; the notice updates the entry without removing the person);
 *  - null              — the address is not in a part this parser understands, or the text does
 *    not say either. Callers must not assume a removal from a designation notice.
 */
export function parseNoticeScope(rawText, matchedToken) {
  const role = parseNoticeEntityRole(rawText, matchedToken);
  const text = normaliseNoticeText(rawText);
  if (role === "individual") {
    if (
      /(?:updating|amended|amends?|updates?)\s+(?:one\s+|the\s+|a\s+)?(?:following\s+)?individual(?:'s|’s)?\s+entry\s+on\s+the\s+SDN List/i.test(text) ||
      /individual(?:'s|’s)?\s+entry\s+on\s+the\s+SDN List\s+is\s+(?:updated|amended)/i.test(text)
    ) {
      return "entry_updated";
    }
    return null;
  }
  if (role === "entity") {
    if (/removed from the SDN List the entity/i.test(text)) return "entity_removed";
    if (/removed from (?:the\s+)?SDN List/i.test(text)) return "entity_removed";
    return null;
  }
  return null;
}

/**
 * Does this document look like an OFAC Sanctions Action at all (title check)? Designation, update
 * and removal notices share the title; the address-in-text confirmation is what makes a notice
 * evidence for a particular address (#2136).
 */
export function isOfacActionNotice({ title = "" } = {}) {
  const titleText = String(title ?? "");
  return (
    /notice of ofac sanctions action/i.test(titleText) ||
    (/ofac/i.test(titleText) && /sanctions action/i.test(titleText))
  );
}

/**
 * Does this document look like a removal/update OFAC Sanctions Action? Designation notices also
 * say "Notice of OFAC Sanctions Action" and mention the same Tornado Cash addresses, so the
 * removal language is what separates 2025-05096 from the 2022 designation notices.
 */
export function isOfacRemovalNotice({ title = "", abstract = "", text = "" }) {
  if (!isOfacActionNotice({ title })) return false;
  const prose = normaliseNoticeText(`${abstract ?? ""} ${text ?? ""}`);
  if (/removed from the SDN List/i.test(prose)) return true;
  if (/removed from OFAC'?s? .{0,160}SDN List/i.test(prose)) return true;
  if (/removed from (?:the )?Specially Designated Nationals/i.test(prose)) return true;
  if (/(?:updating|amended|amends?|updates?) (?:one |the )?(?:following )?individual(?:'s|’s)? entry on the SDN List/i.test(prose)) {
    return true;
  }
  if (/individual(?:'s|’s)? entry on the SDN List is (?:updated|amended)/i.test(prose)) return true;
  return false;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* fetch helpers and offline fixtures                                                                                 */
/* ---------------------------------------------------------------------------------------------------------------- */

/** A fixture the offline fetch does not have; the caller may skip the candidate, not fail. */
export class FixtureMissingError extends Error {
  constructor(message) {
    super(message);
    this.name = "FixtureMissingError";
    this.code = "FIXTURE_MISSING";
  }
}

async function readJson(fetchImpl, url) {
  const response = await fetchImpl(url);
  if (!response || response.ok === false) {
    throw new Error(`Federal Register request failed: ${url} (HTTP ${response?.status ?? "no response"})`);
  }
  return response.json();
}

async function readText(fetchImpl, url) {
  const response = await fetchImpl(url);
  if (!response || response.ok === false) {
    throw new Error(`Federal Register request failed: ${url} (HTTP ${response?.status ?? "no response"})`);
  }
  return response.text();
}

/** All results of a FR `documents.json?conditions[term]=` search, following every page. */
export async function searchFrDocuments(fetchImpl, term) {
  const candidates = [];
  let page = 1;
  let totalPages = 1;
  do {
    const search = await readJson(fetchImpl, frSearchUrl(term, { page }));
    candidates.push(...(Array.isArray(search?.results) ? search.results : []));
    totalPages = Math.max(1, Number(search?.total_pages ?? 1));
    page += 1;
  } while (page <= totalPages);
  return candidates;
}

/** Fetch one FR document JSON by document number. */
export async function fetchFrDocument(fetchImpl, documentNumber) {
  return readJson(fetchImpl, frDocumentUrl(documentNumber));
}

/**
 * Fetch the notice body at `raw_text_url` (or `body_html_url`). Returns `{ url, text }`, or null
 * when the document carries neither URL. The body is what confirms an address; the FR search
 * index alone is not enough (#2136: the SDN's truncated Tron address returns 0 in search).
 */
export async function fetchFrRawText(fetchImpl, document) {
  const textUrl = document?.raw_text_url ?? document?.body_html_url;
  if (!textUrl) return null;
  return { url: textUrl, text: await readText(fetchImpl, textUrl) };
}

function response(json, text) {
  return {
    ok: true,
    status: 200,
    json: async () => (typeof json === "string" ? JSON.parse(json) : json),
    text: async () => (typeof text === "string" ? text : JSON.stringify(json)),
  };
}

function fixtureJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * Offline `fetch` over the committed fixtures. A per-address search fixture is used when
 * present; otherwise the single cached Tornado search response is reused as a deterministic
 * stand-in and the notice text must still contain the address to match. Document/raw-text
 * fixtures are keyed by document number; a candidate without one is skipped (not fabricated).
 */
export function createOfflineFetch(dir = FR_FIXTURE_DIR) {
  const fixtureDir = resolve(dir);
  const manifestPath = join(fixtureDir, "manifest.json");
  const manifest = existsSync(manifestPath) ? fixtureJson(manifestPath) : null;
  const searchFiles = existsSync(fixtureDir)
    ? readdirSync(fixtureDir).filter((name) => /search-.*\.json$/i.test(name)).sort()
    : [];
  // The cached Tornado search response is the historical #2127 stand-in for an address search with
  // no per-address fixture. Prefer it explicitly: #2136 adds many search fixtures, and "first
  // sorted file" would otherwise silently switch the #2127 fallback to another notice's search.
  const defaultSearch =
    searchFiles.find((name) => /^tornado-search-.*\.json$/i.test(name)) ?? searchFiles[0] ?? null;
  const fallbacks = [];

  const readSearch = (address) => {
    const target = String(address ?? "").trim();
    const named = searchFiles.find((name) => {
      const match = name.match(/search-(.+)\.json$/i);
      return match ? decodeURIComponent(match[1]).toLowerCase() === target.toLowerCase() : false;
    });
    const file = named ?? defaultSearch;
    if (!file) throw new FixtureMissingError(`no Federal Register search fixture in ${fixtureDir}`);
    if (!named) fallbacks.push(target);
    return fixtureJson(join(fixtureDir, file));
  };

  const fetchFixture = async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/documents.json")) {
      const term = parsed.searchParams.get("conditions[term]") ?? "";
      return response(readSearch(term));
    }
    const documentMatch = parsed.pathname.match(/\/documents\/([^/]+)\.json$/);
    if (documentMatch) {
      const file = join(fixtureDir, `${decodeURIComponent(documentMatch[1])}.json`);
      if (!existsSync(file)) throw new FixtureMissingError(`no Federal Register document fixture for ${documentMatch[1]}`);
      return response(fixtureJson(file));
    }
    const rawMatch = parsed.pathname.match(/\/full_text\/(?:text|html)\/\d{4}\/\d{2}\/\d{2}\/([^/]+)\.(?:txt|html)$/);
    if (rawMatch) {
      const file = join(fixtureDir, `${rawMatch[1]}.txt`);
      if (!existsSync(file)) throw new FixtureMissingError(`no Federal Register raw-text fixture for ${rawMatch[1]}`);
      return response(null, readFileSync(file, "utf8"));
    }
    throw new Error(`offline fetch has no fixture mapping for ${url}`);
  };

  return {
    fetch: fetchFixture,
    readDate: manifest?.readDate ?? FR_FIXTURE_READ_DATE,
    fixtureDir,
    /** Addresses served by the fallback search fixture instead of one of their own. */
    fallbacks,
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* the join                                                                                                          */
/* ---------------------------------------------------------------------------------------------------------------- */

/**
 * Search the Federal Register for the OFAC notice that removed this address.
 *
 * The search term is the address. Two guards make live mode safe where the notice text is not a
 * verbatim copy of the SDN address:
 *   - `listedUntil`: a notice published on or before the last snapshot that still listed the
 *     address cannot be its removal (this rejects an earlier 2022 notice that also names a
 *     Tornado Cash address which was present in the 2024-01 snapshot);
 *   - `entity`: when the address search finds no usable notice, the entity name is searched too.
 *     The 2025-05096 notice prints one Tornado address with a nibble missing, so an address
 *     search for the revoked 0x03893a7c7463... form may not find the notice by itself; the
 *     entity search finds it and the guarded one-nibble match still requires the address to be
 *     in the notice text. A missing per-address fixture offline falls back the same way.
 *
 * @param {string} address
 * @param {{ fetch: Function, entity?: string|null, listedUntil?: string|null }} options
 * @returns {Promise<null | {
 *   documentNumber: string, title: string, publicationDate: string, actionDate: string|null,
 *   entity: string|null, entityRole: "entity"|"individual"|null,
 *   removalScope: "entity_removed"|"entry_updated"|null, noticeAddresses: string[],
 *   documentUrl: string|null, citation: string|null,
 *   addressMatch: "exact" | "one-hex-nibble-omitted-in-notice", noticeAddressAsPrinted?: string
 * }>}
 */
export async function searchOfacNoticeForAddress(address, options = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("searchOfacNoticeForAddress needs a fetch function");
  const target = addressKey(address);
  const entityHint = options.entity ?? null;
  const listedUntil = options.listedUntil ?? null;

  const lookup = async (term) => {
    const candidates = await searchFrDocuments(fetchImpl, term);

    // Newest notice first: a 2025 removal must win over an earlier notice that also names the address.
    candidates.sort((a, b) => String(b.publication_date ?? "").localeCompare(String(a.publication_date ?? "")));

    const seen = new Set();
    for (const candidate of candidates) {
      const documentNumber = candidate.document_number;
      if (!documentNumber || seen.has(documentNumber)) continue;
      seen.add(documentNumber);
      if (listedUntil && candidate.publication_date && String(candidate.publication_date) <= String(listedUntil)) continue;
      if (!isOfacRemovalNotice({ title: candidate.title, abstract: candidate.abstract })) continue;

      let document;
      let rawText;
      try {
        document = await fetchFrDocument(fetchImpl, documentNumber);
        if (listedUntil && document?.publication_date && String(document.publication_date) <= String(listedUntil)) continue;
        if (!isOfacRemovalNotice({ title: document?.title ?? candidate.title, abstract: document?.abstract ?? candidate.abstract })) {
          continue;
        }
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
      if (!isOfacRemovalNotice({ title: document?.title ?? candidate.title, abstract: document?.abstract ?? candidate.abstract, text: rawText })) {
        continue;
      }

      const noticeAddresses = parseNoticeEthAddresses(rawText);
      const entity = parseNoticeEntity(rawText, found.token, entityHint);
      const result = {
        documentNumber: document?.document_number ?? documentNumber,
        title: document?.title ?? candidate.title ?? null,
        publicationDate: document?.publication_date ?? candidate.publication_date ?? null,
        actionDate: parseActionDate(document, rawText),
        entity,
        entityRole: parseNoticeEntityRole(rawText, found.token),
        removalScope: parseNoticeScope(rawText, found.token),
        noticeAddresses,
        documentUrl: document?.html_url ?? candidate.html_url ?? null,
        citation: document?.citation ?? null,
        addressMatch: found.match,
      };
      if (found.match !== "exact") result.noticeAddressAsPrinted = found.token;
      return result;
    }
    return null;
  };

  const fromAddress = await lookup(address);
  if (fromAddress) return fromAddress;
  if (entityHint && addressKey(entityHint) !== target) {
    const fromEntity = await lookup(entityHint);
    if (fromEntity) return fromEntity;
  }
  return null;
}
