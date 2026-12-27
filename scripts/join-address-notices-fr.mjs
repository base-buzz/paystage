#!/usr/bin/env node
/**
 * Join the present OFAC SDN addresses to the Federal Register notices that carry them (#2142).
 *
 * Both notice title forms are scanned:
 *   - singular "Notice of OFAC Sanctions Action"  (designations, removals and updates);
 *   - plural   "Notice of OFAC Sanctions Actions" (designation lists of many persons);
 *   - the 7 trailing-period plural variants R969 found ("Notice of OFAC Sanctions Actions.").
 *
 * The corpus is the OFAC-agency document list 2018-01-01..2026-12-31 from the FR API
 * (`conditions[agencies][]=foreign-assets-control-office`). Search results carry no
 * raw_text_url, so the notice text URL is built from publication_date and document_number
 * (https://www.federalregister.gov/documents/full_text/text/YYYY/MM/DD/<doc>.txt). Address
 * matching uses the whitespace/page-marker-stripped text (`findAddressInCompactNotice`), so
 * an address split by a line wrap or `[[Page N]]` marker is still found. actionDate comes
 * from parseActionDate: "This action was issued on ..." for singular notices and
 * "On <date>, OFAC determined ..." for plural notices.
 *
 * For each target address the output records either the earliest notice that carries it
 * (`source: "notice"`, documentNumber + actionDate + publicationDate) or a snapshot fallback
 * (`source: "snapshot"`, listedFrom from the index, `listedFromEstimated: true`) with no
 * invented notice date:
 *
 *   node scripts/join-address-notices-fr.mjs --live --cache-dir /work/.tmp/lane2142/raw
 *   node scripts/join-address-notices-fr.mjs --live --cache-dir /work/.tmp/lane2142/raw \
 *     --corpus-fetch-log /work/.tmp/lane2142/fetch-log.json
 *   node scripts/join-address-notices-fr.mjs --offline-dir scripts/fixtures/fr-ofac-notice \
 *     --addresses scripts/fixtures/fr-ofac-notice/scan-addresses.json
 *
 * Live options: --cache-dir <dir> (resume/cache texts), --concurrency <n> (default 12),
 * --max-minutes <n> (default 20), --corpus-fetch-log <file> (embed a preparatory fetch log).
 *
 * `--offline-dir` reads the committed fixtures (scan-corpus.json manifest + text files) and
 * makes no network request. `--live` is the only mode that calls the Federal Register API.
 * A fetch or parse error aborts the run before anything is written.
 *
 * The committed output is docs/state/sanctions/notice-address-coverage.json. Its `covered`
 * counts are whatever the scan actually measured; `reference` records the R968/R969 target
 * (212 of 514, 85 plural-new) so a difference is visible rather than hidden.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  FR_API_BASE,
  FR_FIXTURE_DIR,
  addressKey,
  compactNoticeText,
  findAddressInCompactNotice,
  ofacNoticeTitleKind,
  parseActionDate,
} from "./lib/fr-ofac-notice.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_INDEX = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");
export const DEFAULT_OUT = join(ROOT, "docs", "state", "sanctions", "notice-address-coverage.json");
export const DEFAULT_OFFLINE_DIR = FR_FIXTURE_DIR;
export const DEFAULT_CORPUS_MANIFEST = "scan-corpus.json";
export const GENERATOR = "scripts/join-address-notices-fr.mjs";
export const FR_CORPUS_LIST_API =
  "https://www.federalregister.gov/api/v1/documents.json?conditions[agencies][]=foreign-assets-control-office&conditions[publication_date][gte]=2018-01-01&conditions[publication_date][lte]=2026-12-31";
export const FR_RAW_TEXT_API =
  "https://www.federalregister.gov/documents/full_text/text/<YYYY>/<MM>/<DD>/<document_number>.txt";

/** R968/R969 measured target; recorded beside the live scan so a difference is visible. */
export const R968_REFERENCE = {
  source: "R968/R969 research notes (2026-12-27)",
  covered: 212,
  singular: 127,
  pluralNew: 85,
  uncovered: 302,
  of: 514,
  note: "Target, not a measurement of this run. The counts under `covered` are what this scan produced.",
};

const CORPUS_ORDER = { singular: 0, plural: 1, "plural-variant": 2 };

