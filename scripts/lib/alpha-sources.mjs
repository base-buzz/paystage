/**
 * Alpha manifest (#685): the curated candidate list plus the two axes the row names.
 *
 * The four buyer-value axes are **not** redefined here — they are `scoreCandidate()` from
 * `scripts/lib/harvest-seeds.mjs`, reused verbatim. This module adds only:
 *
 *   - `CURATED`, the 50 first-party registers/APIs that the operator's question is about;
 *   - `historyDepth()` — how far back the source itself says its data goes, 0–3;
 *   - `effortEstimate()` — hours to a first record from the access shape, 0–3;
 *   - `rankScore()` — 10 × buyerValue + history + effort, with the bound that the two new axes
 *     together (max 6) can never overturn a one-point buyer-value gap (10 > 6);
 *   - `licenceTokenFromSentence()` — the one documented normalisation, because CKAN prints
 *     "Creative Commons Attribution 4.0" where the shared regex expects `CC-BY`;
 *   - small parsers used by the scanner (robots, history years, cadence, personal data).
 *
 * Pure functions and frozen data. No network here; `bin/alpha-manifest.mjs` does the fetching.
 */

import { OPEN_LICENCES } from "./harvest-seeds.mjs";

/* ── the two new axes ─────────────────────────────────────────────────────── */

export const HISTORY_BANDS = Object.freeze([
  { minYears: 10, score: 3, band: "ten years or more" },
  { minYears: 5, score: 2, band: "five to nine years" },
  { minYears: 1, score: 1, band: "under five years" },
]);

/** Scoring from the years of coverage the source states. Unknown is 0, never a guess. */
export function historyDepth({ earliestYear = null, latestYear = null, asOf = new Date().getUTCFullYear() } = {}) {
  if (!Number.isFinite(earliestYear)) {
    return { score: 0, years: null, band: "no history statement found", earliestYear: null, latestYear: null };
  }
  const end = Number.isFinite(latestYear) ? latestYear : asOf;
  const years = Math.max(0, end - earliestYear + 1);
  const band = HISTORY_BANDS.find((entry) => years >= entry.minYears) ?? { score: 0, band: "one year or less" };
  return { score: band.score, years, band: band.band, earliestYear, latestYear: end };
}

/**
 * Hours to a first record, then the inverse 0–3 score. The basis is one string per access shape,
 * so the estimate is auditable and the same access shape is always priced the same way.
 */
export const EFFORT_BASES = Object.freeze({
  "api-single": { hours: 1, basis: "one unauthenticated request returns records as JSON" },
  file: { hours: 2, basis: "a single CSV/JSON/XML file download, no key" },
  "api-paged": { hours: 3, basis: "a paginated or multi-resource API, no key" },
  "geo-service": { hours: 4, basis: "an ArcGIS/geospatial service or a ZIP of shapefiles" },
  html: { hours: 8, basis: "HTML or PDF only; the record must be parsed out of prose or tables" },
  "html-js": { hours: 12, basis: "a browser-rendered page or an app with no documented endpoint" },
  key: { hours: null, basis: "no first record without a key, login or contract" },
});

export function effortEstimate(kind = "html") {
  const entry = EFFORT_BASES[kind] ?? EFFORT_BASES.html;
  if (entry.hours === null) return { hours: null, score: 0, basis: entry.basis, kind };
  const score = entry.hours <= 1 ? 3 : entry.hours <= 3 ? 2 : entry.hours <= 8 ? 1 : 0;
  return { hours: entry.hours, score, basis: entry.basis, kind };
}

/**
 * 10 × buyerValue + history + effort  (max 126).
 *
 * Each of the four reused buyer-value axes keeps its own 0–3 scale and the four together are
 * weighted 10:1 against either new axis. The checkable consequence, asserted in
 * `scripts/alpha-manifest.test.mjs`: both new axes at their maximum add 6, less than one
 * buyer-value point (10), so the new axes reorder rows inside a buyer-value tier and can never
 * promote a weaker source past a stronger one.
 */
export function rankScore({ buyerValue = 0, history = 0, effort = 0 } = {}) {
  return 10 * buyerValue + history + effort;
}

/* ── licence normalisation, the one documented mapping ────────────────────── */

const CC_ATTRIBUTION = /creative commons attribution\s*(\d(?:\.\d)?)?/gi;
const CC_ATTRIBUTION_SHAREALIKE = /creative commons attribution[-\s]*share[-\s]*alike\s*(\d(?:\.\d)?)?/gi;
const CC_NONCOMMERCIAL = /creative commons attribution[-\s]*non[-\s]*commercial/gi;

/**
 * Map the spelled-out licence a page prints onto the token `OPEN_LICENCES` already understands.
 * Returns null when the sentence names no licence, so the caller can fall back to `unknown`.
 */
export function licenceTokenFromSentence(sentence) {
  const text = String(sentence ?? "");
  if (!text) return null;
  if (/creative commons zero|cc0|public domain/i.test(text)) return "CC0 1.0";
  if (CC_NONCOMMERCIAL.test(text)) return "CC BY-NC (not an open licence)";
  if (CC_ATTRIBUTION_SHAREALIKE.test(text)) return "CC-BY-SA";
  CC_ATTRIBUTION.lastIndex = 0;
  if (CC_ATTRIBUTION.test(text)) return "CC-BY 4.0";
  if (/open government licen[cs]e|ogl\b/i.test(text)) return "OGL";
  if (/open database licen[cs]e|odbl/i.test(text)) return "ODbL";
  if (/all rights reserved/i.test(text)) return "all rights reserved";
  return null;
}

/** Decide a licence sentence the catalogue printed: open / restricted / unknown, plus the token. */
export function classifyLicenceSentence(sentence) {
  if (!sentence) return { status: "unknown", token: null };
  const token = licenceTokenFromSentence(sentence);
  if (!token) return { status: "unknown", token: null };
  if (/non-?commercial|not an open licence|all rights reserved/i.test(`${sentence} ${token}`)) return { status: "restricted", token };
  if (OPEN_LICENCES.test(token)) return { status: "open", token };
  return { status: "unknown", token };
}

