#!/usr/bin/env node
/**
 * Join removed sanctioned addresses to their Federal Register OFAC notice (#2127).
 *
 * A removed row is one whose `listedUntil` is set (null means present on the latest read).
 * For each removed address the join searches the FR API by the address, keeps the OFAC
 * notice whose text contains the address, and records:
 *
 *   { address, list, entity, documentNumber, actionDate, publicationDate,
 *     notificationReadDate, noticeAddresses, firstSeenAbsent: false }
 *
 * When no notice matches, the row gets `firstSeenAbsent: true` and is dated by
 * removedAsOf (first seen absent), never by an invented notice date:
 *
 *   { address, list, entity, documentNumber: null, actionDate: null, publicationDate: null,
 *     notificationReadDate, firstSeenAbsent: true, firstSeenAbsentDate, reason }
 *
 * The records are written to docs/state/sanctions/removed-address-notices.json. The source
 * index carries removed rows only after #2122 (its sibling branch); on main the index has
 * none, so this script supports `--removed <file>` (a JSON array of removed rows) and
 * `--index <path>` (the generated TS module; rows with listedUntil set are selected).
 *
 * Usage:
 *   node scripts/join-removed-addresses-fr.mjs --removed scripts/fixtures/fr-ofac-notice/removed-13.json \
 *     --offline-dir scripts/fixtures/fr-ofac-notice
 *   node scripts/join-removed-addresses-fr.mjs --index packages/preflight/src/sanctioned-address-index.ts \
 *     --offline-dir scripts/fixtures/fr-ofac-notice
 *   node scripts/join-removed-addresses-fr.mjs --index packages/preflight/src/sanctioned-address-index.ts --live
 *
 * `--offline-dir` reads the committed FR fixtures (scripts/fixtures/fr-ofac-notice) and makes no
 * network request. `--live` is the only mode that calls the Federal Register API. If neither is
 * given the script exits non-zero rather than guessing.
 *
 * A fetch error aborts the run before anything is written (no partial records). Exit 0 means
 * the file was written; exit 2 is a bad argument, an input error or a fetch failure.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  FR_FIXTURE_DIR,
  createOfflineFetch,
  searchOfacNoticeForAddress,
} from "./lib/fr-ofac-notice.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_INDEX = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");
export const DEFAULT_OUT = join(ROOT, "docs", "state", "sanctions", "removed-address-notices.json");
export const DEFAULT_OFFLINE_DIR = FR_FIXTURE_DIR;

export const GENERATOR = "scripts/join-removed-addresses-fr.mjs";
export const FR_SEARCH_API = "https://www.federalregister.gov/api/v1/documents.json?conditions[term]=<address>";
export const FR_DOCUMENT_API = "https://www.federalregister.gov/api/v1/documents/<document_number>.json";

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

/**
 * Read the 13 removed rows out of the generated index module (#2122 shape): every entry whose
 * `listedUntil` is non-null was present on the last snapshot and is removed now. On main the
 * entries have no `listedUntil` field at all, so this returns [].
 */
export function collectRemovedRowsFromIndex(text) {
  const entriesMarker = "export const SANCTIONED_ADDRESS_INDEX: readonly SanctionedAddressEntry[] = ";
  const metaMarker = "export const SANCTIONED_ADDRESS_INDEX_META: SanctionedAddressIndexMeta = ";
  const entriesStart = text.indexOf(entriesMarker);
  const metaStart = text.indexOf(metaMarker);
  if (entriesStart < 0 || metaStart < 0 || metaStart <= entriesStart) {
    throw new Error("not a generated sanctioned-address-index module");
  }
  let entriesText = text.slice(entriesStart + entriesMarker.length, metaStart).trim();
  if (entriesText.endsWith(";")) entriesText = entriesText.slice(0, -1).trim();
  // The generator prints one JSON line per entry with a trailing comma; drop it for JSON.parse.
  entriesText = entriesText.replace(/,\s*\]$/, "]");
  const entries = JSON.parse(entriesText);
  if (!Array.isArray(entries)) throw new Error("the generated entries array is not an array");
  return entries
    .filter((entry) => entry && entry.listedUntil !== null && entry.listedUntil !== undefined)
    .map((entry) => ({
      address: entry.address,
      list: entry.list,
      prefix: Array.isArray(entry.chains) && entry.chains.length ? entry.chains[0] : (entry.prefix ?? null),
      listedUntil: entry.listedUntil ?? null,
      removedAsOf: entry.removedAsOf ?? null,
      entity: entry.entity ?? null,
    }));
}