function option(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value`);
  return value;
}

function hasFlag(args, flag) {
  return args.includes(flag);
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function displayPath(path) {
  const rel = relative(ROOT, path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* input: the generated index / an explicit address list                                                              */
/* ---------------------------------------------------------------------------------------------------------------- */

/** Parse the generated SanctionedAddressEntry[] array out of the TS module. */
export function parseGeneratedIndexEntries(text) {
  const entriesMarker = "export const SANCTIONED_ADDRESS_INDEX: readonly SanctionedAddressEntry[] = ";
  const metaMarker = "export const SANCTIONED_ADDRESS_INDEX_META: SanctionedAddressIndexMeta = ";
  const entriesStart = text.indexOf(entriesMarker);
  const metaStart = text.indexOf(metaMarker);
  if (entriesStart < 0 || metaStart < 0 || metaStart <= entriesStart) {
    throw new Error("not a generated sanctioned-address-index module");
  }
  let entriesText = text.slice(entriesStart + entriesMarker.length, metaStart).trim();
  if (entriesText.endsWith(";")) entriesText = entriesText.slice(0, -1).trim();
  entriesText = entriesText.replace(/,\s*\]$/, "]");
  const entries = JSON.parse(entriesText);
  if (!Array.isArray(entries)) throw new Error("the generated entries array is not an array");
  return entries;
}

/**
 * The 514 present OFAC SDN addresses (listedUntil null/undefined): the R968/R969 target set.
 * Removed rows, and the EU/UK rows, are not part of the OFAC SDN notice join.
 */
export function collectPresentSdnAddressesFromIndex(text) {
  return parseGeneratedIndexEntries(text)
    .filter((entry) => entry && entry.list === "ofac-sdn" && (entry.listedUntil === null || entry.listedUntil === undefined))
    .map((entry) => ({
      address: entry.address,
      list: entry.list,
      entity: entry.entity ?? null,
      prefix: Array.isArray(entry.chains) && entry.chains.length ? entry.chains[0] : null,
      listedFrom: entry.listedFrom ?? entry.date ?? null,
    }));
}

/** Normalise an address list read from --addresses (a JSON array). */
export function normaliseScanTargets(rows) {
  if (!Array.isArray(rows)) throw new Error("--addresses must contain a JSON array of targets");
  return rows.map((row, position) => {
    if (!row || typeof row.address !== "string" || !row.address.trim()) {
      throw new Error(`--addresses row ${position} has no address`);
    }
    return {
      address: row.address.trim(),
      list: row.list ?? "ofac-sdn",
      entity: row.entity ?? null,
      prefix: row.prefix ?? (Array.isArray(row.chains) && row.chains.length ? row.chains[0] : null),
      listedFrom: row.listedFrom ?? row.date ?? null,
    };
  });
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* corpus: the FR OFAC document list and its raw notices                                                             */
/* ---------------------------------------------------------------------------------------------------------------- */

/** The encoded OFAC-agency corpus query URL (2018-01-01..2026-12-31). */
export function frCorpusListUrl({ page = 1, perPage = 1000 } = {}) {
  const base = `${FR_API_BASE}/documents.json?conditions%5Bagencies%5D%5B%5D=foreign-assets-control-office&conditions%5Bpublication_date%5D%5Bgte%5D=2018-01-01&conditions%5Bpublication_date%5D%5Blte%5D=2026-12-31&per_page=${perPage}`;
  return page > 1 ? `${base}&page=${page}` : base;
}

/** The raw-text URL for a list result: built from publication_date and document_number. */
export function rawTextUrlFor(documentNumber, publicationDate) {
  const [year, month, day] = String(publicationDate ?? "").split("-");
  if (!year || !month || !day) throw new Error(`document ${documentNumber} has no publication_date`);
  return `https://www.federalregister.gov/documents/full_text/text/${year}/${month}/${day}/${encodeURIComponent(documentNumber)}.txt`;
}

/** Keep the three OFAC Sanctions Action title forms from an FR list response. */
export function selectOfacNoticeDocuments(results) {
  return (Array.isArray(results) ? results : [])
    .map((result) => {
      const kind = ofacNoticeTitleKind(result?.title);
      if (!kind) return null;
      return {
        documentNumber: result.document_number,
        title: result.title,
        publicationDate: result.publication_date,
        kind,
        htmlUrl: result.html_url ?? null,
        abstract: result.abstract ?? null,
        rawTextUrl: rawTextUrlFor(result.document_number, result.publication_date),
      };
    })
    .filter(Boolean);
}

