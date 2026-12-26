#!/usr/bin/env node
/**
 * #2112 — scheduled refresh of the multi-list sanctioned-address index.
 *
 * R952 (2026-12-26): the SDN entries carrying a Digital Currency Address went 0 (2018) → 114
 * (2026-12-26), about 21 a year now; the EU FSF added its only two address entries in 2025
 * (Garantex, Grinex); the UK's three addresses are all in the SDN; the UN has none. The screen is
 * data-resident, so it needs a cadence, not a one-off snapshot.
 *
 * What one run does:
 *   1. reads the three lists that can contribute addresses — OFAC SDN CSV, EU FSF XML, UK
 *      Sanctions List CSV — and NEVER fetches the UN consolidated list (0 addresses, skipped on
 *      purpose; the last verified UN record is carried forward and marked `skipped`);
 *   2. parses with the existing builder's exported parsers and rebuilds
 *      packages/preflight/src/sanctioned-address-index.ts plus its metadata;
 *   3. appends one dated line to docs/state/sanctions/address-refresh.jsonl with the per-list
 *      counts, list date, sha256 and source URL, plus `unSkipped: true`;
 *   4. refuses to write anything when any of the three lists is unreadable (fetch error, HTTP
 *      non-200, missing offline file, parse error, or zero addresses for SDN/EU/UK), or when the
 *      SDN address count or entry count drops below the last recorded snapshot.
 *
 * REGRESSION RULE: the SDN address set only grows (R952: 0 → 114 entries; 521 clauses → 514
 * distinct addresses). A run whose SDN distinct-address count is below the last snapshot's exits
 * 3 with "SDN addresses dropped from N to M; refusing to rewrite the screen". The SDN entry
 * count is guarded the same way. A failed run rewrites neither the index nor the snapshot.
 *
 * Licences: OFAC SDN is public domain (US gov); the EU reuse terms and the UK OGL terms are
 * UNVERIFIED — every list row and the generated module keep those labels. No address is invented.
 *
 *   node scripts/refresh-sanctioned-addresses.mjs
 *   node scripts/refresh-sanctioned-addresses.mjs --offline-dir <dir> --read-date 2026-12-26 \
 *     --out <index.ts> --jsonl <snapshot.jsonl>
 *   node scripts/refresh-sanctioned-addresses.mjs --check
 *
 * Exit 0 ok · 1 `--check` disagreement · 2 malformed/usage · 3 SDN regression refused · 4 a source
 * was unreadable.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  EU_XML_URL,
  LICENCE_NOTE,
  LISTS,
  SDN_CSV_URL,
  UN_XML_URL,
  UK_CSV_URL,
  buildAddressIndex,
  parseEuAddresses,
  parseEuGenerationDate,
  parseOfacAddresses,
  parseUkAddresses,
  parseUkReportDate,
  renderAddressIndexModule,
  sha256,
} from "./build-sanctioned-address-index.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_INDEX = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");
export const DEFAULT_JSONL = join(ROOT, "docs", "state", "sanctions", "address-refresh.jsonl");

/** The three lists that can carry an address. The UN list is deliberately absent. */
export const LIST_SPECS = [
  { id: "ofac-sdn", url: SDN_CSV_URL, file: "sdn.csv" },
  { id: "eu-fsf-consolidated", url: EU_XML_URL, file: "eu-fsf.xml" },
  { id: "uk-sanctions-list", url: UK_CSV_URL, file: "uk.csv" },
];
export const LIST_IDS = LIST_SPECS.map((spec) => spec.id);

/** Why the UN list is not fetched; R952 counted 0 addresses and no address clause. */
export const UN_SKIP_REASON =
  "UN consolidated list skipped: 0 crypto addresses on 2026-12-26 (R950/R951/R952) and no address clause; the refresh does not fetch it";

/** How the per-list `entries` field is counted, so the JSONL record cannot be read two ways. */
export const COUNTS_NOTE =
  "addresses = distinct indexed addresses (the SDN's 514 on 2026-12-26); clauses = Digital Currency Address clauses " +
  "(the SDN's 521, which R952 reported as 'addresses'); entries = SDN entries carrying clauses, or entities carrying addresses for the EU/UK lists";

const FETCH_TIMEOUT_MS = 900_000;
const USER_AGENT = "paystage-sanctioned-address-refresh/1.0 (+https://paystage.xyz)";
const UN_LICENCE = "UN Terms of Use — personal, non-commercial use only; 0 addresses, not fetched and no UN rows committed";

class RefreshError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.name = "RefreshError";
    this.exitCode = exitCode;
  }
}