/** Accept the --removed JSON array and normalise the fields the join reads. */
export function normaliseRemovedRows(rows) {
  if (!Array.isArray(rows)) throw new Error("--removed must contain a JSON array of removed rows");
  return rows.map((row, position) => {
    if (!row || typeof row.address !== "string" || !row.address.trim()) {
      throw new Error(`--removed row ${position} has no address`);
    }
    if (typeof row.list !== "string" || !row.list) {
      throw new Error(`--removed row ${position} (${row.address}) has no list`);
    }
    return {
      address: row.address.trim(),
      list: row.list,
      prefix: row.prefix ?? null,
      listedUntil: row.listedUntil ?? null,
      removedAsOf: row.removedAsOf ?? null,
      entity: row.entity ?? null,
    };
  });
}

/**
 * Join the removed rows to their FR notice. Returns per-address records; a fetch error
 * rejects (the CLI then writes nothing).
 */
export async function joinRemovedAddresses({ removed, fetch, readDate }) {
  const records = [];
  for (const row of removed) {
    const notice = await searchOfacNoticeForAddress(row.address, {
      fetch,
      entity: row.entity ?? null,
      listedUntil: row.listedUntil ?? null,
    });
    if (notice) {
      const record = {
        address: row.address,
        list: row.list,
        prefix: row.prefix ?? null,
        entity: notice.entity ?? row.entity ?? null,
        sdnEntity: row.entity ?? null,
        documentNumber: notice.documentNumber,
        actionDate: notice.actionDate,
        publicationDate: notice.publicationDate,
        notificationReadDate: readDate,
        listedUntil: row.listedUntil ?? null,
        removedAsOf: row.removedAsOf ?? null,
        firstSeenAbsent: false,
        addressMatch: notice.addressMatch,
        documentUrl: notice.documentUrl,
        citation: notice.citation,
        noticeAddresses: notice.noticeAddresses,
      };
      if (notice.noticeAddressAsPrinted) record.noticeAddressAsPrinted = notice.noticeAddressAsPrinted;
      records.push(record);
    } else {
      records.push({
        address: row.address,
        list: row.list,
        prefix: row.prefix ?? null,
        entity: row.entity ?? null,
        sdnEntity: row.entity ?? null,
        documentNumber: null,
        actionDate: null,
        publicationDate: null,
        notificationReadDate: readDate,
        listedUntil: row.listedUntil ?? null,
        removedAsOf: row.removedAsOf ?? null,
        firstSeenAbsent: true,
        firstSeenAbsentDate: row.removedAsOf ?? row.listedUntil ?? null,
        reason: `no OFAC notice found for this address (FR API search ${readDate})`,
      });
    }
  }
  return records;
}

/** The committed JSON object: metadata, counts and the per-address records. */
export function renderJoinOutput({ records, readDate, mode, offlineDir = null, input = null }) {
  const withNotice = records.filter((record) => record.firstSeenAbsent === false).length;
  return {
    schemaVersion: 1,
    generator: GENERATOR,
    readDate,
    source: {
      search: FR_SEARCH_API,
      document: FR_DOCUMENT_API,
      rawText: "raw_text_url from the FR document JSON (or body_html_url)",
      mode,
      offlineDir: offlineDir ? displayPath(offlineDir) : null,
    },
    input,
    counts: {
      removed: records.length,
      withNotice,
      withoutNotice: records.length - withNotice,
    },
    addresses: records,
  };
}

/**
 * The hook the rebuild can call when it has removed rows (e.g. #2122's entries). Present rows
 * (listedUntil null/undefined) are ignored, so a build with no removals does nothing.
 */