/** Read the committed offline corpus manifest (scan-corpus.json) and its text files. */
export function readOfflineCorpus(dir = DEFAULT_OFFLINE_DIR) {
  const manifestPath = join(resolve(dir), DEFAULT_CORPUS_MANIFEST);
  if (!existsSync(manifestPath)) throw new Error(`no offline corpus manifest at ${manifestPath}`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(manifest.documents)) throw new Error(`${manifestPath} has no documents array`);
  const documents = manifest.documents.map((document, position) => {
    const title = document.title;
    if (ofacNoticeTitleKind(title) === null) {
      throw new Error(`${manifestPath} document ${position} (${document.documentNumber}) is not an OFAC notice title`);
    }
    const textFile = document.textFile ?? `${document.documentNumber}.txt`;
    const textPath = join(resolve(dir), textFile);
    if (!existsSync(textPath)) throw new Error(`offline corpus text not found: ${textPath}`);
    return {
      ...document,
      kind: ofacNoticeTitleKind(title),
      htmlUrl: document.htmlUrl ?? null,
      text: readFileSync(textPath, "utf8"),
    };
  });
  return { manifest, documents };
}

/** Search of the FR API list. Returns every result across pages (does not filter). */
export async function fetchOfacNoticeList(fetchImpl, { perPage = 1000 } = {}) {
  const results = [];
  let page = 1;
  let totalPages = 1;
  do {
    const response = await fetchImpl(frCorpusListUrl({ page, perPage }));
    if (!response || response.ok === false) {
      throw new Error(`Federal Register corpus request failed: page ${page} (HTTP ${response?.status ?? "no response"})`);
    }
    const body = await response.json();
    results.push(...(Array.isArray(body?.results) ? body.results : []));
    totalPages = Math.max(1, Number(body?.total_pages ?? 1));
    page += 1;
  } while (page <= totalPages);
  return results;
}

/**
 * Fetch the raw text of each document with bounded concurrency, retries and a wall-clock
 * cap. `cacheDir` lets an interrupted run resume from already-downloaded texts. Returns the
 * documents that have text plus a fetch log (planned / available / unreadable / failures).
 */