const fail = (message, exitCode = 2) => new RefreshError(message, exitCode);

/* ---------------------------------------------------------------------------------------------------------------- */
/* options, records, metadata                                                                                        */
/* ---------------------------------------------------------------------------------------------------------------- */

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

function parseArgs(argv) {
  const args = {
    mode: "refresh",
    offlineDir: null,
    readDate: option(argv, "--read-date"),
    out: option(argv, "--out") ? resolve(option(argv, "--out")) : DEFAULT_INDEX,
    jsonl: option(argv, "--jsonl") ? resolve(option(argv, "--jsonl")) : DEFAULT_JSONL,
    runAt: option(argv, "--run-at"),
    help: argv.includes("--help") || argv.includes("-h"),
  };
  const known = new Set(["--check", "--help", "-h", "--offline-dir", "--read-date", "--out", "--jsonl", "--run-at"]);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--check") args.mode = "check";
    else if (arg === "--offline-dir") {
      args.offlineDir = resolve(argv[++index] ?? "");
    } else if (arg === "--help" || arg === "-h") {
      // handled above
    } else if (known.has(arg)) {
      index += 1; // value consumed above
    } else {
      throw fail(`unknown argument: ${arg}`, 2);
    }
  }
  return args;
}

/** The generated metadata is the trailing `export const ... = {...};` object; read it without executing TS. */
export function parseIndexMeta(text) {
  const marker = "export const SANCTIONED_ADDRESS_INDEX_META: SanctionedAddressIndexMeta = ";
  const start = text.indexOf(marker);
  if (start < 0) return null;
  const bodyStart = start + marker.length;
  const end = text.indexOf(";\n", bodyStart);
  const json = text.slice(bodyStart, end < 0 ? text.length : end).trim().replace(/;$/, "");
  try {
    const meta = JSON.parse(json);
    return meta && typeof meta === "object" && meta.lists ? meta : null;
  } catch {
    return null;
  }
}

/** Read the last non-empty JSONL line, or null when the store is absent. A malformed line fails closed. */
export function readLastJsonl(path) {
  if (!existsSync(path)) return null;
  const lines = readFileSync(path, "utf8").split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return null;
  try {
    return JSON.parse(lines[lines.length - 1]);
  } catch (error) {
    throw fail(`cannot read the last snapshot line of ${path}: ${String(error).slice(0, 160)}`, 2);
  }
}

function listCounts(meta, id) {
  if (id === "ofac-sdn") {
    return {
      entries: meta.entries,
      addresses: meta.addresses,
      clauses: meta.clauses,
      newVsSdn: meta.newVsSdn,
      duplicatesOfSdn: meta.duplicatesOfSdn,
    };
  }
  return {
    entries: Array.isArray(meta.entities) ? meta.entities.length : null,
    addresses: meta.addresses,
    entities: Array.isArray(meta.entities) ? meta.entities : [],
    newVsSdn: meta.newVsSdn,
    duplicatesOfSdn: meta.duplicatesOfSdn,
  };
}

/** Reconstruct the snapshot record the committed index is (used when no JSONL line exists yet). */
export function baselineFromMeta(meta) {
  const lists = {};
  for (const id of LIST_IDS) {
    const source = meta.lists?.[id];
    if (!source) continue;
    lists[id] = {
      ...listCounts(source, id),
      listDate: source.sourceDate,
      sha256: source.sha256,
      bytes: source.bytes,
      source: source.source,
      licence: source.licence,
      ok: true,
    };
  }
  return { runAt: meta.readDate ? `${meta.readDate}T00:00:00Z` : null, readDate: meta.readDate ?? null, lists, unSkipped: true, un: meta.un ?? null };
}

/** Last recorded snapshot, falling back to the committed index metadata. */
export function loadBaseline({ jsonlPath = DEFAULT_JSONL, indexPath = DEFAULT_INDEX } = {}) {
  const last = readLastJsonl(jsonlPath);
  if (last) {
    if (!last.lists || !last.lists["ofac-sdn"]) {
      throw fail(`${jsonlPath}: last line has no lists["ofac-sdn"] — refusing to run without a comparison baseline`, 2);
    }
    return { source: "jsonl", record: last };
  }
  if (existsSync(indexPath)) {
    const meta = parseIndexMeta(readFileSync(indexPath, "utf8"));
    if (meta) return { source: "index", record: baselineFromMeta(meta) };
  }
  return null;
}

