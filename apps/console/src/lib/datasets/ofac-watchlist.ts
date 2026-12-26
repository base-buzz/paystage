/**
 * The stored OFAC SDN watchlist dataset and its match contract (#2091).
 *
 * The Treasury SDN list is a 5.87 MB public-domain CSV with no query API. Fetching it on every paid call would be
 * 90× the 64 KB fetch cap and would put a third-party request on the buyer's path; instead this module matches a
 * `?name=` against the committed snapshot in `apps/console/data/ofac-watchlist.json`, which
 * `scripts/build-ofac-watchlist.mjs` builds from the publisher's bytes and labels with the source SHA-256, date and
 * list version. No request-time fetch exists here.
 *
 * The contract is stated once below and is echoed on every answer, so a buyer can see what a hit means without
 * reading this file:
 *  - names and aliases are normalised (case, punctuation, diacritics, apostrophes, whitespace) and matched exactly
 *    first; the fuzzy band runs only when no exact match exists;
 *  - fuzzy is token containment (one token set contains the other, at least two distinct tokens each, Sørensen–Dice
 *    >= 0.8), never an edit-distance guess on a one-word query;
 *  - every hit carries the publisher's aliases, program codes, record id, list version, source URL/SHA-256/date and
 *    which field matched;
 *  - a name match is a screening signal, not identity proof.
 */

export const WATCHLIST_DATASET_ID = "ofac-watchlist";
export const MAX_NAME_LENGTH = 200;
export const MAX_MATCHES = 10;
export const FUZZY_MIN_SCORE = 0.8;

export type WatchlistKind = "individual" | "entity" | "vessel" | "aircraft" | "unknown";

export interface WatchlistRecord {
  id: string;
  name: string;
  aliases: string[];
  programs: string[];
  kind: WatchlistKind;
}

export interface WatchlistSource {
  id: string;
  label: string;
  url: string;
  licence: string;
  sha256: string;
  sourceDate: string;
  listVersion: string;
  bytes: number;
}

export interface OfacWatchlistDataset {
  schemaVersion: number;
  dataset: string;
  source: WatchlistSource;
  builtAt: string;
  recordCount: number;
  records: WatchlistRecord[];
}

/** The human- and machine-readable match contract, returned on every answer. */
export const OFAC_WATCHLIST_MATCH_CONTRACT = {
  handler: "dataset:ofac-watchlist",
  data_resident: "matches the committed OFAC SDN snapshot; it does not fetch the 5.87 MB SDN.CSV per call",
  query: {
    parameter: "name",
    max_length: MAX_NAME_LENGTH,
    normalization:
      "NFKD, strip combining diacritics, lowercase, remove apostrophes, replace every non-alphanumeric run with a space, collapse whitespace",
  },
  bands: {
    exact:
      "normalised full-string equality against the primary name or any alias; when any exact match exists only exact matches are returned",
    fuzzy:
      "fuzzy band (token containment): Sørensen–Dice >= 0.8, at least two distinct tokens per side, one token set contained in the other; runs only when there are zero exact matches",
  },
  aliases:
    "aliases parsed from the SDN Remarks field (a.k.a. / f.k.a. / n.k.a.) are matched too; every hit states matched_on (name|alias) and the original matched_value",
  programs:
    "every hit carries the publisher's Program cell split on '] [' into program codes (for example SDGT, RUSSIA-EO14024); [] when the publisher gives -0-",
  sourced_fields: [
    "record_id",
    "name",
    "aliases",
    "programs",
    "kind",
    "list",
    "list_version",
    "source_url",
    "source_sha256",
    "source_date",
    "dataset_built_at",
  ],
  limit: MAX_MATCHES,
  disclaimer:
    "a name match is a screening signal, not identity proof; aliases and common names produce false positives, so check the record id, program and source before acting",
} as const;

/** Case, punctuation, diacritics and whitespace are not identity. Apostrophes are removed, not turned into spaces. */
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
 * Sørensen–Dice over distinct tokens, only when one token set contains the other and both sides carry at least two
 * tokens. A one-word query cannot lightly claim a long name.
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

interface PreparedRecord {
  record: WatchlistRecord;
  nameNormalised: string;
  aliases: Array<{ value: string; normalised: string }>;
}

const preparedCache = new WeakMap<OfacWatchlistDataset, PreparedRecord[]>();

function prepareRecords(dataset: OfacWatchlistDataset): PreparedRecord[] {
  const cached = preparedCache.get(dataset);
  if (cached) return cached;
  const prepared = dataset.records.map((record) => ({
    record,
    nameNormalised: normalizeName(record.name),
    aliases: record.aliases.map((alias) => ({ value: alias, normalised: normalizeName(alias) })),
  }));
  preparedCache.set(dataset, prepared);
  return prepared;
}

export type MatchBand = "exact" | "fuzzy";

export interface WatchlistMatch {
  record_id: string;
  name: string;
  aliases: string[];
  programs: string[];
  kind: WatchlistKind;
  list: string;
  list_version: string;
  source_url: string;
  source_sha256: string;
  source_date: string;
  dataset_built_at: string;
  matched_on: "name" | "alias";
  matched_value: string;
  band: MatchBand;
  score: number;
}