export async function joinRemovedEntries({ entries, fetch, readDate, mode = "live", offlineDir = null }) {
  const removed = normaliseRemovedRows(
    (entries ?? []).filter((entry) => entry && entry.listedUntil !== null && entry.listedUntil !== undefined),
  );
  if (removed.length === 0) return null;
  const records = await joinRemovedAddresses({ removed, fetch, readDate });
  return renderJoinOutput({ records, readDate, mode, offlineDir, input: { kind: "entries" } });
}

/** The only fetch that reaches the Federal Register API. Used by --live and the rebuild hook. */
export function createLiveFetch() {
  return async (url) => {
    const response = await fetch(url, {
      headers: { "user-agent": "paystage-removed-address-fr-join/1.0 (+https://paystage.xyz)" },
      signal: AbortSignal.timeout(60_000),
    });
    return response;
  };
}

export async function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  const removedPath = option(argv, "--removed");
  const indexPathOption = option(argv, "--index");
  const offlineDirOption = option(argv, "--offline-dir");
  const outPath = resolve(option(argv, "--out") ?? DEFAULT_OUT);
  const readDateOption = option(argv, "--read-date");
  const live = hasFlag(argv, "--live");

  if (removedPath && indexPathOption) throw new Error("use either --removed <file> or --index <path>, not both");
  if (!removedPath && !indexPathOption) {
    throw new Error("no removed rows given: pass --index <path> (rows with listedUntil set) or --removed <file>");
  }
  if (live && offlineDirOption) throw new Error("use either --offline-dir or --live, not both");
  if (!live && !offlineDirOption) {
    throw new Error("choose a source: --offline-dir <dir> for committed fixtures or --live for the Federal Register API");
  }

  let removed;
  let input;
  if (removedPath) {
    const path = resolve(removedPath);
    if (!existsSync(path)) throw new Error(`--removed file not found: ${path}`);
    const rows = JSON.parse(readFileSync(path, "utf8"));
    removed = normaliseRemovedRows(rows);
    input = { kind: "removed", path: displayPath(path), count: removed.length };
  } else {
    const path = resolve(indexPathOption ?? DEFAULT_INDEX);
    if (!existsSync(path)) throw new Error(`--index file not found: ${path}`);
    removed = collectRemovedRowsFromIndex(readFileSync(path, "utf8"));
    input = { kind: "index", path: displayPath(path), count: removed.length };
  }

  if (removed.length === 0) {
    io.stdout.write(`join-removed-addresses-fr: no removed rows in ${input.path}; nothing written\n`);
    return 0;
  }

  const offlineDir = offlineDirOption ? resolve(offlineDirOption) : null;
  let fetchImpl;
  let readDate = readDateOption;
  let mode;
  let offline = null;
  if (live) {
    fetchImpl = createLiveFetch();
    mode = "live";
    readDate = readDate ?? todayUtc();
  } else {
    offline = createOfflineFetch(offlineDir ?? DEFAULT_OFFLINE_DIR);
    fetchImpl = offline.fetch;
    mode = "offline";
    readDate = readDate ?? offline.readDate;
  }

  const records = await joinRemovedAddresses({ removed, fetch: fetchImpl, readDate });
  const output = renderJoinOutput({ records, readDate, mode, offlineDir, input });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);

  const { withNotice, withoutNotice } = output.counts;
  io.stdout.write(
    `join-removed-addresses-fr: ${records.length} removed addresses; ${withNotice} with notice, ${withoutNotice} first-seen-absent; wrote ${displayPath(outPath)}\n`,
  );
  if (offline && offline.fallbacks.length) {
    io.stdout.write(
      `  offline: reused the cached Tornado search fixture for ${offline.fallbacks.length} address search(es) with no per-address fixture\n`,
    );
  }
  return 0;
}

async function main() {
  try {
    const code = await runCli();
    if (code !== 0) process.exit(code);
  } catch (error) {
    console.error(`join-removed-addresses-fr: ${error?.stack ?? error}`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