function delta(now, prev) {
  return {
    addresses: prev && Number.isFinite(prev.addresses) ? now.addresses - prev.addresses : null,
    entries: prev && Number.isFinite(prev.entries) && Number.isFinite(now.entries) ? now.entries - prev.entries : null,
    clauses: prev && Number.isFinite(prev.clauses) && Number.isFinite(now.clauses) ? now.clauses - prev.clauses : null,
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* reading the three lists (never the UN)                                                                             */
/* ---------------------------------------------------------------------------------------------------------------- */

async function fetchBytes(url, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(url, {
      redirect: "follow",
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw fail(`could not read ${url}: ${error instanceof Error ? error.message : String(error)}`, 4);
  }
  if (!response || response.ok !== true) {
    const status = response
      ? `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`
      : "no response";
    throw fail(`could not read ${url}: ${status}`, 4);
  }
  try {
    return {
      bytes: Buffer.from(await response.arrayBuffer()),
      lastModified: response.headers?.get?.("last-modified") ?? null,
    };
  } catch (error) {
    throw fail(`could not read the body of ${url}: ${error instanceof Error ? error.message : String(error)}`, 4);
  }
}

async function readLists({ offlineDir = null, fetchImpl = fetch, sourcesConfig = {} }) {
  const read = {};
  if (offlineDir) {
    for (const spec of LIST_SPECS) {
      const config = sourcesConfig[spec.id] ?? {};
      const file = join(offlineDir, config.file ?? spec.file);
      if (!existsSync(file)) throw fail(`${spec.id}: missing offline source ${file}`, 4);
      let bytes;
      try {
        bytes = readFileSync(file);
      } catch (error) {
        throw fail(`${spec.id}: cannot read ${file}: ${String(error).slice(0, 160)}`, 4);
      }
      if (bytes.length === 0) throw fail(`${spec.id}: offline source ${file} is empty`, 4);
      read[spec.id] = { bytes, lastModified: null, offlineSourceDate: config.sourceDate ?? null };
    }
    return read;
  }
  const fetched = await Promise.all(
    LIST_SPECS.map(async (spec) => {
      try {
        return [spec.id, await fetchBytes(spec.url, fetchImpl)];
      } catch (error) {
        if (error instanceof RefreshError) throw error;
        throw fail(`${spec.id}: ${error instanceof Error ? error.message : String(error)}`, 4);
      }
    }),
  );
  for (const [id, value] of fetched) read[id] = { ...value, offlineSourceDate: null };
  return read;
}

function lastModifiedDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function readDateOrRefuse(id, value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw fail(`${id}: could not read a list date (got ${JSON.stringify(value)})`, 4);
  }
  return value;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* refresh                                                                                                           */
/* ---------------------------------------------------------------------------------------------------------------- */

/**
 * Read SDN/EU/UK, rebuild the index and (unless `write: false`) write it plus one JSONL line. Throws
 * `RefreshError` with exitCode 3 for an SDN drop and 4 for an unreadable list; nothing is written then.
 */
export async function refreshSanctionedAddresses({
  offlineDir = null,
  readDate = new Date().toISOString().slice(0, 10),
  out = DEFAULT_INDEX,
  jsonl = DEFAULT_JSONL,
  runAt = new Date().toISOString(),
  fetchImpl = fetch,
  write = true,
} = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(readDate)) throw fail(`invalid --read-date ${readDate}`, 2);
  const runAtDate = new Date(runAt);
  if (Number.isNaN(runAtDate.getTime())) throw fail(`invalid --run-at ${runAt}`, 2);

  const sourcesConfig =
    offlineDir && existsSync(join(offlineDir, "sources.json"))
      ? JSON.parse(readFileSync(join(offlineDir, "sources.json"), "utf8"))
      : {};

  const baseline = loadBaseline({ jsonlPath: jsonl, indexPath: out });
  const unPrev = baseline?.record?.un;
  if (!unPrev || !unPrev.sourceDate || !unPrev.sha256) {
    throw fail(
      "no previous UN record to carry forward: this job never fetches the UN list. Seed " +
        "docs/state/sanctions/address-refresh.jsonl from the committed index first",
      2,
    );
  }

  const read = await readLists({ offlineDir, fetchImpl, sourcesConfig });
  const sdnBytes = read["ofac-sdn"].bytes;
  const euBytes = read["eu-fsf-consolidated"].bytes;
  const ukBytes = read["uk-sanctions-list"].bytes;
  const sdnText = sdnBytes.toString("utf8");
  const euText = euBytes.toString("utf8");
  const ukText = ukBytes.toString("utf8");

  let ofac;
  let eu;
  let uk;
  try {
    ofac = parseOfacAddresses(sdnText);
    eu = parseEuAddresses(euText);
    uk = parseUkAddresses(ukText);
  } catch (error) {
    throw fail(`refusing to rewrite the index: a list could not be parsed — ${error instanceof Error ? error.message : String(error)}`, 4);
  }

  const sdnDate = readDateOrRefuse(
    "ofac-sdn",
    read["ofac-sdn"].offlineSourceDate ?? lastModifiedDate(read["ofac-sdn"].lastModified),
  );
  const euDate = readDateOrRefuse("eu-fsf-consolidated", read["eu-fsf-consolidated"].offlineSourceDate ?? parseEuGenerationDate(euText));
  const ukDate = readDateOrRefuse("uk-sanctions-list", read["uk-sanctions-list"].offlineSourceDate ?? parseUkReportDate(ukText));

  const sources = {
    "ofac-sdn": { url: SDN_CSV_URL, sourceDate: sdnDate, readDate, sha256: sha256(sdnBytes), bytes: sdnBytes.length },
    "eu-fsf-consolidated": { url: EU_XML_URL, sourceDate: euDate, readDate, sha256: sha256(euBytes), bytes: euBytes.length },
    "uk-sanctions-list": { url: UK_CSV_URL, sourceDate: ukDate, readDate, sha256: sha256(ukBytes), bytes: ukBytes.length },
    "un-consolidated": {
      url: UN_XML_URL,
      sourceDate: unPrev.sourceDate,
      readDate,
      sha256: unPrev.sha256,
      bytes: typeof unPrev.bytes === "number" ? unPrev.bytes : 0,
    },
  };

  let built;
  try {
    built = buildAddressIndex({
      ofac,
      eu,
      uk,
      un: {
        addresses: [],
        note: unPrev.note ?? `not fetched by the refresh; last verified 0 addresses on ${unPrev.sourceDate}`,
        skipped: true,
      },
      sources,
      readDate,
      generatedBy: "scripts/refresh-sanctioned-addresses.mjs (#2112)",
    });
  } catch (error) {
    throw fail(`refusing to rewrite the index: ${error instanceof Error ? error.message : String(error)}`, 4);
  }

  const newSdn = built.meta.lists["ofac-sdn"];
  const prevSdn = baseline?.record?.lists?.["ofac-sdn"];
  if (prevSdn) {
    if (Number.isFinite(prevSdn.addresses) && newSdn.addresses < prevSdn.addresses) {
      throw fail(
        `SDN addresses dropped from ${prevSdn.addresses} to ${newSdn.addresses}; refusing to rewrite the screen`,
        3,
      );
    }
    if (Number.isFinite(prevSdn.entries) && newSdn.entries < prevSdn.entries) {
      throw fail(`SDN entries dropped from ${prevSdn.entries} to ${newSdn.entries}; refusing to rewrite the screen`, 3);
    }
  }

  const lists = {};
  for (const id of LIST_IDS) {
    const meta = built.meta.lists[id];
    lists[id] = {
      ...listCounts(meta, id),
      listDate: meta.sourceDate,
      sha256: meta.sha256,
      bytes: meta.bytes,
      source: meta.source,
      licence: LISTS[id].licence,
      ok: true,
    };
  }

  const newVsPrevious = {};
  for (const id of LIST_IDS) {
    newVsPrevious[id] = delta(lists[id], baseline?.record?.lists?.[id]);
  }

  const record = {
    runAt: runAtDate.toISOString(),
    readDate,
    lists,
    unSkipped: true,
    un: {
      skipped: true,
      addresses: 0,
      reason: UN_SKIP_REASON,
      source: UN_XML_URL,
      sourceDate: unPrev.sourceDate,
      sha256: unPrev.sha256,
      bytes: typeof unPrev.bytes === "number" ? unPrev.bytes : 0,
      note: unPrev.note ?? null,
      licence: UN_LICENCE,
    },
    newVsPrevious,
    licenceNote: LICENCE_NOTE,
    countsNote: COUNTS_NOTE,
  };

  const text = renderAddressIndexModule(built);

  if (write) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    mkdirSync(dirname(jsonl), { recursive: true });
    const existing = existsSync(jsonl) ? readFileSync(jsonl, "utf8") : "";
    const separator = existing && !existing.endsWith("\n") ? "\n" : "";
    appendFileSync(jsonl, `${separator}${JSON.stringify(record)}\n`);
  }

  return {
    record,
    meta: built.meta,
    text,
    out,
    jsonl,
    baseline: baseline?.source ?? null,
    wrote: Boolean(write),
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* --check: committed index vs the last snapshot, offline                                                           */
/* ---------------------------------------------------------------------------------------------------------------- */

export function checkAddressIndex({ jsonl = DEFAULT_JSONL, index = DEFAULT_INDEX } = {}) {
  if (!existsSync(index)) throw fail(`no committed index at ${index}`, 2);
  const meta = parseIndexMeta(readFileSync(index, "utf8"));
  if (!meta) throw fail(`cannot read the metadata of the committed index at ${index}`, 2);
  const last = readLastJsonl(jsonl);
  if (!last || !last.lists) throw fail(`no snapshot line at ${jsonl} to compare against`, 2);

  const problems = [];
  if (last.unSkipped !== true) problems.push(`snapshot line does not record unSkipped: true (got ${JSON.stringify(last.unSkipped)})`);
  for (const id of LIST_IDS) {
    const now = meta.lists?.[id];
    const prev = last.lists?.[id];
    if (!now || !prev) {
      problems.push(`${id}: missing from the ${now ? "snapshot" : "index"}`);
      continue;
    }
    const want = listCounts(now, id);
    for (const field of ["entries", "addresses", "clauses"]) {
      if (want[field] === undefined || want[field] === null) continue;
      if (prev[field] !== want[field]) problems.push(`${id}: snapshot ${field} ${prev[field]} != index ${want[field]}`);
    }
    if (prev.sha256 !== now.sha256) problems.push(`${id}: snapshot sha256 ${prev.sha256} != index ${now.sha256}`);
    if (prev.listDate !== now.sourceDate) problems.push(`${id}: snapshot listDate ${prev.listDate} != index sourceDate ${now.sourceDate}`);
    if (prev.source !== now.source) problems.push(`${id}: snapshot source ${prev.source} != index source ${now.source}`);
  }
  if (last.readDate !== meta.readDate) problems.push(`snapshot readDate ${last.readDate} != index readDate ${meta.readDate}`);
  if ((meta.un?.addresses ?? 0) !== 0) problems.push(`index records ${meta.un?.addresses} UN addresses; the refresh expects 0`);
  if (last.un?.addresses !== 0) problems.push(`snapshot records ${last.un?.addresses} UN addresses; the refresh expects 0`);
  return { ok: problems.length === 0, problems, meta, snapshot: last };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function describeCounts(record) {
  const sdn = record.lists["ofac-sdn"];
  const eu = record.lists["eu-fsf-consolidated"];
  const uk = record.lists["uk-sanctions-list"];
  return (
    `SDN ${sdn.entries} entries / ${sdn.clauses} clauses / ${sdn.addresses} distinct; ` +
    `EU ${eu.addresses} addresses on ${eu.entries} entities (${eu.entities?.join(", ")}); ` +
    `UK ${uk.addresses} addresses on ${uk.entries} entity; UN skipped (${record.un.addresses})`
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "refresh-sanctioned-addresses: refresh the address index from SDN/EU/UK (the UN is never fetched)\n" +
        "  node scripts/refresh-sanctioned-addresses.mjs [--offline-dir <dir>] [--read-date YYYY-MM-DD] [--out <file>] [--jsonl <file>]\n" +
        "  node scripts/refresh-sanctioned-addresses.mjs --check [--out <file>] [--jsonl <file>]",
    );
    return;
  }
  if (args.mode === "check") {
    const result = checkAddressIndex({ jsonl: args.jsonl, index: args.out });
    if (!result.ok) {
      for (const problem of result.problems) console.error(`sanctioned-addresses-refresh: --check ${problem}`);
      process.exit(1);
    }
    console.log(`sanctioned-addresses-refresh: --check ok — ${args.out} matches ${args.jsonl} at ${result.meta.readDate}`);
    return;
  }
  const result = await refreshSanctionedAddresses({
    offlineDir: args.offlineDir,
    readDate: args.readDate ?? new Date().toISOString().slice(0, 10),
    out: args.out,
    jsonl: args.jsonl,
    runAt: args.runAt ?? new Date().toISOString(),
  });
  console.log(`sanctioned-addresses-refresh: ${describeCounts(result.record)}`);
  console.log(
    `  read ${result.record.readDate} · wrote ${result.out} · appended ${result.jsonl} · ` +
      `baseline ${result.baseline ?? "none (first recorded snapshot)"}`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    const message = error instanceof RefreshError ? error.message : error?.stack ?? String(error);
    console.error(`sanctioned-addresses-refresh: ${message}`);
    process.exit(error instanceof RefreshError ? error.exitCode : 2);
  });
}