/* ── resale, from a sentence actually read ───────────────────────────────── */

/** Words that grant reuse, and words that forbid it. Prohibition always wins (harvest-seeds). */
export const GRANT = /(free to (?:access|use|reuse|re-use)|may be (?:used|reproduced|re-?used|redistributed|freely distributed)|permission to (?:edit and )?reuse|public domain|dedicat\w* to the public domain|creative commons|open government licen[cs]e|open database licen[cs]e|licensed under|released to the public domain|permits? unrestricted use|free for commercial use|free of charge)/i;

export const PROHIBITION = /(non-?commercial|not (?:be )?(?:used|permitted|allowed)[^.]{0,40}commercial|may not[^.]{0,60}(?:resell|resale|redistribut|charge|commercial)|resale[^.]{0,40}(?:prohibit|forbid|not permitted)|internal use only|bulk (?:geocoding|downloading)[^.]{0,40}not|strongly discouraged)/i;

/**
 * Known licence declarations, per source, where the page that carries them has been read. Each
 * pattern is matched against fetched text; the matched sentence becomes the quote verbatim. A
 * source with no pattern falls back to the generic grant/prohibition scan.
 */
const RIGHTS_CONTEXT = /(licen[cs]|copyright|re-?use|redistribut|public domain|open data|terms|attribution)/i;

export function matchLicence(text, { grant = null, prohibition = null } = {}) {
  const flat = String(text ?? "");
  if (!flat) return { status: "unknown", sentence: null, kind: null };
  const prohibitionMatch = prohibition ? prohibition.exec(flat) : null;
  if (prohibitionMatch) {
    const sentence = quoteAround(flat, prohibitionMatch);
    if (RIGHTS_CONTEXT.test(sentence)) return { status: "restricted", sentence, kind: "prohibition" };
  }
  let grantMatch = grant ? freshExec(grant, flat) : null;
  while (grantMatch) {
    const sentence = quoteAround(flat, grantMatch);
    // "may be used" in a naming convention is not a licence grant: the sentence must be about rights.
    if (RIGHTS_CONTEXT.test(sentence)) return { status: "open", sentence, kind: "grant" };
    grantMatch = freshExec(grant, flat, grantMatch.index + 1);
  }
  return { status: "unknown", sentence: null, kind: null };
}

/** A fresh regex execution: an injected /g pattern from a caller would otherwise carry lastIndex. */
function freshExec(pattern, text, from = 0) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const copy = new RegExp(pattern.source, flags);
  copy.lastIndex = from;
  return copy.exec(text);
}

/**
 * The sentence a match sits in, not the four words the pattern matched. A quote has to mean
 * something on its own: "Creative Commons" is not a licence grant, "Licensed under: Creative
 * Commons Attribution 4.0" is. Falls back to a bounded window when the sentence runs long.
 */
export function quoteAround(flat, match, max = 400) {
  const start = match.index;
  const end = start + match[0].length;
  let left = start;
  while (left > 0 && !/[.!?]\s/.test(flat.slice(Math.max(0, left - 2), left))) left -= 1;
  let right = end;
  while (right < flat.length && !/[.!?](\s|$)/.test(flat.slice(right, right + 2))) right += 1;
  let sentence = clean(flat.slice(left, Math.min(flat.length, right + 1)));
  if (sentence.length > max) {
    const from = Math.max(0, start - Math.floor(max / 2));
    sentence = clean(flat.slice(from, Math.min(flat.length, from + max)));
  }
  return sentence;
}

