/**
 * Join a removed sanctioned address to its Federal Register OFAC notice (#2127).
 *
 * #2142 adds the plural title form ("Notice of OFAC Sanctions Actions", designation notices)
 * alongside the singular one, page-marker/whitespace-tolerant address matching for both
 * corpora, and the plural body action-date parse ("On <date>, OFAC determined ...").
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
/** The date the committed #2127/#2142 fixtures were read from the Federal Register API. */
export const FR_FIXTURE_READ_DATE = "2026-12-27";
export const FR_SEARCH_URL_PREFIX = `${FR_API_BASE}/documents.json`;

/** Both OFAC notice title forms (#2142): singular removals/updates and plural designations. */
export const OFAC_NOTICE_TITLE_SINGULAR = "Notice of OFAC Sanctions Action";
export const OFAC_NOTICE_TITLE_PLURAL = "Notice of OFAC Sanctions Actions";
export const OFAC_NOTICE_TITLE_PLURAL_VARIANT = "Notice of OFAC Sanctions Actions.";

/**
 * Which OFAC notice corpus a title belongs to: "singular", "plural", "plural-variant"
 * (the 7 trailing-period notices R969 found), or null for any other title. Exact titles
 * only: the FR API list query also returns non-sanctions OFAC documents.
 */
export function ofacNoticeTitleKind(title) {
  const value = String(title ?? "").replace(/\s+/g, " ").trim();
  if (value === OFAC_NOTICE_TITLE_SINGULAR) return "singular";
  if (value === OFAC_NOTICE_TITLE_PLURAL) return "plural";
  if (value === OFAC_NOTICE_TITLE_PLURAL_VARIANT) return "plural-variant";
  return null;
}

