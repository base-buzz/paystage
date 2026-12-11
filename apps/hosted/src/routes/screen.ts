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
interface PreparedRecord {
  record: SanctionsRecord;
  nameNormalised: string;
  aliases: Array<{ value: string; normalised: string }>;
}

function prepareRecords(records: SanctionsRecord[]): PreparedRecord[] {
  return records.map((record) => ({
    record,
    nameNormalised: normalizeName(record.name),
    aliases: record.aliases.map((alias) => ({ value: alias, normalised: normalizeName(alias) })),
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

  return routes;
}