/** One record's best match: exact at either field wins; otherwise the best fuzzy candidate, preferring `name`. */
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

function compareMatches(a: WatchlistMatch, b: WatchlistMatch): number {
  if (a.score !== b.score) return b.score - a.score;
  if (a.record_id !== b.record_id) return a.record_id < b.record_id ? -1 : 1;
  if (a.matched_on !== b.matched_on) return a.matched_on < b.matched_on ? -1 : 1;
  return a.matched_value < b.matched_value ? -1 : a.matched_value > b.matched_value ? 1 : 0;
}

export interface WatchlistScreenBody {
  handler: "dataset";
  dataset: string;
  query: { name: string; normalized: string };
  verdict: "match" | "no-match";
  match_band: MatchBand | null;
  match_count: number;
  truncated: boolean;
  matches: WatchlistMatch[];
  versions_checked: Record<string, string>;
  dataset_built_at: string;
  source: WatchlistSource;
  match_contract: typeof OFAC_WATCHLIST_MATCH_CONTRACT;
}

export function screenOfacWatchlist(dataset: OfacWatchlistDataset, rawName: string): WatchlistScreenBody {
  const name = rawName.trim();
  const query = normalizeName(name);
  const prepared = prepareRecords(dataset);
  const { source } = dataset;
  const matches: WatchlistMatch[] = [];

  for (const entry of prepared) {
    const match = bestMatch(entry, query);
    if (match === null) continue;
    matches.push({
      record_id: entry.record.id,
      name: entry.record.name,
      aliases: entry.record.aliases,
      programs: entry.record.programs,
      kind: entry.record.kind,
      list: source.id,
      list_version: source.listVersion,
      source_url: source.url,
      source_sha256: source.sha256,
      source_date: source.sourceDate,
      dataset_built_at: dataset.builtAt,
      matched_on: match.matchedOn,
      matched_value: match.matchedValue,
      band: match.band,
      score: match.score,
    });
  }

  const band: MatchBand | null = matches.some((match) => match.band === "exact")
    ? "exact"
    : matches.length > 0
      ? "fuzzy"
      : null;
  const inBand = band === null ? [] : matches.filter((match) => match.band === band).sort(compareMatches);
  const returned = inBand.slice(0, MAX_MATCHES);
  const base = {
    handler: "dataset" as const,
    dataset: dataset.dataset,
    query: { name, normalized: query },
    versions_checked: { [source.id]: source.listVersion },
    dataset_built_at: dataset.builtAt,
    source,
    match_contract: OFAC_WATCHLIST_MATCH_CONTRACT,
  };
  if (band === null) {
    return {
      ...base,
      verdict: "no-match",
      match_band: null,
      match_count: 0,
      truncated: false,
      matches: [],
    };
  }
  return {
    ...base,
    verdict: "match",
    match_band: band,
    match_count: returned.length,
    truncated: inBand.length > returned.length,
    matches: returned,
  };
}

/** Validate the stored snapshot before it can answer: a partial file must fail closed, never become no-match. */
export function assertWatchlistDatasetIntegrity(dataset: OfacWatchlistDataset): string | null {
  if (!dataset || typeof dataset !== "object") return "the stored OFAC watchlist dataset is not readable";
  if (dataset.dataset !== WATCHLIST_DATASET_ID) {
    return `the stored dataset is ${JSON.stringify(dataset.dataset)}, not ${WATCHLIST_DATASET_ID}`;
  }
  if (!Array.isArray(dataset.records)) return "the stored OFAC watchlist has no records array";
  if (dataset.recordCount !== dataset.records.length) {
    return `the stored OFAC watchlist declares ${dataset.recordCount} records but holds ${dataset.records.length}`;
  }
  const source = dataset.source;
  if (
    !source ||
    typeof source.url !== "string" ||
    source.url.length === 0 ||
    typeof source.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(source.sha256) ||
    typeof source.listVersion !== "string" ||
    source.listVersion.length === 0 ||
    typeof source.sourceDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(source.sourceDate)
  ) {
    return "the stored OFAC watchlist source metadata is incomplete";
  }
  if (typeof dataset.builtAt !== "string" || dataset.builtAt.length === 0) {
    return "the stored OFAC watchlist has no builtAt timestamp";
  }
  return null;
}

let datasetPromise: Promise<OfacWatchlistDataset> | null = null;

/** Load the committed snapshot once per process. Nothing here calls the network. */
export function loadOfacWatchlist(): Promise<OfacWatchlistDataset> {
  datasetPromise ??= import("../../../data/ofac-watchlist.json")
    .then((module) => {
      const dataset = (module.default ?? module) as unknown as OfacWatchlistDataset;
      const problem = assertWatchlistDatasetIntegrity(dataset);
      if (problem !== null) throw new Error(problem);
      return dataset;
    })
    .catch((error: unknown) => {
      datasetPromise = null;
      throw error;
    });
  return datasetPromise;
}