export async function fetchCorpusTexts(
  documents,
  fetchImpl,
  { cacheDir = null, concurrency = 12, maxMinutes = 20, log = () => {} } = {},
) {
  const started = Date.now();
  const capMs = maxMinutes * 60 * 1000;
  const results = [];
  let next = 0;
  let completed = 0;
  let networkFetched = 0;
  let fromCache = 0;
  const cachePath = (documentNumber) => (cacheDir ? join(cacheDir, `${documentNumber}.txt`) : null);

  const fetchOne = async (document) => {
    const path = cachePath(document.documentNumber);
    if (path && existsSync(path)) {
      const cached = readFileSync(path, "utf8");
      if (cached.length > 100) {
        fromCache += 1;
        return { document, text: cached, status: "cached" };
      }
    }
    let lastError = null;
    let notFound = 0;
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      if (Date.now() - started > capMs) {
        return { document, status: "timeout", error: "time cap" };
      }
      try {
        const response = await fetchImpl(document.rawTextUrl);
        if (!response || response.ok === false) {
          const status = response?.status ?? 0;
          if (status === 404) {
            notFound += 1;
            lastError = new Error("HTTP 404");
            if (notFound >= 2) break;
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          if (status === 429) {
            lastError = new Error("HTTP 429 rate limited");
            const retryAfter = Number(response.headers?.get?.("retry-after"));
            const wait = Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(retryAfter * 1000, 60_000)
              : Math.min(30_000, 1000 * 2 ** Math.min(attempt - 1, 5));
            await new Promise((r) => setTimeout(r, wait + Math.floor(Math.random() * 400)));
            continue;
          }
          throw new Error(`HTTP ${status}`);
        }
        const text = await response.text();
        if (!text || text.length < 100) throw new Error(`short body ${text.length}`);
        if (path) {
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, text);
        }
        networkFetched += 1;
        return { document, text, status: "fetched" };
      } catch (error) {
        lastError = error;
        await new Promise((r) =>
          setTimeout(r, Math.min(30_000, 1000 * 2 ** Math.min(attempt - 1, 5)) + Math.floor(Math.random() * 400)),
        );
      }
    }
    return { document, status: "failed", error: String(lastError?.message ?? lastError) };
  };

  const worker = async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= documents.length) return;
      if (Date.now() - started > capMs) {
        results[index] = { document: documents[index], status: "timeout", error: "time cap" };
        completed += 1;
        continue;
      }
      results[index] = await fetchOne(documents[index]);
      completed += 1;
      if (completed % 50 === 0) log(`corpus ${completed}/${documents.length}`);
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  const failures = results
    .filter((result) => result.status !== "fetched" && result.status !== "cached")
    .map((result) => ({
      documentNumber: result.document.documentNumber,
      title: result.document.title,
      error: result.error ?? result.status,
    }));
  const available = results.filter((result) => result.status === "fetched" || result.status === "cached");
  return {
    documents: available.map((result) => ({ ...result.document, text: result.text })),
    fetchLog: {
      planned: documents.length,
      available: available.length,
      unreadable: failures.length,
      fromCache,
      networkFetched,
      elapsedSeconds: Math.round((Date.now() - started) / 1000),
      failures,
    },
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* matching and coverage                                                                                              */
/* ---------------------------------------------------------------------------------------------------------------- */

/**
 * Match every target address against every notice document. Returns a Map keyed by
 * addressKey(address) → { target, notices: [{ kind, documentNumber, title, publicationDate,
 * actionDate, htmlUrl }] }. Texts are normalised once per document.
 */
export function scanNoticeDocuments(targets, documents) {
  const hits = new Map();
  const prepared = documents
    .map((document) => {
      const kind = ofacNoticeTitleKind(document.title);
      if (!kind) return null;
      const compact = compactNoticeText(document.text);
      return { document, kind, compact, lowerCompact: compact.toLowerCase(), actionDate: undefined };
    })
    .filter(Boolean);

  for (const preparedDocument of prepared) {
    const { document, kind, compact, lowerCompact } = preparedDocument;
    for (const target of targets) {
      if (!findAddressInCompactNotice(compact, target.address, lowerCompact)) continue;
      if (preparedDocument.actionDate === undefined) {
        preparedDocument.actionDate = parseActionDate({}, document.text);
      }
      const key = addressKey(target.address);
      let hit = hits.get(key);
      if (!hit) {
        hit = { target, notices: [] };
        hits.set(key, hit);
      }
      hit.notices.push({
        kind,
        documentNumber: document.documentNumber,
        title: document.title,
        publicationDate: document.publicationDate,
        actionDate: preparedDocument.actionDate,
        htmlUrl: document.htmlUrl ?? null,
      });
    }
  }
  return hits;
}

function compareNotices(a, b) {
  const aDate = a.actionDate ?? a.publicationDate ?? "";
  const bDate = b.actionDate ?? b.publicationDate ?? "";
  return (
    String(aDate).localeCompare(String(bDate)) ||
    String(a.publicationDate ?? "").localeCompare(String(b.publicationDate ?? "")) ||
    CORPUS_ORDER[a.kind] - CORPUS_ORDER[b.kind] ||
    String(a.documentNumber).localeCompare(String(b.documentNumber))
  );
}

/** Count one field over uncovered target rows. */
function countPrefixes(rows) {
  const counts = {};
  for (const row of rows) {
    const key = row.prefix ?? "unknown";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

/**
 * Build the coverage object: one notice-dated record per covered address and one snapshot
 * fallback per uncovered address. Every uncovered row carries listedFrom from the index,
 * `listedFromSource: "snapshot"`, `listedFromEstimated: true` and null notice fields.
 */
export function renderCoverageOutput({
  targets,
  documents,
  hits,
  readDate,
  mode,
  offlineDir = null,
  fetchLog = null,
  corpusFetchLog = null,
  input = null,
}) {
  const matches = [];
  const snapshotFallbacks = [];
  let singular = 0;
  let pluralNew = 0;
  let pluralMatched = 0;
  let variantMatched = 0;

  for (const target of targets) {
    const hit = hits.get(addressKey(target.address));
    const notices = hit ? [...hit.notices].sort(compareNotices) : [];
    const kinds = new Set(notices.map((notice) => notice.kind));
    const inSingular = kinds.has("singular");
    const inPlural = kinds.has("plural");
    const inVariant = kinds.has("plural-variant");
    if (inSingular) singular += 1;
    if (inPlural) pluralMatched += 1;
    if (inVariant) variantMatched += 1;
    if ((inPlural || inVariant) && !inSingular) pluralNew += 1;

    if (notices.length > 0) {
      const primary = notices[0];
      matches.push({
        address: target.address,
        list: target.list,
        entity: target.entity,
        prefix: target.prefix,
        documentNumber: primary.documentNumber,
        actionDate: primary.actionDate,
        publicationDate: primary.publicationDate,
        title: primary.title,
        noticeCorpus: primary.kind,
        documentUrl: primary.htmlUrl,
        noticeDocumentNumbers: [...new Set(notices.map((notice) => notice.documentNumber))].sort(),
        source: "notice",
        listedFromSource: "notice",
      });
    } else {
      snapshotFallbacks.push({
        address: target.address,
        list: target.list,
        entity: target.entity,
        prefix: target.prefix,
        listedFrom: target.listedFrom,
        listedFromSource: "snapshot",
        listedFromEstimated: true,
        source: "snapshot",
        documentNumber: null,
        actionDate: null,
        publicationDate: null,
      });
    }
  }

  const corpora = {
    plural: { title: "Notice of OFAC Sanctions Actions", total: 0, fetched: 0, unreadable: 0 },
    singular: { title: "Notice of OFAC Sanctions Action", total: 0, fetched: 0, unreadable: 0 },
    "plural-variant": { title: "Notice of OFAC Sanctions Actions.", total: 0, fetched: 0, unreadable: 0 },
  };
  if (fetchLog) {
    for (const key of Object.keys(corpora)) {
      corpora[key].total = fetchLog.plannedByCorpus?.[key] ?? 0;
      corpora[key].unreadable = fetchLog.unreadableByCorpus?.[key] ?? 0;
      corpora[key].fetched = corpora[key].total - corpora[key].unreadable;
    }
  } else {
    for (const document of documents) {
      const kind = ofacNoticeTitleKind(document.title);
      if (kind) {
        corpora[kind].total += 1;
        corpora[kind].fetched += 1;
      }
    }
  }
  for (const key of Object.keys(corpora)) {
    corpora[key].documentsWithMatches = new Set(
      [...hits.values()].flatMap((hit) => hit.notices.filter((notice) => notice.kind === key).map((notice) => notice.documentNumber)),
    ).size;
  }

  const uncoveredRows = snapshotFallbacks;
  const pluralDocs = {
    total: corpora.plural.total,
    fetched: corpora.plural.fetched,
    unreadable: corpora.plural.unreadable,
  };

  return {
    schemaVersion: 1,
    generator: GENERATOR,
    readDate,
    source: {
      corpusList: FR_CORPUS_LIST_API,
      rawText: FR_RAW_TEXT_API,
      matching: "whitespace/page-marker-stripped notice text",
      mode,
      offlineDir: offlineDir ? displayPath(offlineDir) : null,
    },
    input,
    corpora,
    pluralDocs,
    fetch: fetchLog
      ? {
          ...fetchLog,
          ...(corpusFetchLog ? { corpusFetch: corpusFetchLog } : {}),
        }
      : null,
    covered: {
      singular,
      pluralNew,
      total: matches.length,
      of: targets.length,
    },
    uncovered: uncoveredRows.length,
    uncoveredByPrefix: countPrefixes(uncoveredRows),
    pluralMatched,
    variantMatched,
    matches,
    snapshotFallbacks: uncoveredRows,
    reference: R968_REFERENCE,
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                                */
/* ---------------------------------------------------------------------------------------------------------------- */

export function createLiveFetch() {
  return async (url) => {
    const response = await fetch(url, {
      headers: { "user-agent": "paystage-address-notice-coverage/1.0 (+https://paystage.xyz)" },
      signal: AbortSignal.timeout(120_000),
    });
    return response;
  };
}

export async function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  const indexOption = option(argv, "--index");
  const addressesOption = option(argv, "--addresses");
  const offlineDirOption = option(argv, "--offline-dir");
  const outPath = resolve(option(argv, "--out") ?? DEFAULT_OUT);
  const readDateOption = option(argv, "--read-date");
  const cacheDirOption = option(argv, "--cache-dir");
  const corpusFetchLogOption = option(argv, "--corpus-fetch-log");
  const concurrency = Number(option(argv, "--concurrency") ?? 12);
  const maxMinutes = Number(option(argv, "--max-minutes") ?? 20);
  const live = hasFlag(argv, "--live");

  if (indexOption && addressesOption) throw new Error("use either --index <path> or --addresses <file>, not both");
  if (live && offlineDirOption) throw new Error("use either --offline-dir or --live, not both");
  if (!live && !offlineDirOption) {
    throw new Error("choose a source: --offline-dir <dir> for committed fixtures or --live for the Federal Register API");
  }
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("--concurrency must be a positive integer");
  if (!Number.isFinite(maxMinutes) || maxMinutes <= 0) throw new Error("--max-minutes must be a positive number");

  let targets;
  let input;
  if (addressesOption) {
    const path = resolve(addressesOption);
    if (!existsSync(path)) throw new Error(`--addresses file not found: ${path}`);
    targets = normaliseScanTargets(JSON.parse(readFileSync(path, "utf8")));
    input = { kind: "addresses", path: displayPath(path), count: targets.length };
  } else {
    const path = resolve(indexOption ?? DEFAULT_INDEX);
    if (!existsSync(path)) throw new Error(`--index file not found: ${path}`);
    targets = collectPresentSdnAddressesFromIndex(readFileSync(path, "utf8"));
    input = { kind: "index", path: displayPath(path), count: targets.length };
  }

  let documents;
  let fetchLog = null;
  let corpusFetchLog = null;
  let readDate = readDateOption;
  let mode;
  let offline = null;
  if (live) {
    const fetchImpl = createLiveFetch();
    const list = await fetchOfacNoticeList(fetchImpl);
    documents = selectOfacNoticeDocuments(list);
    const plannedByCorpus = { singular: 0, plural: 0, "plural-variant": 0 };
    for (const document of documents) plannedByCorpus[document.kind] += 1;
    const result = await fetchCorpusTexts(documents, fetchImpl, {
      cacheDir: cacheDirOption ? resolve(cacheDirOption) : null,
      concurrency,
      maxMinutes,
      log: (line) => io.stderr.write(`join-address-notices-fr: ${line}\n`),
    });
    documents = result.documents;
    fetchLog = { ...result.fetchLog, plannedByCorpus };
    fetchLog.unreadableByCorpus = { singular: 0, plural: 0, "plural-variant": 0 };
    for (const failure of fetchLog.failures) {
      const kind = ofacNoticeTitleKind(failure.title);
      if (kind) fetchLog.unreadableByCorpus[kind] += 1;
    }
    mode = "live";
    readDate = readDate ?? todayUtc();
    if (corpusFetchLogOption) {
      const logPath = resolve(corpusFetchLogOption);
      if (!existsSync(logPath)) throw new Error(`--corpus-fetch-log file not found: ${logPath}`);
      corpusFetchLog = JSON.parse(readFileSync(logPath, "utf8"));
    }
  } else {
    const offlineDir = resolve(offlineDirOption);
    offline = readOfflineCorpus(offlineDir);
    documents = offline.documents;
    mode = "offline";
    readDate = readDate ?? offline.manifest.readDate ?? null;
  }

  const hits = scanNoticeDocuments(targets, documents);
  const output = renderCoverageOutput({
    targets,
    documents,
    hits,
    readDate,
    mode,
    offlineDir: offlineDirOption ? resolve(offlineDirOption) : null,
    fetchLog,
    corpusFetchLog,
    input,
  });

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);

  io.stdout.write(
    `join-address-notices-fr: ${targets.length} addresses; covered ${output.covered.total} (singular ${output.covered.singular}, plural new ${output.covered.pluralNew}); snapshot fallbacks ${output.uncovered}; wrote ${displayPath(outPath)}\n`,
  );
  if (fetchLog) {
    io.stdout.write(
      `  corpus: ${fetchLog.planned} notice documents, ${fetchLog.available} read, ${fetchLog.unreadable} unreadable (this run)\n`,
    );
  }
  if (fetchLog && fetchLog.networkFetched === 0 && fetchLog.fromCache > 0) {
    io.stdout.write(`  corpus: all ${fetchLog.fromCache} texts read from ${displayPath(resolve(cacheDirOption))}\n`);
  }
  return 0;
}

async function main() {
  try {
    const code = await runCli();
    if (code !== 0) process.exit(code);
  } catch (error) {
    console.error(`join-address-notices-fr: ${error?.stack ?? error}`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
