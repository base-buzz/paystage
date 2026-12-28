/**
 * `POST /v1/screen` — screen a name against the committed sanctions index.
 *
 * **The answer is the evidence.** A hit names the list, that list's version, the source URL and
 * SHA-256, and the timestamp the index was built; every one of those values is read from
 * `docs/state/sanctions/manifest.json`, never typed here. A clean answer names the versions that
 * were checked, so "no-match" cannot be confused with "we screened nothing".
 *
 * **A failure to screen is not a clean answer.** A missing or unreadable index, a manifest with a
 * declared gap, or an index and manifest that disagree answer `503 screen_index_unavailable` with
 * the reason. `no-match` is only returned after every source in the manifest was read.
 *
 * Matching normalises case, punctuation, diacritics and whitespace, then compares the record's
 * `name` and every one of its `aliases`. Exact normalised matches are returned as the `exact` band;
 * only when there is no exact match does a conservative token-containment fuzzy band run. Every
 * match says which field matched (`name` or `alias`) and which string matched.
 */

import { Hono } from "hono";
import { PROBLEMS } from "../problem.js";
import NOT_INCLUDED_SANCTIONS from "../../../../docs/state/sanctions/not-included.json";

/** One identifier object a record may carry. The committed index carries none today (#2054). */
export interface SanctionsIdentifier {
  type: string;
  value: string;
}

/** One `records[]` entry of `docs/state/sanctions/index.json`. */
export interface SanctionsRecord {
  id: string;
  name: string;
  aliases: string[];
  list: string;
  listVersion: string;
  sourceDate: string;
  sourceSha256: string;
  kind?: string;
  /**
   * Optional identifier field. The committed index built by `scripts/build-sanctions-index.mjs`
   * does not emit it; `/v1/screen/entity` compares it when present so the exact-identifier path
   * is real rather than a placeholder. The response says whether any records carried identifiers.
   */
  identifiers?: SanctionsIdentifier[];
}

/** The part of `index.json` this route reads. */
export interface SanctionsIndex {
  schemaVersion: number;
  lists: Record<string, unknown>;
  records: SanctionsRecord[];
}

/** One `sources{}` entry of `docs/state/sanctions/manifest.json`. */
export interface SanctionsSource {
  id: string;
  label: string;
  url: string;
  status: string;
  sha256: string | null;
  date: string | null;
  sourceDate: string | null;
  listVersion: string | null;
  records: number;
}

/** The part of `manifest.json` this route reads. */
export interface SanctionsManifest {
  schemaVersion: number;
  generator: string;
  mode: string;
  /** When the index was built. Added by the builder in #806 so a screen can name its snapshot. */
  builtAt?: string;
  sources: Record<string, SanctionsSource>;
  gaps: Array<{ source: string; url: string; error: string }>;
  index: { path: string; sha256: string; records: number };
}

export interface ScreenData {
  index: SanctionsIndex | null;
  manifest: SanctionsManifest | null;
  /** Why the data could not be read; used verbatim in the 503. */
  unavailable?: string;
}

/** Test/deployment seam: the committed files by default, a fixture in a test. */
export interface ScreenSource {
  load(): Promise<ScreenData>;
}

export interface ScreenRouteOptions {
  source?: ScreenSource;
}

export type MatchBand = "exact" | "fuzzy";

export interface SanctionsMatch {
  list: string;
  listLabel: string;
  listVersion: string;
  sourceUrl: string;
  sourceSha256: string;
  indexBuiltAt: string;
  recordId: string;
  name: string;
  matchedOn: "name" | "alias";
  /** The exact `name` or alias string that matched, after the record's own spelling. */
  matchedValue: string;
  band: MatchBand;
  score: number;
}

const MAX_NAME_LENGTH = 200;
const MAX_MATCHES = 10;
/** Two whole token sets in either direction, at least this similar, are the fuzzy band. */
const FUZZY_MIN_SCORE = 0.8;

/**
 * Case, punctuation, diacritics and whitespace are not identity. Apostrophes are removed rather
 * than turned into a space so `al-Nu'aymi` and `al-Nuaymi` normalise alike; every other
 * non-alphanumeric character becomes a token separator.
 */
export function normalizeName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokens(value: string): string[] {
  return value.split(" ").filter((token) => token.length > 0);
}

/**
 * Sørensen–Dice over distinct tokens, but only when one token set contains the other and both
 * sides carry at least two tokens. That keeps "vladimir putin" a labelled fuzzy hit for
 * "Vladimir Vladimirovich Putin" while a one-word query cannot lightly claim a long name.
 */
export function fuzzyScore(query: string, candidate: string): number {
  const q = [...new Set(tokens(query))];
  const c = [...new Set(tokens(candidate))];
  if (q.length < 2 || c.length < 2) return 0;
  const shared = q.filter((token) => c.includes(token)).length;
  const allQuery = shared === q.length;
  const allCandidate = shared === c.length;
  if (!allQuery && !allCandidate) return 0;
  const dice = (2 * shared) / (q.length + c.length);
  if (dice < FUZZY_MIN_SCORE) return 0;
  return Math.round(dice * 10_000) / 10_000;
}

/**
 * One record with its normalised name and aliases computed once. A screen scans 32k records and
 * roughly 300k alias strings; normalising them per request made every call pay the whole index.
 */
interface PreparedIdentifier {
  type: string;
  value: string;
  typeNormalised: string;
  valueNormalised: string;
}

interface PreparedRecord {
  record: SanctionsRecord;
  nameNormalised: string;
  aliases: Array<{ value: string; normalised: string }>;
  identifiers: PreparedIdentifier[];
}

/**
 * Identifier equality is case-insensitive after trimming and collapsing whitespace. Punctuation is
 * kept, so `AB-123` and `AB123` stay different identifiers instead of being guessed equal.
 */