function clean(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/* ── history from the source's own statement ─────────────────────────────── */

const YEAR = "(?:19|20)\\d{2}";
/** Only phrase-anchored ranges count: "since 1993", "from 1960 to 2023", "1993–present". */
export const HISTORY_PATTERNS = Object.freeze([
  new RegExp(`(?:since|from|back to|starting (?:in|from)|beginning (?:in|from)|as early as|available (?:from|since)|launched in|established in|in operation since)\\s+(${YEAR})`, "i"),
  new RegExp(`(${YEAR})\\s*(?:-|–|—|to|through|until)\\s*(?:present|today|now)`, "i"),
  new RegExp(`(?:data|records|series|coverage|history|archive|observations|collection|survey|statistics|reports?|applications?)[^.]{0,60}?(${YEAR})\\s*(?:-|–|—|to|through|until)\\s*(${YEAR})`, "i"),
  new RegExp(`(${YEAR})\\s*(?:-|–|—|to|through|until)\\s*(${YEAR})[^.]{0,40}?(?:data|records|coverage|period|series|statistics)`, "i"),
]);

/**
 * Extract the coverage years a source states, with the sentence that states them.
 * Returns `stated: false` rather than a fabricated range.
 */
const COVERAGE_CUE = /(data|records?|series|coverage|history|archive|observations|collection|survey|statistics|reports?|compiled|collected|published|dataset|applications?|received|registers?|database|holdings?|catalogue|monitoring)/i;

export function findHistory(text, { asOf = new Date().getUTCFullYear() } = {}) {
  const flat = clean(text);
  if (!flat) return { stated: false, earliestYear: null, latestYear: null, asStated: null, pattern: null };
  for (const [index, pattern] of HISTORY_PATTERNS.entries()) {
    let match = freshExec(pattern, flat);
    while (match) {
      const years = match.slice(1).filter(Boolean).map(Number).filter((year) => year >= 1500 && year <= asOf + 1);
      // "since 2012" is coverage only when a data word introduces it: "events from 2026" is not.
      const context = flat.slice(Math.max(0, match.index - 70), match.index);
      const anchored = index >= 2 || /(back to|as early as|launched in|established in|in operation since)\s*$/i.test(context) || COVERAGE_CUE.test(context);
      if (years.length && anchored) {
        const earliestYear = Math.min(...years);
        const latestYear = years.length > 1 ? Math.max(...years) : null;
        const quote = historyQuote(flat, match);
        // A list of project windows is not a coverage statement, and a period that starts in the
        // future is not coverage yet. Both were real false positives in the first probe run.
        const ranges = quote.match(/(?:19|20)\d{2}\s*(?:-|–|—|to)\s*(?:19|20)\d{2}/g) ?? [];
        if (ranges.length < 2 && earliestYear <= asOf) {
          return { stated: true, earliestYear, latestYear, asStated: quote, pattern: index };
        }
      }
      match = freshExec(pattern, flat, match.index + 1);
    }
  }
  return { stated: false, earliestYear: null, latestYear: null, asStated: null, pattern: null };
}

/**
 * A history quote a reader can check: the label that introduces the period when one is within
 * reach ("Temporal coverage"), the matched span, and the words that follow it. Table cells and
 * navigation have no sentence boundaries, so a sentence split alone produces junk.
 */
export function historyQuote(flat, match, max = 200) {
  const start = match.index;
  const before = flat.slice(Math.max(0, start - 70), start);
  const label = /(?:temporal coverage|time period|period of time[^:]{0,40}|coverage|period|data range|from|since|years?)\s*:?\s*$/i.exec(before);
  let lead = label ? label[0] : before.replace(/^[\s\S]*[.!?;|]/, "");
  lead = lead.replace(/^\s+/, "").slice(-70);
  const after = flat.slice(start + match[0].length, start + match[0].length + 60).replace(/\.\s.*$/, "");
  const quote = clean(`${lead}${match[0]}${after}`);
  return quote.length > max ? quote.slice(0, max).replace(/\s+\S*$/, "") : quote;
}

/* ── freshness input: what the source says about its own cadence ─────────── */

const CADENCE = [
  { ageDays: 0, pattern: /(?:real[- ]time|continuously|live (?:feed|data))/i, label: "real-time" },
  { ageDays: 1, pattern: /(?:updated|refreshed|released|published|regenerated)\s+(?:daily|every day|nightly|each day|every 24 hours)/i, label: "daily" },
  { ageDays: 7, pattern: /(?:updated|refreshed|released|published)\s+(?:weekly|every week)/i, label: "weekly" },
  { ageDays: 30, pattern: /(?:updated|refreshed|released|published)\s+(?:monthly|every month)/i, label: "monthly" },
  { ageDays: 90, pattern: /(?:updated|refreshed|released|published)\s+(?:quarterly|every quarter)/i, label: "quarterly" },
  { ageDays: 365, pattern: /(?:updated|refreshed|released|published)\s+(?:annually|yearly|every year)/i, label: "annual" },
];

/** The stated update interval, or null. A cadence sentence is evidence, same as a licence sentence. */
export function findCadence(text) {
  const flat = clean(text);
  for (const entry of CADENCE) {
    const match = entry.pattern.exec(flat);
    if (match) {
      const start = Math.max(0, match.index - 50);
      return { ageDays: entry.ageDays, label: entry.label, asStated: clean(flat.slice(start, match.index + match[0].length + 50)) };
    }
  }
  return null;
}

/* ── the tribunal rule: a register of identifiable individuals is excluded ─ */

export const PERSONAL_DATA = /(electoral roll|register of (?:members|voters|licen[cs]ees|social workers|teachers|nurses|patients)|names? and addresses|personal details|date of birth|home address|beneficiar(?:y|ies) register|list of (?:individuals|people|owners))/i;

export function isPersonalData(text) {
  const match = PERSONAL_DATA.exec(clean(text));
  return match ? { present: true, matched: clean(match[0]) } : { present: false, matched: null };
}

/* ── robots.txt, minimal but honest ─────────────────────────────────────── */

/**
 * Longest-match wins; `Allow` beats `Disallow` at equal length. Only the `*` group is used —
 * a source that allows `*` but names our UA with a Disallow line would be missed, so the rule
 * text is stored beside the verdict for a reader to check.
 */
export function parseRobots(text, path = "/", userAgent = "*") {
  const lines = String(text ?? "").split(/\r?\n/).map((line) => line.replace(/#.*$/, "").trim()).filter(Boolean);
  const groups = [];
  let current = null;
  for (const line of lines) {
    const [rawKey, ...rest] = line.split(":");
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") {
      if (!current || current.rules.length) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if ((key === "allow" || key === "disallow") && current) {
      current.rules.push({ allow: key === "allow", path: value });
    }
  }
  const group = groups.find((entry) => entry.agents.includes(userAgent.toLowerCase())) ?? groups.find((entry) => entry.agents.includes("*"));
  if (!group) return { status: "absent", rule: null };
  let best = null;
  for (const rule of group.rules) {
    if (!rule.path) continue;
    if (!path.startsWith(rule.path)) continue;
    const length = rule.path.length;
    if (!best || length > best.length || (length === best.length && rule.allow && !best.allow)) best = { ...rule, length };
  }
  if (!best) return { status: "allowed", rule: null };
  return { status: best.allow ? "allowed" : "disallowed", rule: `${best.allow ? "Allow" : "Disallow"}: ${best.path}` };
}

/* ── the curated 50: first-party registers and APIs ─────────────────────── */

/**
 * One entry per source. `access` is the no-key route the scanner probes; where a key is the only
 * route the entry is marked `requiresKey` and the scanner records `no access route` — it never
 * attempts a key, a login or a captcha. `terms` names the page that carries the reuse sentence and
 * the pattern that finds it; a missing pattern means the generic scan runs and `unknown` is a
 * legitimate outcome. `history` names the page where the source states its coverage.
 *
 * `kind` is the effort access shape, from EFFORT_BASES.
 */
export const CURATED = Object.freeze([
  {
    id: "gleif-lei",
    name: "GLEIF Global LEI Index and Golden Copy",
    what: "Legal Entity Identifier reference data and parent/child ownership records for every legal entity in the Global LEI System.",
    list: "official register (GLEIF Foundation)",
    listUrl: "https://www.gleif.org/en/lei-data/gleif-golden-copy/download-the-golden-copy",
    accessUrl: "https://api.gleif.org/api/v1/lei-records?page%5Bsize%5D=1",
    formats: ["json", "csv", "xml"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.gleif.org/en/about/open-data", grant: /The data on GLEIF.s website is provided under a Creative Commons \(CC0\) license\./ },
    history: { url: "https://www.gleif.org/en/about/open-data" },
  },
  {
    id: "sec-companyfacts",
    name: "SEC EDGAR XBRL company facts",
    what: "Every XBRL financial fact filed with the US Securities and Exchange Commission, by company and taxonomy.",
    list: "official register (US SEC)",
    listUrl: "https://www.sec.gov/edgar/sec-api-documentation",
    accessUrl: "https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.sec.gov/os/webmaster-faq#developers", grant: /All Government-created content on sec\.gov and EDGAR public filing content are free to access and reuse\./ },
    history: { url: "https://www.sec.gov/edgar/about" },
  },
  {
    id: "sec-submissions",
    name: "SEC EDGAR submissions and filing index",
    what: "Filing history and company metadata for every EDGAR registrant, one JSON document per CIK.",
    list: "official register (US SEC)",
    listUrl: "https://www.sec.gov/edgar/sec-api-documentation",
    accessUrl: "https://data.sec.gov/submissions/CIK0000320193.json",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.sec.gov/os/webmaster-faq#developers", grant: /All Government-created content on sec\.gov and EDGAR public filing content are free to access and reuse\./ },
    history: { url: "https://www.sec.gov/edgar/about" },
  },
  {
    id: "companies-house-uk",
    name: "UK Companies House register API",
    what: "Company incorporations, officers, filings and accounts for the UK register of companies.",
    list: "official register (UK Companies House)",
    listUrl: "https://developer.company-information.service.gov.uk/",
    accessUrl: "https://api.company-information.service.gov.uk/company/00000006",
    formats: ["json"],
    datastore: true,
    kind: "key",
    requiresKey: true,
    terms: { url: "https://www.gov.uk/government/publications/companies-house-public-data-licence" },
    history: { url: "https://www.gov.uk/government/publications/companies-house-public-data-licence" },
  },
  {
    id: "opencorporates",
    name: "OpenCorporates company registry",
    what: "Aggregated company records from 140+ jurisdictions with officers and filings, sold as an API.",
    list: "commercial aggregator",
    listUrl: "https://opencorporates.com/",
    accessUrl: "https://api.opencorporates.com/v0.4/companies/search?q=test",
    formats: ["json"],
    datastore: true,
    kind: "key",
    requiresKey: true,
    terms: { url: "https://opencorporates.com/legal/terms" },
    history: { url: "https://opencorporates.com/" },
  },
  {
    id: "vies-vat",
    name: "EU VIES VAT number validation",
    what: "Live validity check and registered name/address for EU VAT numbers, via the European Commission VIES REST API.",
    list: "official register (European Commission)",
    listUrl: "https://ec.europa.eu/taxation_customs/vies/",
    accessUrl: "https://ec.europa.eu/taxation_customs/vies/rest-api/ms/NL/vat/NL000000000B01",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://ec.europa.eu/taxation_customs/vies/" },
    history: { url: "https://ec.europa.eu/taxation_customs/vies/" },
  },
  {
    id: "abn-lookup-au",
    name: "Australian Business Register (ABN Lookup)",
    what: "Australian Business Number records: entity name, status, GST registration and address.",
    list: "official register (Australian Taxation Office)",
    listUrl: "https://abr.business.gov.au/Tools/WebServices",
    accessUrl: "https://abr.business.gov.au/json/AbnDetails.aspx?abn=51824753556",
    formats: ["json", "xml"],
    datastore: false,
    kind: "key",
    requiresKey: true,
    terms: { url: "https://abr.business.gov.au/Tools/WebServices" },
    history: { url: "https://abr.business.gov.au/Tools/WebServices" },
  },
  {
    id: "ofac-sdn",
    name: "US OFAC Specially Designated Nationals list",
    what: "The US Treasury sanctions list: designated persons and entities with programmes, identifiers and aliases.",
    list: "official register (US Treasury OFAC)",
    listUrl: "https://sanctionslistservice.ofac.treas.gov/",
    accessUrl: "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV",
    formats: ["csv", "xml", "json"],
    datastore: false,
    kind: "file",
    terms: { url: "https://ofac.treasury.gov/faqs/topic/1501" },
    history: { url: "https://sanctionslistservice.ofac.treas.gov/" },
  },
  {
    id: "uk-sanctions",
    name: "UK Sanctions List",
    what: "The UK's consolidated sanctions designations with names, regimes, dates and identifiers, published as a spreadsheet.",
    list: "official register (UK FCDO)",
    listUrl: "https://www.gov.uk/government/publications/the-uk-sanctions-list",
    accessUrl: "https://www.gov.uk/government/publications/the-uk-sanctions-list",
    formats: ["ods", "csv"],
    datastore: false,
    kind: "html",
    terms: { url: "https://www.gov.uk/government/publications/the-uk-sanctions-list", grant: /All content is available under the Open Government Licence v3\.0/i },
    history: { url: "https://www.gov.uk/government/publications/the-uk-sanctions-list" },
  },
  {
    id: "worldbank-wdi",
    name: "World Bank World Development Indicators",
    what: "Country-level development time series — GDP, population, health, education, energy — one of the oldest consistent global panels.",
    list: "official statistics (World Bank)",
    listUrl: "https://datacatalog.worldbank.org/search/dataset/0037712",
    accessUrl: "https://api.worldbank.org/v2/country/all/indicator/NY.GDP.MKTP.CD?format=json&per_page=1",
    formats: ["json", "xml", "csv"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://datacatalog.worldbank.org/search/dataset/0037712", grant: /This dataset is licensed under Creative Commons Attribution 4\.0/i },
    history: { url: "https://datacatalog.worldbank.org/search/dataset/0037712" },
  },
  {
    id: "bls-api",
    name: "US Bureau of Labor Statistics API",
    what: "US employment, CPI, wages and productivity time series, one of the reference labour datasets.",
    list: "official statistics (US BLS)",
    listUrl: "https://www.bls.gov/developers/",
    accessUrl: "https://api.bls.gov/publicAPI/v1/timeseries/data/LNS14000000",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.bls.gov/developers/" },
    history: { url: "https://www.bls.gov/developers/" },
  },
  {
    id: "census-api",
    name: "US Census Bureau API",
    what: "US population, housing and economic tables from the decennial census and American Community Survey.",
    list: "official statistics (US Census Bureau)",
    listUrl: "https://www.census.gov/data/developers/data-sets.html",
    accessUrl: "https://api.census.gov/data/2020/dec/pl?get=NAME&for=state:06",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.census.gov/data/developers/about/terms-of-service.html" },
    history: { url: "https://www.census.gov/data/developers/data-sets.html" },
  },
  {
    id: "usgs-quakes",
    name: "USGS earthquake catalogue",
    what: "Instrumental earthquake hypocentres, magnitudes and felt reports worldwide, queryable by time and place.",
    list: "official science agency (USGS)",
    listUrl: "https://earthquake.usgs.gov/earthquakes/search/",
    accessUrl: "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&limit=1",
    formats: ["geojson", "csv", "xml"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://earthquake.usgs.gov/data/comcat/data-availability.php" },
    history: { url: "https://earthquake.usgs.gov/earthquakes/search/" },
  },
  {
    id: "open-meteo",
    name: "Open-Meteo weather API",
    what: "Global forecast and historical weather reanalysis, no key, JSON in one call.",
    list: "first-party API (Open-Meteo)",
    listUrl: "https://open-meteo.com/en/docs",
    accessUrl: "https://api.open-meteo.com/v1/forecast?latitude=52.52&longitude=13.41",
    formats: ["json", "csv"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://open-meteo.com/en/license" },
    history: { url: "https://open-meteo.com/en/docs/historical-weather-api" },
  },
  {
    id: "met-no",
    name: "MET Norway Locationforecast",
    what: "Nordic and global weather forecasts from the Norwegian Meteorological Institute, free with attribution.",
    list: "official meteorological service (MET Norway)",
    listUrl: "https://www.met.no/en/free-meteorological-data",
    accessUrl: "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=59.9&lon=10.7",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.met.no/en/free-meteorological-data" },
    history: { url: "https://www.met.no/en/free-meteorological-data" },
  },
  {
    id: "nws",
    name: "US National Weather Service API",
    what: "US forecasts, alerts and observations in JSON from api.weather.gov.",
    list: "official meteorological service (NOAA/NWS)",
    listUrl: "https://www.weather.gov/documentation/services-web-api",
    accessUrl: "https://api.weather.gov/points/39.7456,-97.0892",
    formats: ["json", "geojson"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.weather.gov/disclaimer", grant: /The information on National Weather Service \(NWS\) Web pages is in the public domain, unless specifically noted otherwise, and may be used without charge for any lawful purpose/i },
    history: { url: "https://www.weather.gov/documentation/services-web-api" },
  },
  {
    id: "who-gho",
    name: "WHO Global Health Observatory",
    what: "WHO's global health indicators — mortality, immunisation, disease burden — via an OData API.",
    list: "official statistics (World Health Organization)",
    listUrl: "https://www.who.int/data/gho/info/gho-odata-api",
    accessUrl: "https://ghoapi.azureedge.net/api/Indicator?$top=1",
    formats: ["json", "odata"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.who.int/about/policies/publishing/copyright" },
    history: { url: "https://www.who.int/data/gho/info/gho-odata-api" },
  },
  {
    id: "openfda",
    name: "openFDA drug and device data",
    what: "US drug adverse events, recalls, labels and device events, queryable in one JSON API.",
    list: "official regulator (US FDA)",
    listUrl: "https://open.fda.gov/apis/",
    accessUrl: "https://api.fda.gov/drug/event.json?limit=1",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://open.fda.gov/license/", grant: /the content, data, documentation, code, and related materials on openFDA is public domain and made available with a Creative Commons CC0 1\.0 Universal dedication/i },
    history: { url: "https://open.fda.gov/apis/" },
  },
  {
    id: "clinicaltrials",
    name: "ClinicalTrials.gov study registry",
    what: "Registered clinical trials worldwide with status, sponsors, interventions and outcomes.",
    list: "official register (US NLM)",
    listUrl: "https://clinicaltrials.gov/data-api/about-api",
    accessUrl: "https://clinicaltrials.gov/api/v2/studies?pageSize=1",
    formats: ["json", "csv"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://clinicaltrials.gov/about-site/terms-conditions" },
    history: { url: "https://clinicaltrials.gov/data-api/about-api" },
  },
  {
    id: "pubmed",
    name: "PubMed E-utilities",
    what: "Biomedical citation and abstract metadata from MEDLINE/PubMed, the reference index for life-science literature.",
    list: "official index (US NLM)",
    listUrl: "https://www.ncbi.nlm.nih.gov/books/NBK25497/",
    accessUrl: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=cancer&retmode=json",
    formats: ["json", "xml"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.ncbi.nlm.nih.gov/home/about/policies/", grant: /Public domain information on the National Library of Medicine \(NLM\) Web pages may be freely distributed and copied\./i },
    history: { url: "https://www.ncbi.nlm.nih.gov/books/NBK25497/" },
  },
  {
    id: "crossref",
    name: "Crossref REST API",
    what: "DOI metadata for 150M+ scholarly works: titles, authors, references, licences and funding.",
    list: "first-party registry (Crossref)",
    listUrl: "https://www.crossref.org/documentation/retrieve-metadata/rest-api/",
    accessUrl: "https://api.crossref.org/works?rows=1",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.crossref.org/terms/" },
    history: { url: "https://www.crossref.org/documentation/retrieve-metadata/rest-api/" },
  },
  {
    id: "openalex",
    name: "OpenAlex scholarly graph",
    what: "Works, authors, institutions, concepts and citation edges as an open bibliographic graph, CC0.",
    list: "first-party API (OurResearch)",
    listUrl: "https://docs.openalex.org/",
    accessUrl: "https://api.openalex.org/works?per-page=1",
    formats: ["json", "csv"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://openalex.org/about" },
    history: { url: "https://docs.openalex.org/" },
  },
  {
    id: "datacite",
    name: "DataCite DOI metadata API",
    what: "DOI metadata for research datasets and software: creators, affiliations, related identifiers.",
    list: "first-party registry (DataCite)",
    listUrl: "https://support.datacite.org/docs/api",
    accessUrl: "https://api.datacite.org/dois?page%5Bsize%5D=1",
    formats: ["json"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://support.datacite.org/docs/api" },
    history: { url: "https://support.datacite.org/docs/api" },
  },
  {
    id: "arxiv",
    name: "arXiv API",
    what: "Preprint metadata and abstracts across physics, maths, computer science and quantitative biology.",
    list: "first-party API (Cornell arXiv)",
    listUrl: "https://info.arxiv.org/help/api/index.html",
    accessUrl: "https://export.arxiv.org/api/query?search_query=all:electron&max_results=1",
    formats: ["atom", "xml"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://info.arxiv.org/help/api/tou.html" },
    history: { url: "https://info.arxiv.org/help/api/index.html" },
  },
  {
    id: "gbif",
    name: "GBIF occurrence and species API",
    what: "Global biodiversity occurrence records and taxonomy aggregated from museum and survey datasets.",
    list: "intergovernmental data network (GBIF)",
    listUrl: "https://techdocs.gbif.org/en/openapi/",
    accessUrl: "https://api.gbif.org/v1/occurrence/search?limit=1",
    formats: ["json", "csv", "parquet"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://www.gbif.org/terms" },
    history: { url: "https://techdocs.gbif.org/en/openapi/" },
  },
  {
    id: "inaturalist",
    name: "iNaturalist observations API",
    what: "Citizen-science species observations with photo, location, observer and identification history.",
    list: "first-party API (iNaturalist)",
    listUrl: "https://api.inaturalist.org/v1/docs/",
    accessUrl: "https://api.inaturalist.org/v1/observations?per_page=1",
    formats: ["json"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://www.inaturalist.org/pages/terms" },
    history: { url: "https://api.inaturalist.org/v1/docs/" },
  },
  {
    id: "worms",
    name: "World Register of Marine Species",
    what: "Authoritative marine species names, synonymy, classification and distribution.",
    list: "official register (WoRMS/VLIZ)",
    listUrl: "https://www.marinespecies.org/rest/",
    accessUrl: "https://www.marinespecies.org/rest/AphiaRecordsByName/Gadus?like=false",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.marinespecies.org/about.php", grant: /This License permits unrestricted use, provided it is cited as requested on the WoRMS webpages/i },
    history: { url: "https://www.marinespecies.org/about.php" },
  },
  {
    id: "ipni",
    name: "International Plant Names Index",
    what: "Nomenclatural registry of plant names with authors, publication and type localities.",
    list: "official register (Kew/ Harvard/ ANBG)",
    listUrl: "https://www.ipni.org/",
    accessUrl: "https://www.ipni.org/api/1/search?q=quercus",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.ipni.org/about" },
    history: { url: "https://www.ipni.org/" },
  },
  {
    id: "musicbrainz",
    name: "MusicBrainz database",
    what: "Open music metadata: artists, releases, recordings, works and relationships, with a full edit history.",
    list: "first-party database (MetaBrainz)",
    listUrl: "https://musicbrainz.org/doc/MusicBrainz_API",
    accessUrl: "https://musicbrainz.org/ws/2/artist?query=beatles&fmt=json",
    formats: ["json", "xml"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://musicbrainz.org/doc/About/Data_License", grant: /The core data of the database is licensed under the CC0, which is effectively placing the data into the Public Domain\./i },
    history: { url: "https://musicbrainz.org/doc/About/Data_License" },
  },
  {
    id: "wikidata",
    name: "Wikidata Query Service",
    what: "The structured knowledge graph behind Wikipedia, queryable with SPARQL, CC0.",
    list: "first-party knowledge base (Wikimedia)",
    listUrl: "https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service",
    accessUrl: "https://query.wikidata.org/sparql?query=SELECT%20%3Fx%20WHERE%20%7B%20wd%3AQ42%20wdt%3AP31%20%3Fx%20%7D%20LIMIT%201&format=json",
    formats: ["json", "csv", "rdf"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.wikidata.org/wiki/Wikidata:Licensing", grant: /released into the public domain under Creative Commons Zero/i },
    history: { url: "https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service" },
  },
  {
    id: "wikipedia",
    name: "Wikipedia REST API",
    what: "Article text, summaries and page metadata from the largest general reference corpus.",
    list: "first-party API (Wikimedia)",
    listUrl: "https://www.mediawiki.org/wiki/API:REST_API",
    accessUrl: "https://en.wikipedia.org/api/rest_v1/page/summary/Base",
    formats: ["json", "html"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://en.wikipedia.org/wiki/Wikipedia:Copyrights", grant: /Everyone already has permission to edit and reuse article text under open content licenses by the authors, as long as their use complies with the licensing terms, gives proper attribution, and licenses any changes under the same terms\./i },
    history: { url: "https://en.wikipedia.org/wiki/Wikipedia:Copyrights" },
  },
  {
    id: "nominatim",
    name: "OpenStreetMap Nominatim geocoder",
    what: "Free geocoding and reverse-geocoding over OpenStreetMap data.",
    list: "first-party service (OpenStreetMap Foundation)",
    listUrl: "https://nominatim.org/release-docs/latest/api/Overview/",
    accessUrl: "https://nominatim.openstreetmap.org/search?q=Berlin&format=json&limit=1",
    formats: ["json", "xml"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://operations.osmfoundation.org/policies/nominatim/", prohibition: /bulk geocoding of larger amounts of data is not encouraged/i },
    history: { url: "https://nominatim.org/release-docs/latest/api/Overview/" },
  },
  {
    id: "ourairports",
    name: "OurAirports airport data",
    what: "Airport, runway and navaid data for the world, released to the public domain as CSV.",
    list: "first-party dataset (OurAirports)",
    listUrl: "https://ourairports.com/data/",
    accessUrl: "https://davidmegginson.github.io/ourairports-data/airports.csv",
    formats: ["csv"],
    datastore: false,
    kind: "file",
    terms: { url: "https://ourairports.com/data/", grant: /All data is released to the Public Domain, and comes with no guarantee of accuracy or fitness for use\./i },
    history: { url: "https://ourairports.com/data/" },
  },
  {
    id: "openflights",
    name: "OpenFlights airports and routes",
    what: "Airport, airline and route tables derived from OpenFlights, a long-running open aviation dataset.",
    list: "first-party dataset (OpenFlights)",
    listUrl: "https://openflights.org/data.html",
    accessUrl: "https://raw.githubusercontent.com/jpatokal/openflights/master/data/airports.dat",
    formats: ["dat"],
    datastore: false,
    kind: "file",
    terms: { url: "https://openflights.org/data.html" },
    history: { url: "https://openflights.org/data.html" },
  },
  {
    id: "legislation-uk",
    name: "legislation.gov.uk API",
    what: "UK statutes and statutory instruments with point-in-time versions and XML/HTML renditions.",
    list: "official register (The National Archives)",
    listUrl: "https://www.legislation.gov.uk/developer",
    accessUrl: "https://www.legislation.gov.uk/ukpga/2010/15/data.xml",
    formats: ["xml", "html"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.legislation.gov.uk/help/data-re-use", grant: /All content is available under the Open Government Licence v3\.0 except where otherwise stated/i },
    history: { url: "https://www.legislation.gov.uk/help/data-re-use" },
  },
  {
    id: "coingecko",
    name: "CoinGecko public API",
    what: "Coin and token reference data with prices, market caps and exchange listings.",
    list: "first-party API (CoinGecko)",
    listUrl: "https://docs.coingecko.com/",
    accessUrl: "https://api.coingecko.com/api/v3/coins/list",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.coingecko.com/en/api_terms" },
    history: { url: "https://docs.coingecko.com/" },
  },
  {
    id: "defillama",
    name: "DefiLlama API",
    what: "DeFi protocol TVL, yields, stablecoin supply and chain metrics, aggregated across chains.",
    list: "first-party API (DefiLlama)",
    listUrl: "https://defillama.com/docs/api",
    accessUrl: "https://api.llama.fi/protocols",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://defillama.com/terms", prohibition: /we grant you a revocable, non-transferable, non-exclusive licence to access and use the Site for personal, non-commercial purposes\./i },
    history: { url: "https://defillama.com/docs/api" },
  },
  {
    id: "binance",
    name: "Binance spot market data API",
    what: "Trade history, klines and order-book snapshots for one of the largest crypto exchanges.",
    list: "first-party API (Binance)",
    listUrl: "https://developers.binance.com/docs/binance-spot-api-docs",
    accessUrl: "https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.binance.com/en/terms" },
    history: { url: "https://developers.binance.com/docs/binance-spot-api-docs" },
  },
  {
    id: "frankfurter",
    name: "Frankfurter exchange-rate API",
    what: "Daily ECB reference exchange rates as a small JSON API, with a long rate history.",
    list: "first-party API (Frankfurter)",
    listUrl: "https://www.frankfurter.app/docs/",
    accessUrl: "https://api.frankfurter.app/latest",
    formats: ["json", "csv"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.frankfurter.app/docs/", grant: /Is the API free for commercial use\? Yes, including in paid products and the reports and exports they produce\./i },
    history: { url: "https://www.frankfurter.app/docs/" },
  },
  {
    id: "ecb-sdw",
    name: "ECB Data Portal API",
    what: "European Central Bank statistical series — exchange rates, interest rates, monetary aggregates — in SDMX.",
    list: "official statistics (European Central Bank)",
    listUrl: "https://data.ecb.europa.eu/help/api/overview",
    accessUrl: "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?format=csvdata&lastNObservations=1",
    formats: ["csv", "sdmx", "json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.ecb.europa.eu/services/using-our-site/html/index.en.html" },
    history: { url: "https://data.ecb.europa.eu/help/api/overview" },
  },
  {
    id: "ourworldindata",
    name: "Our World in Data",
    what: "Long-run global series on health, energy, population, poverty and environment, with chart CSVs.",
    list: "first-party publisher (Global Change Data Lab)",
    listUrl: "https://ourworldindata.org/data",
    accessUrl: "https://ourworldindata.org/grapher/life-expectancy.csv",
    formats: ["csv", "json"],
    datastore: false,
    kind: "file",
    terms: { url: "https://ourworldindata.org/data", grant: /Our charts, articles, and data are licensed under CC BY, unless stated otherwise\./i },
    history: { url: "https://ourworldindata.org/data" },
  },
  {
    id: "openfoodfacts",
    name: "Open Food Facts",
    what: "Crowd-sourced food product database: ingredients, nutrition, labels and barcodes.",
    list: "first-party database (Open Food Facts)",
    listUrl: "https://openfoodfacts.github.io/openfoodfacts-server/api/",
    accessUrl: "https://world.openfoodfacts.org/api/v2/search?page_size=1",
    formats: ["json", "csv"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://world.openfoodfacts.org/terms-of-use", grant: /The Open Food Facts database is available under the Open Database License\./i },
    history: { url: "https://openfoodfacts.github.io/openfoodfacts-server/api/" },
  },
  {
    id: "npm-registry",
    name: "npm registry",
    what: "Package metadata, versions, dependencies and maintainers for the JavaScript ecosystem.",
    list: "first-party registry (npm/GitHub)",
    listUrl: "https://registry.npmjs.org/",
    accessUrl: "https://registry.npmjs.org/react",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://www.npmjs.com/policies/terms" },
    history: { url: "https://registry.npmjs.org/" },
  },
  {
    id: "pypi",
    name: "PyPI JSON API",
    what: "Python package metadata, releases, dependencies and classifiers.",
    list: "first-party registry (Python Software Foundation)",
    listUrl: "https://docs.pypi.org/api/",
    accessUrl: "https://pypi.org/pypi/requests/json",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://pypi.org/policy/terms-of-use/" },
    history: { url: "https://docs.pypi.org/api/" },
  },
  {
    id: "github-api",
    name: "GitHub REST API",
    what: "Repositories, commits, issues, releases and dependency manifests across public GitHub.",
    list: "first-party API (GitHub)",
    listUrl: "https://docs.github.com/en/rest",
    accessUrl: "https://api.github.com/repos/base-buzz/paystage",
    formats: ["json"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://docs.github.com/en/site-policy/github-terms/github-terms-of-service" },
    history: { url: "https://docs.github.com/en/rest" },
  },
  {
    id: "cratesio",
    name: "crates.io API",
    what: "Rust crate metadata, versions, downloads and dependency graph.",
    list: "first-party registry (Rust Foundation)",
    listUrl: "https://crates.io/data-access",
    accessUrl: "https://crates.io/api/v1/crates/serde",
    formats: ["json"],
    datastore: true,
    kind: "api-single",
    terms: { url: "https://crates.io/policies" },
    history: { url: "https://crates.io/data-access" },
  },
  {
    id: "huggingface",
    name: "Hugging Face Hub API",
    what: "Model and dataset cards, files, licences and download counts for the open model ecosystem.",
    list: "first-party API (Hugging Face)",
    listUrl: "https://huggingface.co/docs/hub/api",
    accessUrl: "https://huggingface.co/api/models?limit=1",
    formats: ["json"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://huggingface.co/terms-of-service" },
    history: { url: "https://huggingface.co/docs/hub/api" },
  },
  {
    id: "stackexchange",
    name: "Stack Exchange API",
    what: "Questions, answers, tags and user reputation from Stack Overflow and the Stack Exchange network.",
    list: "first-party API (Stack Exchange)",
    listUrl: "https://api.stackexchange.com/docs",
    accessUrl: "https://api.stackexchange.com/2.3/questions?site=stackoverflow&pagesize=1",
    formats: ["json"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://stackoverflow.com/help/licensing", grant: /user contributed content on the Network is licensed under CC BY-SA/i },
    history: { url: "https://api.stackexchange.com/docs" },
  },
  {
    id: "uspto-bulk",
    name: "USPTO open data (patent publications)",
    what: "US patent application and grant bibliographic data, published in bulk by the USPTO.",
    list: "official register (USPTO)",
    listUrl: "https://developer.uspto.gov/",
    accessUrl: "https://developer.uspto.gov/ibd-api/v1/application/publications?publicationFromDate=2020-01-01",
    formats: ["json", "xml"],
    datastore: true,
    kind: "api-paged",
    terms: { url: "https://www.uspto.gov/terms-use-uspto-websites", grant: /most government-produced materials appearing on this website are not subject to copyright restrictions within the United States and are therefore in the public domain/i },
    history: { url: "https://developer.uspto.gov/" },
  },
  {
    id: "epo-ops",
    name: "EPO Open Patent Services",
    what: "European Patent Office bibliographic, family and legal-status data for worldwide patents.",
    list: "official register (European Patent Office)",
    listUrl: "https://www.epo.org/en/searching-for-patents/data/web-services/ops",
    accessUrl: "https://ops.epo.org/3.2/rest-services/published-data/search?q=ti%3Dplastic",
    formats: ["json", "xml"],
    datastore: true,
    kind: "key",
    requiresKey: true,
    terms: { url: "https://www.epo.org/en/legal/terms-of-use" },
    history: { url: "https://www.epo.org/en/searching-for-patents/data/web-services/ops" },
  },
]);

/* ── publisher scope: a buyer market, not a subjective quality call ─────── */

const SUB_NATIONAL = /\bcouncil\b|comhairle|ceantar|\bborough\b/i;

/**
 * Who publishes the data, not how good it is. A single local authority's own operations have a
 * buyer set of roughly one council; a national or international register has a market. The rule is
 * mechanical so two runs agree, and the note states the residual risk (a national dataset
 * published by a council is labelled sub-national).
 */
export function publisherScope(org) {
  return SUB_NATIONAL.test(clean(org ?? "")) ? "sub-national" : "national";
}

/* ── CKAN discovery ─────────────────────────────────────────────────────── */

/** The two catalogues whose CKAN API answers without a key from this network. */
export const CKAN_CATALOGUES = Object.freeze([
  { base: "https://catalogue.data.govt.nz", host: "data.govt.nz", country: "New Zealand" },
  { base: "https://data.gov.ie", host: "data.gov.ie", country: "Ireland" },
]);

/** Theme queries, so the 60 fresh rows are subjects an agent could sell, not 60 council parks. */
export const CKAN_THEMES = Object.freeze([
  "company", "business", "finance", "health", "transport", "energy", "environment", "procurement",
  "statistics", "population", "housing", "education", "tourism", "agriculture", "water", "employment",
]);

/** Deterministic stratification: best score first, then age, then id, at most `perOrg` per org. */
export function stratify(candidates, limit, perOrg = 2) {
  const seen = new Map();
  const sorted = [...candidates].sort(
    (a, b) =>
      (b.prescore ?? 0) - (a.prescore ?? 0) ||
      (a.ageDays ?? 99999) - (b.ageDays ?? 99999) ||
      String(a.id).localeCompare(String(b.id)),
  );
  const out = [];
  for (const candidate of sorted) {
    const key = candidate.org ?? candidate.id;
    const count = seen.get(key) ?? 0;
    if (count >= perOrg) continue;
    seen.set(key, count + 1);
    out.push(candidate);
    if (out.length >= limit) break;
  }
  return out;
}

/** Days between a CKAN `metadata_modified` timestamp and the run date. */
export function ageInDays(iso, now = Date.now()) {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return null;
  return Math.max(0, Math.round((now - then) / 86_400_000));
}
