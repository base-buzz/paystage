#!/usr/bin/env node
/**
 * Join the present OFAC SDN addresses to the OFAC Recent Actions archive (#2147).
 *
 * The Federal Register join (#2127/#2142/#2143) dates 212 of 514 present SDN addresses from
 * `Notice of OFAC Sanctions Action(s)` documents; the other 302 are dated from the OFAC Recent
 * Actions archive: `https://ofac.treasury.gov/recent-actions/index.json` lists 3,201 entries,
 * 1,944 of them `sanctions-list-updates`, and the 2019+ pages carry `Digital Currency Address`
 * text. R970 measured 906 sanctions-list-updates pages for 2019+ covering all 302; with the
 * pre-2019 pages every one of the 514 present addresses appears, so 514 of 514 are dated.
 *
 * For each address it records the page URL, page date and page title (the archive date is the
 * page date, not an action date — the pages carry no per-address action date) and, where the
 * Federal Register notice join matched, the notice's document number and action date.
 *
 *   node scripts/join-address-notices-archive.mjs --offline-dir scripts/fixtures/ofac-recent-actions
 *   node scripts/join-address-notices-archive.mjs --live --cache-dir /work/.tmp/lane2147/pages
 *
 * `--offline-dir` reads committed fixture pages and makes no network request; `--live` reads the
 * archive index and fetches each sanctions-list-updates page (cached under `--cache-dir`).
 * Exit 0 the file was written · 2 a bad argument, an input error or a fetch failure.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  ARCHIVE_BASE_URL,
  ARCHIVE_FIXTURE_DIR,
  ARCHIVE_INDEX_URL,
  archivePageMatchers,
  scanArchivePages,
  selectArchiveEntries,
} from "./lib/ofac-recent-actions.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_INDEX = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");
export const DEFAULT_FR_COVERAGE = join(ROOT, "docs", "state", "sanctions", "notice-address-coverage.json");
export const DEFAULT_OUT = join(ROOT, "docs", "state", "sanctions", "archive-address-actions.json");
export const GENERATOR = "scripts/join-address-notices-archive.mjs";

function option(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value`);
  return value;
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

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

/** The present OFAC SDN addresses (listedUntil null/undefined): the R968/R969 target set (514 today). */
export function collectPresentSdnTargets(text) {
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

/** Read the offline fixture directory: index.json plus one JSON page file per archive page. */
export function readOfflineArchive(dir = ARCHIVE_FIXTURE_DIR) {
  const indexPath = join(resolve(dir), "index.json");
  if (!existsSync(indexPath)) throw new Error(`no archive index at ${indexPath}`);
  const index = JSON.parse(readFileSync(indexPath, "utf8"));
  const entries = selectArchiveEntries(index);
  const pages = [];
  for (const name of readdirSync(resolve(dir)).sort()) {
    if (name === "index.json" || !name.endsWith(".json")) continue;
    const page = JSON.parse(readFileSync(join(resolve(dir), name), "utf8"));
    const url = String(page.url ?? "").startsWith("http") ? page.url : `${ARCHIVE_BASE_URL}${page.url}`;
    pages.push({ url, date: page.date, title: page.title, html: page.html ?? "" });
  }
  return { index, entries, pages };
}

/** Read the live archive index and the cached page files (one JSON per page; from `fetch-archive-pages`). */
export function readLiveArchive(cacheDir) {
  const dir = resolve(cacheDir);
  if (!existsSync(dir)) throw new Error(`no archive cache directory at ${dir}`);
  const pages = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    const page = JSON.parse(readFileSync(join(dir, name), "utf8"));
    if (typeof page.html !== "string") continue;
    pages.push({ url: page.url, date: page.date, title: page.title, html: page.html });
  }
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
  const entries = selectArchiveEntries(index);
  return { index, entries, pages };
}

/** Load the FR notice coverage JSON if present (the 212 notice-dated addresses and their documents). */
export function readFrCoverage(path = DEFAULT_FR_COVERAGE) {
  if (!existsSync(path)) return null;
  const coverage = JSON.parse(readFileSync(path, "utf8"));
  const byAddress = new Map();
  for (const match of coverage.matches ?? []) {
    byAddress.set(String(match.address).toLowerCase(), {
      documentNumber: match.documentNumber,
      actionDate: match.actionDate,
      publicationDate: match.publicationDate,
      title: match.title,
      documentUrl: match.documentUrl ?? null,
      noticeCorpus: match.noticeCorpus ?? null,
    });
  }
  return { coverage, byAddress };
}