export function normaliseIdentifierType(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function normaliseIdentifierValue(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function prepareRecords(records: SanctionsRecord[]): PreparedRecord[] {
  return records.map((record) => ({
    record,
    nameNormalised: normalizeName(record.name),
    aliases: record.aliases.map((alias) => ({ value: alias, normalised: normalizeName(alias) })),
    identifiers: (record.identifiers ?? []).map((identifier) => ({
      type: identifier.type,
      value: identifier.value,
      typeNormalised: normaliseIdentifierType(identifier.type),
      valueNormalised: normaliseIdentifierValue(identifier.value),
    })),
  }));
}

/**
 * One record's best match: a `name` match is preferred to an alias match at the same band, and an
 * exact match at either field wins over every fuzzy candidate.
 */
function bestMatch(
  prepared: PreparedRecord,
  query: string,
): { matchedOn: "name" | "alias"; matchedValue: string; band: MatchBand; score: number } | null {
  const { record } = prepared;
  if (prepared.nameNormalised === query) {
    return { matchedOn: "name", matchedValue: record.name, band: "exact", score: 1 };
  }
  for (const alias of prepared.aliases) {
    if (alias.normalised === query) {
      return { matchedOn: "alias", matchedValue: alias.value, band: "exact", score: 1 };
    }
  }

  let best: { matchedOn: "name" | "alias"; matchedValue: string; band: MatchBand; score: number } | null = null;
  const consider = (matchedOn: "name" | "alias", matchedValue: string, normalised: string) => {
    const score = fuzzyScore(query, normalised);
    if (score === 0) return;
    if (
      best === null ||
      score > best.score ||
      (score === best.score && matchedOn === "name" && best.matchedOn === "alias")
    ) {
      best = { matchedOn, matchedValue, band: "fuzzy", score };
    }
  };
  consider("name", record.name, prepared.nameNormalised);
  for (const alias of prepared.aliases) consider("alias", alias.value, alias.normalised);
  return best;
}

function compareMatches(a: SanctionsMatch, b: SanctionsMatch): number {
  if (a.score !== b.score) return b.score - a.score;
  if (a.list !== b.list) return a.list < b.list ? -1 : 1;
  if (a.recordId !== b.recordId) return a.recordId < b.recordId ? -1 : 1;
  if (a.matchedOn !== b.matchedOn) return a.matchedOn < b.matchedOn ? -1 : 1;
  return a.matchedValue < b.matchedValue ? -1 : a.matchedValue > b.matchedValue ? 1 : 0;
}

/**
 * The versions that were actually checked, straight from the manifest. A source with no
 * `listVersion` is a gap, and a gap must fail the screen rather than shrink the answer.
 */
export function versionsChecked(manifest: SanctionsManifest): Record<string, string> {
  const versions: Record<string, string> = {};
  for (const [id, source] of Object.entries(manifest.sources)) {
    if (source.listVersion !== null) versions[id] = source.listVersion;
  }
  return versions;
}

/**
 * The reason this deployment cannot answer, or `null` when it can. Checked before a single name is
 * compared, so a broken index can never reach the resolver and become `no-match`.
 */
export function screenUnavailable(data: ScreenData): string | null {
  const { index, manifest } = data;
  if (data.unavailable !== undefined) return data.unavailable;
  if (index === null) return "docs/state/sanctions/index.json is missing or unreadable";
  if (manifest === null) return "docs/state/sanctions/manifest.json is missing or unreadable";
  if (!Array.isArray(index.records)) return "docs/state/sanctions/index.json has no records array";
  if (manifest.index === undefined || manifest.index === null) {
    return "docs/state/sanctions/manifest.json has no index block";
  }
  if (manifest.index.records !== index.records.length) {
    return `docs/state/sanctions/manifest.json indexes ${manifest.index.records} records but index.json holds ${index.records.length}`;
  }
  if (Array.isArray(manifest.gaps) && manifest.gaps.length > 0) {
    return `docs/state/sanctions/manifest.json declares ${manifest.gaps.length} source gap(s): ${manifest.gaps
      .map((gap) => gap.source)
      .join(", ")}`;
  }
  for (const [id, source] of Object.entries(manifest.sources)) {
    if (source.status !== "ok" || source.listVersion === null || source.sha256 === null || source.url === "") {
      return `docs/state/sanctions/manifest.json source ${id} is not screening-ready (status ${source.status})`;
    }
  }
  if (typeof manifest.builtAt !== "string" || manifest.builtAt.length === 0) {
    return "docs/state/sanctions/manifest.json has no builtAt timestamp";
  }
  // Every list an index record belongs to must be attributable to a manifest source, or a clean
  // answer would silently skip records from a list the manifest does not describe.
  for (const record of index.records) {
    if (manifest.sources[record.list] === undefined) {
      return `index record ${record.id} names list ${record.list}, which has no manifest source`;
    }
  }
  return null;
}

/**
 * The committed files. Loaded on first screen, not at module import, so a process that never
 * screens a name does not carry the 10 MB index; the import failure is the missing-index case.
 */
export const committedScreenSource: ScreenSource = {
  async load(): Promise<ScreenData> {
    try {
      const [indexModule, manifestModule] = await Promise.all([
        import("../../../../docs/state/sanctions/index.json"),
        import("../../../../docs/state/sanctions/manifest.json"),
      ]);
      return {
        index: indexModule.default as unknown as SanctionsIndex,
        manifest: manifestModule.default as unknown as SanctionsManifest,
      };
    } catch (error) {
      return {
        index: null,
        manifest: null,
        unavailable: `the committed sanctions index could not be read: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
  },
};

function requestIdOf(c: { req: { header: (name: string) => string | undefined } }): string | undefined {
  return c.req.header("x-paystage-request-id") ?? undefined;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* #2054 — POST /v1/screen/entity                                                                                */
/* ------------------------------------------------------------------------------------------------------------ */

export type EntityInclude = "sanctions" | "dockets" | "offshore";
export const ENTITY_INCLUDES: readonly EntityInclude[] = ["sanctions", "dockets", "offshore"];
const ENTITY_INCLUDE_SET = new Set<string>(ENTITY_INCLUDES);
const MAX_ENTITY_IDENTIFIERS = 25;
const MAX_IDENTIFIER_TYPE = 40;
const MAX_IDENTIFIER_VALUE = 200;
const MAX_JURISDICTION_LENGTH = 64;
/** Cap per basis, like `/v1/screen`'s 10-record cap. Extras are counted but not returned. */
const MAX_ENTITY_HITS = MAX_MATCHES;

export interface EntityIdentifier {
  type: string;
  value: string;
}

export interface EntityQuery {
  name: string;
  normalisedName: string;
  identifiers: EntityIdentifier[];
  jurisdiction: string | null;
  include: EntityInclude[];
}

export type EntityQueryParse =
  | { ok: true; query: EntityQuery }
  | { ok: false; error: "name_required" }
  | { ok: false; error: "invalid"; reason: string; field: string };

/**
 * The date this repository last read the registry and docket licence pages cited by this route.
 * It is a review date, not a clock: the response is deterministic and every date a buyer checks is
 * the date of the captured source, never "today".
 */
export const ENTITY_SOURCES_REVIEWED = "2026-12-26";

/**
 * No CC0-licensed court-docket index is available to this Worker (2026-12-26).
 *
 * The two sources a reader would expect are both **Public Domain Mark 1.0**, not CC0 1.0:
 *  - archive.org `federal-court-dockets`: item metadata `licenseurl` is PDM
 *    (https://archive.org/metadata/federal-court-dockets, read 2026-12-26), >350M docket entries
 *    in >13M federal cases since 2013, dockets only, no document text;
 *  - CourtListener bulk data: the Free Law Project wiki says its bulk files are "free of known
 *    copyright restrictions" with the Public Domain Mark
 *    (https://wiki.free.law/c/courtlistener/help/api/bulk-data/bulk-legal-data, read 2026-12-26);
 *    its search API answered HTTP 401 without an account token on the same date.
 *
 * The row's "CC0 dockets only" rule therefore admits neither source. The route emits `count: null`
 * and names the gap instead of guessing a count from a licence that is not CC0.
 */
export const ENTITY_DOCKET_SOURCE = {
  source: "U.S. Federal Court Dockets (archive.org federal-court-dockets)",
  sourceUrl: "https://archive.org/details/federal-court-dockets",
  status: "gap",
  datasetAdded: "2024-04-28",
  coverage:
    "docket entries only, no document text; the item description states more than 350 million docket entries filed since 2013 in more than 13 million federal court cases",
  licence: "Public Domain Mark 1.0 (archive.org item metadata; not CC0)",
  licenceUrl: "https://creativecommons.org/publicdomain/mark/1.0/",
  dateRead: ENTITY_SOURCES_REVIEWED,
  note:
    "No per-name docket index is built into this deployment. The archive.org federal-court-dockets item is not CC0: its metadata names the Public Domain Mark 1.0. CourtListener's bulk dockets are also Public Domain Mark 1.0, and its search API needs an account token (HTTP 401 without one on 2026-12-26). Under the 'CC0 dockets only' rule no docket count is emitted; this is a gap, not a zero count.",
  alternatives: [
    {
      source: "CourtListener bulk data (Free Law Project)",
      sourceUrl: "https://wiki.free.law/c/courtlistener/help/api/bulk-data/bulk-legal-data",
      licence: "Public Domain Mark 1.0 (not CC0)",
      dateRead: ENTITY_SOURCES_REVIEWED,
      note:
        "The bulk files are 'free of known copyright restrictions' under the Public Domain Mark; the 2026-09-30 dockets export is about 5.1 GB compressed and is not built into a queryable index here.",
    },
    {
      source: "CourtListener search API",
      sourceUrl: "https://www.courtlistener.com/api/rest/v4/search/",
      licence: "CourtListener terms apply",
      dateRead: ENTITY_SOURCES_REVIEWED,
      note: "Answered HTTP 401 authentication_credentials_not_provided without an account token on 2026-12-26; no search was run.",
    },
  ],
} as const;

interface OfficialRegistry {
  registry: string;
  source: string;
  note?: string;
  url(name: string): string;
}

const OFFICIAL_REGISTRIES: Record<string, OfficialRegistry> = {
  gb: {
    registry: "UK Companies House",
    source: "https://www.gov.uk/government/organisations/companies-house",
    url: (name) =>
      `https://find-and-update.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(name)}`,
  },
  nz: {
    registry: "New Zealand Companies Register",
    source: "https://www.companiesoffice.govt.nz/",
    url: (name) =>
      `https://app.companiesoffice.govt.nz/companies/app/ui/pages/companies/search?q=${encodeURIComponent(name)}`,
  },
  au: {
    registry: "Australian Business Register (ABN Lookup)",
    source: "https://abr.business.gov.au/",
    url: (name) => `https://abr.business.gov.au/Search/ResultsActive?SearchText=${encodeURIComponent(name)}`,
  },
  us: {
    registry: "US SEC EDGAR company search",
    source: "https://www.sec.gov/edgar/search/",
    note:
      "The United States has no single national company registry; SEC EDGAR covers public reporting companies only.",
    url: (name) =>
      `https://www.sec.gov/cgi-bin/browse-edgar?company=${encodeURIComponent(name)}&CIK=&type=&dateb=&owner=include&count=40&action=getcompany`,
  },
};

const JURISDICTION_CODES: Record<string, string> = {
  us: "us", usa: "us", "united states": "us", "united states of america": "us",
  gb: "gb", uk: "gb", "united kingdom": "gb", "great britain": "gb",
  nz: "nz", "new zealand": "nz",
  au: "au", australia: "au",
  pa: "pa", panama: "pa",
  ky: "ky", "cayman islands": "ky",
  vg: "vg", "british virgin islands": "vg",
  bz: "bz", belize: "bz",
  bm: "bm", bermuda: "bm",
  je: "je", jersey: "je",
  gg: "gg", guernsey: "gg",
  im: "im", "isle of man": "im",
  lu: "lu", luxembourg: "lu",
  ch: "ch", switzerland: "ch",
  nl: "nl", netherlands: "nl",
  de: "de", germany: "de",
  fr: "fr", france: "fr",
  ie: "ie", ireland: "ie",
  sg: "sg", singapore: "sg",
  hk: "hk", "hong kong": "hk",
  cy: "cy", cyprus: "cy",
  mt: "mt", malta: "mt",
};

const OPEN_CORPORATES = {
  registry: "OpenCorporates",
  source: "https://opencorporates.com/",
  terms: "https://opencorporates.com/terms-of-use-2/",
} as const;

const ICIJ_OFFSHORE = {
  registry: "ICIJ Offshore Leaks Database",
  source: "https://offshoreleaks.icij.org/pages/about",
  note:
    "ICIJ's database combines leaked offshore records; it is not a corporate registry, so a search result is a lead, not a registration.",
} as const;

export const ENTITY_SCREEN_CAVEATS = [
  "A name match is not an identification. A similar or identical name can belong to a different person or entity; compare identifiers, addresses, dates and the primary-source records before acting.",
  "A sanctions-list hit is a listed name, not a finding of wrongdoing. The lists publish designations; only a competent authority or court can determine legal status.",
  "An active-docket count is a count of cases in the captured source, not a legal conclusion. No count is emitted when no CC0-licensed docket index is available; no count was fabricated.",
  "No numeric risk score is computed, emitted or implied. `confidence` and `confidenceBasis` describe string similarity or exact identifier equality only; they are not a risk assessment.",
  "The committed sanctions index records carry no identifier field (passport, registration, tax, LEI, IMO or similar). Supplied identifiers are echoed and only matched when a record carries an `identifiers` array; see `identifier_matching`.",
  "The UN Security Council Consolidated List is not in the committed index. Its Terms of Use restrict use to personal, non-commercial purposes and prohibit redistribution; see `sanctions_hit.listsNotChecked`. A clean result here is not a clean UN result.",
  "Offshore-registry entries are search links, not scraped data and not results. Open them to see what the registry returns; this API makes no claim about any link's results.",
  "Sanctions lists and registries change. Check the list versions, source URLs and dates in this response, and re-screen against a fresher snapshot before relying on it. This is not legal advice.",
] as const;

interface NotIncludedList {
  id: string;
  label: string;
  status: string;
  source?: string;
  page?: string;
  licence?: string;
  licenceUrl?: string;
  reason: string;
  dateRead: string;
  observed?: { dateGenerated?: string; records?: number; bytes?: number; sha256?: string };
}

const NOT_INCLUDED = NOT_INCLUDED_SANCTIONS as unknown as {
  schemaVersion: number;
  reviewedAt: string;
  lists: NotIncludedList[];
};

/** The lists a screen is expected to cover from the committed index. UN is a declared gap. */
const REQUIRED_INDEX_LIST_IDS = ["ofac-sdn", "eu-consolidated", "uk-sanctions-list"] as const;
const REQUIRED_SANCTIONS_LISTS: readonly { id: string; label: string }[] = [
  { id: "ofac-sdn", label: "OFAC SDN" },
  { id: "un-consolidated", label: "UN Security Council Consolidated List" },
  { id: "uk-sanctions-list", label: "UK Sanctions List" },
  { id: "eu-consolidated", label: "EU Consolidated List" },
];

function invalidQuery(reason: string, field: string): EntityQueryParse {
  return { ok: false, error: "invalid", reason, field };
}

/**
 * Parse and validate the entity body. Missing/empty `name` and a non-object body are
 * `name_required`; every other shape error names its field.
 */
export function parseEntityQuery(body: unknown): EntityQueryParse {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "name_required" };
  }
  const raw = body as Record<string, unknown>;
  const rawName = raw.name;
  if (rawName === undefined) return { ok: false, error: "name_required" };
  if (typeof rawName !== "string") return invalidQuery("`name` must be a string.", "name");
  const name = rawName.trim();
  if (name.length === 0) return { ok: false, error: "name_required" };
  if (name.length > MAX_NAME_LENGTH) {
    return invalidQuery(`\`name\` is ${name.length} characters; this route accepts up to ${MAX_NAME_LENGTH}.`, "name");
  }
  const normalisedName = normalizeName(name);
  if (normalisedName.length === 0) {
    return invalidQuery("`name` has no letters or digits to screen.", "name");
  }

  let identifiers: EntityIdentifier[] = [];
  if (raw.identifiers !== undefined) {
    if (!Array.isArray(raw.identifiers)) {
      return invalidQuery("`identifiers` must be an array of {type,value} objects.", "identifiers");
    }
    if (raw.identifiers.length > MAX_ENTITY_IDENTIFIERS) {
      return invalidQuery(
        `\`identifiers\` has ${raw.identifiers.length} entries; this route accepts up to ${MAX_ENTITY_IDENTIFIERS}.`,
        "identifiers",
      );
    }
    identifiers = [];
    for (let i = 0; i < raw.identifiers.length; i += 1) {
      const item: unknown = raw.identifiers[i];
      if (item === null || typeof item !== "object" || Array.isArray(item)) {
        return invalidQuery(`\`identifiers[${i}]\` must be an object with string \`type\` and \`value\`.`, `identifiers[${i}]`);
      }
      const candidate = item as Record<string, unknown>;
      if (typeof candidate.type !== "string" || typeof candidate.value !== "string") {
        return invalidQuery(`\`identifiers[${i}]\` must have string \`type\` and \`value\`.`, `identifiers[${i}]`);
      }
      const type = candidate.type.trim();
      const value = candidate.value.trim();
      if (type.length === 0 || type.length > MAX_IDENTIFIER_TYPE) {
        return invalidQuery(
          `\`identifiers[${i}].type\` must be 1–${MAX_IDENTIFIER_TYPE} characters.`,
          `identifiers[${i}].type`,
        );
      }
      if (value.length === 0 || value.length > MAX_IDENTIFIER_VALUE) {
        return invalidQuery(
          `\`identifiers[${i}].value\` must be 1–${MAX_IDENTIFIER_VALUE} characters.`,
          `identifiers[${i}].value`,
        );
      }
      identifiers.push({ type, value });
    }
  }

  let jurisdiction: string | null = null;
  if (raw.jurisdiction !== undefined && raw.jurisdiction !== null) {
    if (typeof raw.jurisdiction !== "string") {
      return invalidQuery("`jurisdiction` must be a string (for example `GB`, `NZ` or `Panama`).", "jurisdiction");
    }
    const trimmed = raw.jurisdiction.trim();
    if (trimmed.length > MAX_JURISDICTION_LENGTH) {
      return invalidQuery(
        `\`jurisdiction\` is ${trimmed.length} characters; this route accepts up to ${MAX_JURISDICTION_LENGTH}.`,
        "jurisdiction",
      );
    }
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
      return invalidQuery("`jurisdiction` contains control characters.", "jurisdiction");
    }
    jurisdiction = trimmed.length > 0 ? trimmed : null;
  }

  let include: EntityInclude[] = [...ENTITY_INCLUDES];
  if (raw.include !== undefined) {
    if (!Array.isArray(raw.include)) {
      return invalidQuery("`include` must be an array containing one or more of `sanctions`, `dockets`, `offshore`.", "include");
    }
    if (raw.include.length === 0) {
      return invalidQuery("`include` must contain at least one of `sanctions`, `dockets`, `offshore`.", "include");
    }
    if (raw.include.length > ENTITY_INCLUDES.length) {
      return invalidQuery("`include` has more entries than the three values it accepts.", "include");
    }
    const seen = new Set<EntityInclude>();
    const values: EntityInclude[] = [];
    for (let i = 0; i < raw.include.length; i += 1) {
      const item: unknown = raw.include[i];
      if (typeof item !== "string" || !ENTITY_INCLUDE_SET.has(item)) {
        return invalidQuery(
          `\`include[${i}]\` must be one of "sanctions", "dockets", "offshore".`,
          "include",
        );
      }
      const value = item as EntityInclude;
      if (!seen.has(value)) {
        seen.add(value);
        values.push(value);
      }
    }
    include = values;
  }

  return {
    ok: true,
    query: { name, normalisedName, identifiers, jurisdiction, include },
  };
}

function jurisdictionCode(value: string | null): string | null {
  if (value === null) return null;
  const key = value.trim().toLowerCase().replace(/\s+/g, " ");
  const mapped = JURISDICTION_CODES[key];
  if (mapped !== undefined) return mapped;
  if (/^[a-z]{2}$/.test(key)) return key;
  return null;
}

interface OffshoreLink {
  registry: string;
  url: string;
  source: string;
  date: string;
  note?: string;
}

interface OffshoreResult {
  links: OffshoreLink[];
  notes: string[];
}

function entityOffshoreLinks(query: EntityQuery): OffshoreResult {
  const links: OffshoreLink[] = [];
  const notes: string[] = [];
  const code = jurisdictionCode(query.jurisdiction);
  const official = code !== undefined && code !== null ? OFFICIAL_REGISTRIES[code] : undefined;
  if (official !== undefined) {
    links.push({
      registry: official.registry,
      url: official.url(query.name),
      source: official.source,
      date: ENTITY_SOURCES_REVIEWED,
      ...(official.note !== undefined ? { note: official.note } : {}),
    });
  } else if (query.jurisdiction !== null) {
    notes.push(
      `No official registry search URL is mapped for jurisdiction "${query.jurisdiction}"; OpenCorporates and ICIJ links are provided instead.`,
    );
  }
  links.push({
    registry: OPEN_CORPORATES.registry,
    url: `https://opencorporates.com/companies?q=${encodeURIComponent(query.name)}${
      code !== null ? `&jurisdiction_code=${encodeURIComponent(code)}` : ""
    }`,
    source: OPEN_CORPORATES.source,
    date: ENTITY_SOURCES_REVIEWED,
  });
  links.push({
    registry: ICIJ_OFFSHORE.registry,
    url: `https://offshoreleaks.icij.org/search?q=${encodeURIComponent(query.name)}`,
    source: ICIJ_OFFSHORE.source,
    date: ENTITY_SOURCES_REVIEWED,
    note: ICIJ_OFFSHORE.note,
  });
  return { links, notes };
}

interface EntitySanctionsHit {
  list: string;
  listLabel: string;
  source: string;
  date: string;
  listVersion: string;
  sourceSha256: string;
  indexBuiltAt: string;
  recordId: string;
  name: string;
  matchedName: string | null;
  matchedOn: "name" | "alias" | "identifier";
  matchType: "exact" | "name";
  matchBand: "exact" | "fuzzy" | null;
  confidence: number;
  confidenceBasis:
    | "exact_identifier"
    | "exact_normalised_name"
    | "exact_normalised_alias"
    | "fuzzy_token_containment";
  matchedIdentifier: SanctionsIdentifier | null;
  identifiers: SanctionsIdentifier[];
  kind: string;
}

interface HitMatch {
  matchedName: string | null;
  matchedOn: "name" | "alias" | "identifier";
  matchType: "exact" | "name";
  matchBand: "exact" | "fuzzy" | null;
  confidence: number;
  confidenceBasis: EntitySanctionsHit["confidenceBasis"];
  matchedIdentifier: SanctionsIdentifier | null;
}

function makeEntityHit(
  source: SanctionsSource,
  manifest: SanctionsManifest,
  record: SanctionsRecord,
  match: HitMatch,
): EntitySanctionsHit {
  return {
    list: record.list,
    listLabel: source.label,
    source: source.url,
    date: record.sourceDate,
    listVersion: record.listVersion,
    sourceSha256: record.sourceSha256,
    indexBuiltAt: manifest.builtAt as string,
    recordId: record.id,
    name: record.name,
    matchedName: match.matchedName,
    matchedOn: match.matchedOn,
    matchType: match.matchType,
    matchBand: match.matchBand,
    confidence: match.confidence,
    confidenceBasis: match.confidenceBasis,
    matchedIdentifier: match.matchedIdentifier,
    identifiers: record.identifiers ?? [],
    kind: record.kind ?? "unknown",
  };
}

function compareEntityHits(a: EntitySanctionsHit, b: EntitySanctionsHit): number {
  if (a.matchType !== b.matchType) return a.matchType === "exact" ? -1 : 1;
  if (a.confidence !== b.confidence) return b.confidence - a.confidence;
  if (a.list !== b.list) return a.list < b.list ? -1 : 1;
  if (a.recordId !== b.recordId) return a.recordId < b.recordId ? -1 : 1;
  if (a.matchedOn !== b.matchedOn) return a.matchedOn < b.matchedOn ? -1 : 1;
  return (a.matchedName ?? "") < (b.matchedName ?? "") ? -1 : (a.matchedName ?? "") > (b.matchedName ?? "") ? 1 : 0;
}

function entityProvenance(
  manifest: SanctionsManifest | null,
  listsNotChecked: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const provenance: Array<Record<string, unknown>> = [];
  const sanctionFields = ["sanctions_hit", "identifier_matches", "name_matches"];
  if (manifest !== null) {
    const builtAt = manifest.builtAt ?? "";
    for (const [id, source] of Object.entries(manifest.sources)) {
      provenance.push({
        fields: sanctionFields,
        source: source.label,
        sourceId: id,
        url: source.url,
        date: source.sourceDate ?? source.date,
        dateRead: builtAt,
        listVersion: source.listVersion,
        sha256: source.sha256,
        status: source.status,
      });
    }
    provenance.push({
      fields: sanctionFields,
      source: "Committed sanctions manifest",
      url: "https://raw.githubusercontent.com/base-buzz/paystage/main/docs/state/sanctions/manifest.json",
      date: builtAt.slice(0, 10),
      dateRead: builtAt,
      note: "The manifest's builtAt and each source's URL, date, listVersion and sha256 are returned in sanctions_hit.",
    });
    provenance.push({
      fields: sanctionFields,
      source: "Committed sanctions index",
      url: "https://raw.githubusercontent.com/base-buzz/paystage/main/docs/state/sanctions/index.json",
      date: builtAt.slice(0, 10),
      dateRead: builtAt,
      sha256: manifest.index.sha256,
      records: manifest.index.records,
    });
  }
  for (const list of listsNotChecked) {
    if (typeof list.source !== "string") continue;
    provenance.push({
      fields: ["sanctions_hit"],
      source: list.label,
      sourceId: list.id,
      url: list.source,
      date: typeof list.observed === "object" && list.observed !== null
        ? (list.observed as { dateGenerated?: string }).dateGenerated?.slice(0, 10) ?? list.dateRead
        : list.dateRead,
      dateRead: list.dateRead,
      licence: list.licence,
      licenceUrl: list.licenceUrl,
      status: list.status,
      note: list.reason,
    });
  }
  provenance.push({
    fields: ["active_dockets"],
    source: ENTITY_DOCKET_SOURCE.source,
    url: ENTITY_DOCKET_SOURCE.sourceUrl,
    date: ENTITY_DOCKET_SOURCE.datasetAdded,
    dateRead: ENTITY_DOCKET_SOURCE.dateRead,
    licence: ENTITY_DOCKET_SOURCE.licence,
    licenceUrl: ENTITY_DOCKET_SOURCE.licenceUrl,
    status: ENTITY_DOCKET_SOURCE.status,
    note: ENTITY_DOCKET_SOURCE.note,
  });
  for (const alternative of ENTITY_DOCKET_SOURCE.alternatives) {
    provenance.push({
      fields: ["active_dockets"],
      source: alternative.source,
      url: alternative.sourceUrl,
      date: alternative.dateRead,
      dateRead: alternative.dateRead,
      licence: alternative.licence,
      status: "not-used",
      note: alternative.note,
    });
  }
  for (const entry of [
    { source: "OpenCorporates", url: OPEN_CORPORATES.source, note: "search-link provider" },
    { source: "OpenCorporates terms", url: OPEN_CORPORATES.terms, note: "terms of use" },
    { source: ICIJ_OFFSHORE.registry, url: ICIJ_OFFSHORE.source, note: ICIJ_OFFSHORE.note },
  ]) {
    provenance.push({
      fields: ["offshore_links"],
      source: entry.source,
      url: entry.url,
      date: ENTITY_SOURCES_REVIEWED,
      dateRead: ENTITY_SOURCES_REVIEWED,
      note: entry.note,
    });
  }
  const officialSources = new Set(Object.values(OFFICIAL_REGISTRIES).map((entry) => `${entry.registry}\u0000${entry.source}`));
  for (const key of officialSources) {
    const [registry, source] = key.split("\u0000");
    provenance.push({
      fields: ["offshore_links"],
      source: registry,
      url: source,
      date: ENTITY_SOURCES_REVIEWED,
      dateRead: ENTITY_SOURCES_REVIEWED,
      note: "official registry source page",
    });
  }
  return provenance;
}

export function createScreenRoutes(options: ScreenRouteOptions = {}): Hono {
  const routes = new Hono();
  const source = options.source ?? committedScreenSource;
  let pending: Promise<ScreenData> | null = null;

  const data = (): Promise<ScreenData> => {
    pending ??= source.load();
    return pending;
  };
  let prepared: PreparedRecord[] | null = null;

  routes.post("/v1/screen", async (c) => {
    const requestId = requestIdOf(c);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(PROBLEMS.invalidJson(requestId), 400);
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return c.json(PROBLEMS.screenNameRequired(requestId), 400);
    }
    const raw = (body as Record<string, unknown>).name;
    if (raw === undefined) {
      return c.json(PROBLEMS.screenNameRequired(requestId), 400);
    }
    if (typeof raw !== "string") {
      return c.json(PROBLEMS.screenNameInvalid("`name` must be a string.", requestId), 400);
    }
    const name = raw.trim();
    if (name.length === 0) {
      return c.json(PROBLEMS.screenNameRequired(requestId), 400);
    }
    if (name.length > MAX_NAME_LENGTH) {
      return c.json(
        PROBLEMS.screenNameInvalid(
          `\`name\` is ${name.length} characters; this route accepts up to ${MAX_NAME_LENGTH}.`,
          requestId,
        ),
        400,
      );
    }

    const loaded = await data();
    const unavailable = screenUnavailable(loaded);
    if (unavailable !== null || loaded.index === null || loaded.manifest === null) {
      // Never a `no-match`: "we could not screen" is not "clean".
      return c.json(PROBLEMS.screenIndexUnavailable(unavailable ?? "the sanctions index is unavailable", requestId), 503);
    }

    const { index, manifest } = loaded;
    const builtAt = manifest.builtAt as string;
    const query = normalizeName(name);
    if (query.length === 0) {
      return c.json(PROBLEMS.screenNameInvalid("`name` has no letters or digits to screen.", requestId), 400);
    }

    prepared ??= prepareRecords(index.records);
    const matches: SanctionsMatch[] = [];
    for (const entry of prepared) {
      const record = entry.record;
      const match = bestMatch(entry, query);
      if (match === null) continue;
      const manifestSource = manifest.sources[record.list];
      if (manifestSource === undefined) {
        // An index row without a manifest source cannot be attributed, so it is not a hit we can
        // hand a buyer. Refuse the screen rather than silently dropping the record.
        return c.json(
          PROBLEMS.screenIndexUnavailable(
            `index record ${record.id} names list ${record.list}, which has no manifest source`,
            requestId,
          ),
          503,
        );
      }
      matches.push({
        list: record.list,
        listLabel: manifestSource.label,
        listVersion: manifestSource.listVersion as string,
        sourceUrl: manifestSource.url,
        sourceSha256: manifestSource.sha256 as string,
        indexBuiltAt: builtAt,
        recordId: record.id,
        name: record.name,
        matchedOn: match.matchedOn,
        matchedValue: match.matchedValue,
        band: match.band,
        score: match.score,
      });
    }

    // Exact matches are the answer when there are any; the fuzzy band is a fallback, so a clean
    // exact answer is not diluted by near names from two other lists.
    const band: MatchBand | null = matches.some((match) => match.band === "exact") ? "exact" : matches.length > 0 ? "fuzzy" : null;
    if (band === null) {
      return c.json(
        {
          verdict: "no-match",
          versionsChecked: versionsChecked(manifest),
          indexBuiltAt: builtAt,
        },
        200,
      );
    }

    const inBand = matches
      .filter((match) => match.band === band)
      .sort(compareMatches)
      .slice(0, MAX_MATCHES);
    return c.json(
      {
        verdict: "match",
        matchBand: band,
        matches: inBand,
        matchCount: inBand.length,
        truncated: matches.filter((match) => match.band === band).length > inBand.length,
      },
      200,
    );
  });

  routes.post("/v1/screen/entity", async (c) => {
    const requestId = requestIdOf(c);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(PROBLEMS.invalidJson(requestId), 400);
    }
    const parsed = parseEntityQuery(body);
    if (!parsed.ok) {
      if (parsed.error === "name_required") return c.json(PROBLEMS.entityNameRequired(requestId), 400);
      return c.json(PROBLEMS.entityQueryInvalid(parsed.reason, parsed.field, requestId), 400);
    }
    const query = parsed.query;
    const wantsSanctions = query.include.includes("sanctions");

    let manifest: SanctionsManifest | null = null;
    let indexBuiltAt: string | null = null;
    let identifierHits: EntitySanctionsHit[] = [];
    let nameHits: EntitySanctionsHit[] = [];
    let returnedHits: EntitySanctionsHit[] = [];
    let nameBand: "exact" | "fuzzy" | null = null;
    const listsChecked: Record<string, unknown> = {};
    const listsNotChecked: Array<Record<string, unknown>> = [];
    let indexInfo: Record<string, unknown> | null = null;
    let identifierMatching: Record<string, unknown>;

    if (wantsSanctions) {
      const loaded = await data();
      const unavailable = screenUnavailable(loaded);
      if (unavailable !== null || loaded.index === null || loaded.manifest === null) {
        return c.json(PROBLEMS.screenIndexUnavailable(unavailable ?? "the sanctions index is unavailable", requestId), 503);
      }
      const currentManifest = loaded.manifest;
      const currentIndex = loaded.index;
      manifest = currentManifest;
      indexBuiltAt = currentManifest.builtAt as string;

      const missingRequired = REQUIRED_INDEX_LIST_IDS.filter((id) => currentManifest.sources[id] === undefined);
      if (missingRequired.length > 0) {
        return c.json(
          PROBLEMS.screenIndexUnavailable(
            `the committed sanctions index is missing required list(s): ${missingRequired.join(", ")}`,
            requestId,
          ),
          503,
        );
      }

      for (const [id, source] of Object.entries(currentManifest.sources)) {
        listsChecked[id] = {
          label: source.label,
          listVersion: source.listVersion as string,
          source: source.url,
          date: source.sourceDate ?? source.date,
          sha256: source.sha256,
          records: source.records,
        };
      }
      for (const required of REQUIRED_SANCTIONS_LISTS) {
        if (currentManifest.sources[required.id] !== undefined) continue;
        const declared = NOT_INCLUDED.lists.find((entry) => entry.id === required.id);
        if (declared !== undefined) {
          listsNotChecked.push({
            id: declared.id,
            label: declared.label,
            status: declared.status,
            source: declared.source ?? null,
            dateRead: declared.dateRead,
            licence: declared.licence ?? null,
            licenceUrl: declared.licenceUrl ?? null,
            reason: declared.reason,
            observed: declared.observed ?? null,
          });
        } else {
          listsNotChecked.push({
            id: required.id,
            label: required.label,
            status: "not-in-index",
            source: null,
            dateRead: ENTITY_SOURCES_REVIEWED,
            licence: null,
            licenceUrl: null,
            reason: `${required.label} is not in the committed sanctions manifest; it was not screened.`,
            observed: null,
          });
        }
      }
      indexInfo = {
        path: "docs/state/sanctions/index.json",
        sha256: currentManifest.index.sha256,
        records: currentManifest.index.records,
      };

      prepared ??= prepareRecords(currentIndex.records);
      const suppliedIdentifiers = query.identifiers.map((identifier) => ({
        ...identifier,
        typeNormalised: normaliseIdentifierType(identifier.type),
        valueNormalised: normaliseIdentifierValue(identifier.value),
      }));

      for (const entry of prepared) {
        const record = entry.record;
        const source = currentManifest.sources[record.list];
        if (source === undefined) continue;
        if (suppliedIdentifiers.length > 0 && entry.identifiers.length > 0) {
          const matched = entry.identifiers.find((recordIdentifier) =>
            suppliedIdentifiers.some(
              (supplied) =>
                supplied.typeNormalised === recordIdentifier.typeNormalised &&
                supplied.valueNormalised === recordIdentifier.valueNormalised,
            ),
          );
          if (matched !== undefined) {
            identifierHits.push(
              makeEntityHit(source, currentManifest, record, {
                matchedName: null,
                matchedOn: "identifier",
                matchType: "exact",
                matchBand: null,
                confidence: 1,
                confidenceBasis: "exact_identifier",
                matchedIdentifier: { type: matched.type, value: matched.value },
              }),
            );
          }
        }

        const best = bestMatch(entry, query.normalisedName);
        if (best !== null) {
          const exactName = best.band === "exact" && best.matchedOn === "name";
          const exactAlias = best.band === "exact" && best.matchedOn === "alias";
          const confidence = exactName
            ? 1
            : exactAlias
              ? 0.85
              : Math.round(best.score * 0.5 * 10_000) / 10_000;
          nameHits.push(
            makeEntityHit(source, currentManifest, record, {
              matchedName: best.matchedValue,
              matchedOn: best.matchedOn,
              matchType: "name",
              matchBand: best.band,
              confidence,
              confidenceBasis: exactName
                ? "exact_normalised_name"
                : exactAlias
                  ? "exact_normalised_alias"
                  : "fuzzy_token_containment",
              matchedIdentifier: null,
            }),
          );
        }
      }

      nameBand = nameHits.some((hit) => hit.matchBand === "exact")
        ? "exact"
        : nameHits.length > 0
          ? "fuzzy"
          : null;
      if (nameBand !== null) nameHits = nameHits.filter((hit) => hit.matchBand === nameBand);

      returnedHits = [...identifierHits, ...nameHits].sort(compareEntityHits).slice(0, MAX_ENTITY_HITS);

      const recordsWithIdentifiers = currentIndex.records.filter(
        (record) => (record.identifiers?.length ?? 0) > 0,
      ).length;
      const firstRecord = currentIndex.records[0];
      const indexFields = firstRecord === undefined ? [] : Object.keys(firstRecord);
      identifierMatching = {
        available: recordsWithIdentifiers > 0,
        checked: true,
        supplied: query.identifiers,
        recordsWithIdentifiers,
        indexFields,
        checkedAgainst: "docs/state/sanctions/index.json",
        note:
          recordsWithIdentifiers > 0
            ? `${recordsWithIdentifiers} of ${currentIndex.records.length} records carry an identifiers array; supplied identifiers were compared by exact case-insensitive (type, value) equality. identifier_matches lists only those exact matches.`
            : `The committed sanctions index records carry no identifier field; none of the ${currentIndex.records.length} records has identifiers. Supplied identifiers were validated and echoed, not compared. identifier_matches is empty by construction, not a clean result.`,
      };
    } else {
      identifierMatching = {
        available: false,
        checked: false,
        supplied: query.identifiers,
        recordsWithIdentifiers: 0,
        indexFields: [],
        checkedAgainst: null,
        note: "Sanctions were not requested (include omitted them); no identifier comparison was run. This is not a clean result.",
      };
    }

    const identifierMatchTotal = identifierHits.length;
    const nameMatchTotal = nameHits.length;
    const totalHits = identifierMatchTotal + nameMatchTotal;
    const identifierMatches = returnedHits.filter((hit) => hit.matchType === "exact");
    const nameMatches = returnedHits.filter((hit) => hit.matchType === "name");

    const sanctionsHit = {
      requested: wantsSanctions,
      checked: wantsSanctions,
      hit: wantsSanctions ? totalHits > 0 : null,
      count: wantsSanctions ? totalHits : null,
      returned: returnedHits.length,
      truncated: wantsSanctions ? totalHits > returnedHits.length : false,
      nameMatchBand: nameBand,
      identifier_match_count: identifierMatchTotal,
      name_match_count: nameMatchTotal,
      hits: returnedHits,
      listsChecked,
      listsNotChecked,
      builtAt: indexBuiltAt,
      index: indexInfo,
      ...(wantsSanctions
        ? {}
        : {
            note: "Sanctions were not requested (include omitted them); nothing was screened and this is not a clean result.",
          }),
    };

    const wantsDockets = query.include.includes("dockets");
    const activeDockets = {
      requested: wantsDockets,
      count: null,
      status: wantsDockets ? "gap" : "not-requested",
      source: ENTITY_DOCKET_SOURCE.sourceUrl,
      sourceName: ENTITY_DOCKET_SOURCE.source,
      sourceUrl: ENTITY_DOCKET_SOURCE.sourceUrl,
      licence: ENTITY_DOCKET_SOURCE.licence,
      licenceUrl: ENTITY_DOCKET_SOURCE.licenceUrl,
      date: ENTITY_DOCKET_SOURCE.datasetAdded,
      dateRead: ENTITY_DOCKET_SOURCE.dateRead,
      query: {
        text: query.name,
        identifiers: query.identifiers,
        jurisdiction: query.jurisdiction,
        match:
          "case name contains the normalised entity name; identifier matching would require a party/identifier index",
        executed: false,
      },
      note: wantsDockets
        ? ENTITY_DOCKET_SOURCE.note
        : "Dockets were not requested; no count was computed. This is not a zero count.",
      alternatives: ENTITY_DOCKET_SOURCE.alternatives,
    };

    const wantsOffshore = query.include.includes("offshore");
    const offshore = wantsOffshore
      ? entityOffshoreLinks(query)
      : { links: [], notes: ["Offshore links were not requested (include omitted them)."] };

    return c.json(
      {
        query: {
          name: query.name,
          identifiers: query.identifiers,
          jurisdiction: query.jurisdiction,
          include: query.include,
        },
        sanctions_hit: sanctionsHit,
        identifier_matches: identifierMatches,
        identifier_matching: identifierMatching,
        name_matches: nameMatches,
        active_dockets: activeDockets,
        offshore_links: offshore.links,
        offshore_notes: offshore.notes,
        provenance_urls: entityProvenance(manifest, listsNotChecked),
        caveats: ENTITY_SCREEN_CAVEATS,
      },
      200,
    );
  });

  return routes;
}