/** True for both the singular and plural OFAC Sanctions Action title forms. */
export function isOfacNoticeTitle(title) {
  return ofacNoticeTitleKind(title) !== null;
}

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
 * The whitespace/page-marker-tolerant form used for address matching (#2142): normalised
 * text with every space removed, so an address split by a line wrap or `[[Page N]]` marker
 * is one contiguous token. Case is preserved (base58 is case-sensitive).
 */
export function compactNoticeText(rawText) {
  return normaliseNoticeText(rawText).replace(/\s+/g, "");
}

/**
 * Case-insensitive EVM lookup with hex boundaries over already-lowercased compact text, so
 * a 40-hex address inside a longer hex run is not a match.
 */
function compactIncludesEth(lowerCompact, target) {
  const lower = lowerCompact;
  let from = 0;
  for (;;) {
    const index = lower.indexOf(target, from);
    if (index < 0) return false;
    const before = lower[index - 1] ?? "";
    const after = lower[index + target.length] ?? "";
    if (!/[0-9a-f]/.test(before) && !/[0-9a-f]/.test(after)) return true;
    from = index + 1;
  }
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

/** True when `shorter` is `longer` with exactly one hex nibble removed. */
function isOneHexNibbleOmitted(longer, shorter) {
  if (longer.length - shorter.length !== 1) return false;
  for (let i = 0; i < longer.length; i += 1) {
    if (longer.slice(0, i) + longer.slice(i + 1) === shorter) return true;
  }
  return false;
}

/**
 * Exact address lookup in already-compact notice text (normaliseNoticeText → no whitespace).
 * The corpus scan calls this once per document/address so the text is normalised once.
 * EVM addresses are case-insensitive and guarded by hex boundaries; base58/bech32 forms
 * compare as printed, case-sensitively.
 */
export function findAddressInCompactNotice(compactText, address, compactLower = null) {
  const target = addressKey(address);
  if (!target) return null;
  const compact = String(compactText ?? "");
  if (target.startsWith("0x")) {
    const lower = compactLower ?? compact.toLowerCase();
    return compactIncludesEth(lower, target) ? { match: "exact", token: target } : null;
  }
  return compact.includes(String(address).trim())
    ? { match: "exact", token: String(address).trim() }
    : null;
}

/**
 * Find the address in the notice text. Returns `{ match, token }` where `match` is
 * "exact" or "one-hex-nibble-omitted-in-notice", or null when the text does not carry it.
 *
 * Matching uses the whitespace/page-marker-stripped text (#2142): an address split by a
 * line wrap or a `[[Page N]]` marker is still found. The one-nibble omission in the
 * 2025-05096 singular notice is still found only through the guarded token path below,
 * never by the compact lookup.
 */
export function findAddressInNotice(rawText, address) {
  const target = addressKey(address);
  if (!target) return null;
  const compact = compactNoticeText(rawText);
  const exact = findAddressInCompactNotice(compact, address);
  if (exact) return exact;
  if (!target.startsWith("0x")) return null;
  const tokens = parseNoticeEthAddresses(rawText);
  if (tokens.includes(target)) return { match: "exact", token: target };
  const near = tokens.filter((token) => isOneHexNibbleOmitted(target, token));
  if (near.length === 1) return { match: "one-hex-nibble-omitted-in-notice", token: near[0] };
  return null;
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
 * Plural OFAC Sanctions Actions notices print the action date in the body, not in DATES:
 * "On November 9, 2022, OFAC determined that ..." (2022-25808), "On October 20, 2023 OFAC
 * determined ...", "On September 25, 2023, the Director of OFAC determined ..." or
 * "On September 14, 2023, pursuant to ... , OFAC blocked ..." (OFAC later in the sentence).
 * This finds the action sentence and converts it to an ISO date; null when the notice does
 * not carry one. The OFAC word must be in the same sentence as the date, so a historical
 * "On May 28, 2003, ... was added to the SDN List" sentence is not mistaken for the action.
 */
export function parseOnOfacActionDate(text) {
  const value = normaliseNoticeText(text);
  const direct = value.match(
    /\bOn\s+([A-Z][a-z]+)\s+(\d{1,2}),\s*(\d{4}),?\s+(?:the\s+)?(?:Director\s+of\s+)?OFAC\b/i,
  );
  if (direct) return isoFromMonthName(direct[1], Number(direct[2]), Number(direct[3]));
  const sentence = value.match(/\bOn\s+([A-Z][a-z]+)\s+(\d{1,2}),\s*(\d{4}),\s+([^.]{0,300}?)\bOFAC\b/i);
  return sentence ? isoFromMonthName(sentence[1], Number(sentence[2]), Number(sentence[3])) : null;
}

/**
 * Parse the action date from the FR document JSON or the notice text. The FR API has no
 * action_date field. Singular notices print "This action was issued on March 21, 2025." in
 * the `dates` field; plural notices print "On November 9, 2022, OFAC determined ..." in the
 * body. If a future document JSON exposes action_date (ISO or the same sentence), that is
 * used too.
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
  const text = normaliseNoticeText(rawText);
  return parseIssuedDate(text) ?? parseOnOfacActionDate(text);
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
  return entityHint ?? null;
}

/**
 * Does this document look like a removal/update OFAC Sanctions Action? Designation notices also
 * say "Notice of OFAC Sanctions Action" and mention the same Tornado Cash addresses, so the
 * removal language is what separates 2025-05096 from the 2022 designation notices.
 */
export function isOfacRemovalNotice({ title = "", abstract = "", text = "" }) {
  const titleText = String(title ?? "");
  const ofacAction =
    isOfacNoticeTitle(titleText) ||
    /notice of ofac sanctions action/i.test(titleText) ||
    (/ofac/i.test(titleText) && /sanctions action/i.test(titleText));
  if (!ofacAction) return false;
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
  const defaultSearch = searchFiles[0] ?? null;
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
 *   entity: string|null, noticeAddresses: string[], documentUrl: string|null, citation: string|null,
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
    const candidates = [];
    let page = 1;
    let totalPages = 1;
    do {
      const search = await readJson(fetchImpl, frSearchUrl(term, { page }));
      candidates.push(...(Array.isArray(search?.results) ? search.results : []));
      totalPages = Math.max(1, Number(search?.total_pages ?? 1));
      page += 1;
    } while (page <= totalPages);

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
        document = await readJson(fetchImpl, frDocumentUrl(documentNumber));
        if (listedUntil && document?.publication_date && String(document.publication_date) <= String(listedUntil)) continue;
        if (!isOfacRemovalNotice({ title: document?.title ?? candidate.title, abstract: document?.abstract ?? candidate.abstract })) {
          continue;
        }
        const textUrl = document?.raw_text_url ?? document?.body_html_url;
        if (!textUrl) continue;
        rawText = await readText(fetchImpl, textUrl);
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