/**
 * Build the archive-dated output: one record per present SDN address.
 *   listedFromSource "notice"  when the FR join matched (documentNumber/actionDate/publicationDate),
 *   listedFromSource "archive" when only the Recent Actions page carries it (pageUrl/pageDate/pageTitle),
 *   listedFromSource "snapshot" when neither carries it (listedFrom = snapshot first-seen, estimated).
 * Every record keeps the archive page it was found on when one exists.
 */
export function renderArchiveActions({ targets, pages, fr = null, readDate, mode }) {
  const found = scanArchivePages(targets, pages);
  const records = targets.map((target) => {
    const notice = fr ? fr.byAddress.get(String(target.address).toLowerCase()) ?? null : null;
    const page = found.get(target.address) ?? null;
    if (notice) {
      return {
        address: target.address,
        list: target.list,
        entity: target.entity,
        prefix: target.prefix,
        listedFromSource: "notice",
        listedFrom: notice.actionDate ?? notice.publicationDate ?? null,
        listedFromEstimated: false,
        documentNumber: notice.documentNumber,
        actionDate: notice.actionDate,
        publicationDate: notice.publicationDate,
        documentUrl: notice.documentUrl,
        pageUrl: page?.pageUrl ?? null,
        pageDate: page?.pageDate ?? null,
        pageTitle: page?.pageTitle ?? null,
      };
    }
    if (page) {
      return {
        address: target.address,
        list: target.list,
        entity: target.entity,
        prefix: target.prefix,
        listedFromSource: "archive",
        listedFrom: page.pageDate,
        listedFromEstimated: false,
        documentNumber: null,
        actionDate: null,
        publicationDate: null,
        documentUrl: null,
        pageUrl: page.pageUrl,
        pageDate: page.pageDate,
        pageTitle: page.pageTitle,
      };
    }
    return {
      address: target.address,
      list: target.list,
      entity: target.entity,
      prefix: target.prefix,
      listedFromSource: "snapshot",
      listedFrom: target.listedFrom,
      listedFromEstimated: true,
      documentNumber: null,
      actionDate: null,
      publicationDate: null,
      documentUrl: null,
      pageUrl: null,
      pageDate: null,
      pageTitle: null,
    };
  });
  const bySource = { notice: 0, archive: 0, snapshot: 0 };
  for (const record of records) bySource[record.listedFromSource] += 1;
  const dated = bySource.notice + bySource.archive;
  return {
    schemaVersion: 1,
    generator: GENERATOR,
    readDate,
    source: {
      archiveIndex: ARCHIVE_INDEX_URL,
      archiveBase: ARCHIVE_BASE_URL,
      frCoverage: fr ? `docs/state/sanctions/notice-address-coverage.json` : null,
      mode,
    },
    counts: {
      addresses: targets.length,
      pages: pages.length,
      dated,
      of: targets.length,
      notice: bySource.notice,
      archive: bySource.archive,
      snapshot: bySource.snapshot,
    },
    addresses: records.sort((a, b) => a.address.localeCompare(b.address)),
  };
}

export async function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  const offlineDirOption = option(argv, "--offline-dir");
  const cacheDirOption = option(argv, "--cache-dir");
  const outPath = resolve(option(argv, "--out") ?? DEFAULT_OUT);
  const indexOption = option(argv, "--index");
  const frCoverageOption = option(argv, "--fr-coverage");
  const readDateOption = option(argv, "--read-date");
  const live = argv.includes("--live");
  if (live && offlineDirOption) throw new Error("use either --offline-dir or --live, not both");
  if (!live && !offlineDirOption) throw new Error("choose a source: --offline-dir <dir> or --live --cache-dir <dir>");

  const indexText = readFileSync(resolve(indexOption ?? DEFAULT_INDEX), "utf8");
  const targets = collectPresentSdnTargets(indexText);
  const archive = live
    ? readLiveArchive(cacheDirOption ?? ARCHIVE_FIXTURE_DIR)
    : readOfflineArchive(offlineDirOption);
  const fr = readFrCoverage(resolve(frCoverageOption ?? DEFAULT_FR_COVERAGE));
  const readDate = readDateOption ?? todayUtc();
  const output = renderArchiveActions({
    targets,
    pages: archive.pages,
    fr,
    readDate,
    mode: live ? "live" : "offline",
  });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);
  io.stdout.write(
    `join-address-notices-archive: ${output.counts.addresses} addresses; dated ${output.counts.dated} of ${output.counts.of} ` +
      `(notice ${output.counts.notice}, archive ${output.counts.archive}, snapshot ${output.counts.snapshot}); ` +
      `${output.counts.pages} archive page(s) read\n`,
  );
  return 0;
}

async function main() {
  try {
    const code = await runCli();
    if (code !== 0) process.exit(code);
  } catch (error) {
    console.error(`join-address-notices-archive: ${error?.stack ?? error}`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
