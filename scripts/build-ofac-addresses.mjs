#!/usr/bin/env node
/**
 * Build the stored wallet-address screen dataset for the `ofac-addresses` hosted handler (#2103).
 *
 * The Treasury SDN list carries crypto addresses only as free-text remarks:
 *   Digital Currency Address - <PREFIX> <ADDRESS>
 * Sometimes repeated and sometimes prefixed `alt.`. On the 2026-12-18 SDN.CSV (sha256 067395a4…) the clause
 * appears on 114 entries and yields 521 complete addresses across 16 prefixes. Words such as USDT and USDC are
 * token tickers, not chains — the screen reports the prefix as printed and infers the chain from the address form.
 *
 *   node scripts/build-ofac-addresses.mjs
 *   node scripts/build-ofac-addresses.mjs --csv /tmp/SDN.CSV --source-date 2026-12-18 \
 *     --built-at 2026-12-26T21:55:00Z --out apps/console/data/ofac-addresses.json \
 *     --fixture-out apps/console/tests/fixtures/ofac-sdn-address-rows.csv
 *
 * The offline form is deterministic: identical CSV bytes produce identical snapshot bytes. A CSV with zero
 * Digital Currency Address clauses is a parser failure and exits non-zero without touching the committed file.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseCsv } from "./build-sanctions-index.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE_URL =
  "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV";
export const SOURCE_LABEL = "OFAC SDN";
export const LICENCE = "public domain (US Government work)";
export const DEFAULT_OUT = join(ROOT, "apps", "console", "data", "ofac-addresses.json");
const FETCH_TIMEOUT_MS = 180_000;

/** The one free-text clause shape the SDN remarks carry. Complete addresses are 20+ alphanumerics. */
const DIGITAL_CURRENCY_CLAUSE = /Digital Currency Address\s*-\s*([A-Za-z0-9]+)\s+([A-Za-z0-9]{20,})/g;

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function collapse(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function compareText(a, b) {
  return a === b ? 0 : a < b ? -1 : 1;
}

/** Publisher Program cell: `IRAN] [SDGT] [IRGC] [IFSR` → `[IRAN, SDGT, IRGC, IFSR]`; `-0-` is empty. */
export function parseOfacPrograms(raw) {
  const text = collapse(raw);
  if (!text || text === "-0-") return [];
  const seen = new Set();
  const programs = [];
  for (const part of text.split(/[\[\]]+/)) {
    const code = collapse(part);
    if (!code || code === "-0-") continue;
    const key = code.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    programs.push(code);
  }
  return programs;
}

const OFAC_KINDS = { individual: "individual", vessel: "vessel", aircraft: "aircraft", entity: "entity" };

function entryKind(raw) {
  return OFAC_KINDS[collapse(raw).toLowerCase()] ?? "unknown";
}

/** `a.k.a. 'NAME'` / `f.k.a.` / `n.k.a.` aliases in the remarks; the primary name is never repeated. */
export function parseAliases(remarks, primaryName) {
  const seen = new Set([primaryName.toLowerCase()]);
  const aliases = [];
  for (const match of String(remarks ?? "").matchAll(/(?:a\.k\.a\.|f\.k\.a\.|n\.k\.a\.)\s*['"]([^'"]+)['"]/gi)) {
    const alias = collapse(match[1]);
    if (!alias) continue;
    const key = alias.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    aliases.push(alias);
  }
  return aliases;
}

/** The complete Digital Currency Address clauses in one Remarks field, in the order printed. */
export function parseDigitalCurrencyClauses(remarks) {
  const clauses = [];
  for (const match of String(remarks ?? "").matchAll(DIGITAL_CURRENCY_CLAUSE)) {
    clauses.push({ prefix: match[1], address: match[2] });
  }
  return clauses;
}

/**
 * Parse the SDN CSV rows into the stored entries and address listings. Rows without a clause are ignored; a file
 * that yields zero clauses throws rather than shipping an empty screen ("no address match" must mean the parser
 * ran, not that the format changed).
 */
export function parseSdnAddressRows(csvText) {
  const rows = parseCsv(csvText);
  const entries = new Map();
  const clauses = [];
  const sourceRows = [];
  for (const row of rows) {
    if (row.length < 12) continue;
    const entNum = collapse(row[0]);
    if (!/^\d+$/.test(entNum)) continue;
    const remarks = row[11] ?? "";
    const found = parseDigitalCurrencyClauses(remarks);
    if (found.length === 0) continue;
    const name = collapse(row[1]);
    if (!name) continue;
    if (!entries.has(entNum)) {
      entries.set(entNum, {
        ent_num: entNum,
        name,
        type: entryKind(row[2]),
        programs: parseOfacPrograms(row[3]),
        aliases: parseAliases(remarks, name),
      });
    }
    for (const clause of found) {
      clauses.push({ ent_num: entNum, prefix: clause.prefix, address: clause.address });
    }
    sourceRows.push(row);
  }
  if (entries.size === 0 || clauses.length === 0) {
    throw new Error("parsed zero Digital Currency Address clauses from the SDN remarks");
  }
  const sortedEntries = [...entries.values()].sort((a, b) => {
    const diff = Number(a.ent_num) - Number(b.ent_num);
    return diff !== 0 ? diff : compareText(a.ent_num, b.ent_num);
  });
  return { rows: sourceRows, entries: sortedEntries, clauses };
}

function serializeSnapshot(dataset) {
  const head = [
    `  "schemaVersion": ${dataset.schemaVersion},`,
    `  "dataset": ${JSON.stringify(dataset.dataset)},`,
    `  "source": ${JSON.stringify(dataset.source, null, 2).replace(/\n/g, "\n  ")},`,
    `  "builtAt": ${JSON.stringify(dataset.builtAt)},`,
    `  "snapshot_date": ${JSON.stringify(dataset.snapshot_date)},`,
    `  "counts": ${JSON.stringify(dataset.counts)},`,
  ];
  const lines = ["{", ...head, '  "entries": ['];
  dataset.entries.forEach((entry, index) => {
    lines.push(`    ${JSON.stringify(entry)}${index === dataset.entries.length - 1 ? "" : ","}`);
  });
  lines.push("  ],", '  "clauses": [');
  dataset.clauses.forEach((clause, index) => {
    lines.push(`    ${JSON.stringify(clause)}${index === dataset.clauses.length - 1 ? "" : ","}`);
  });
  lines.push("  ]", "}", "");
  return lines.join("\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

/** The address-bearing SDN rows, serialised as a CSV fixture so the test parses the current publisher bytes' rows. */
export function serializeCsvRows(rows) {
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** Build the committed snapshot object and its deterministic text from the SDN CSV bytes. */
export function buildOfacAddresses({ bytes, sourceDate, builtAt }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) throw new Error(`invalid source date "${sourceDate}"`);
  const digest = sha256(bytes);
  const { rows, entries, clauses } = parseSdnAddressRows(bytes.toString("utf8"));
  const prefixes = new Set(clauses.map((clause) => clause.prefix));
  const listVersion = `ofac-sdn@${sourceDate}+${digest.slice(0, 12)}`;
  const dataset = {
    schemaVersion: 1,
    dataset: "ofac-addresses",
    source: {
      id: "ofac-sdn",
      label: SOURCE_LABEL,
      url: SOURCE_URL,
      licence: LICENCE,
      sha256: digest,
      sourceDate,
      listVersion,
      bytes: bytes.length,
    },
    builtAt,
    snapshot_date: sourceDate,
    counts: {
      entries: entries.length,
      clauses: clauses.length,
      prefixes: prefixes.size,
    },
    entries,
    clauses,
  };
  return { dataset, text: serializeSnapshot(dataset), fixtureText: serializeCsvRows(rows) };
}

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

function httpDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

async function main() {
  const args = process.argv.slice(2);
  const csvPath = option(args, "--csv");
  const outPath = resolve(option(args, "--out") ?? DEFAULT_OUT);
  const fixtureOut = option(args, "--fixture-out");
  const builtAt = option(args, "--built-at") ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(builtAt))) {
    console.error(`ofac-addresses: --built-at is not a parseable timestamp: ${builtAt}`);
    process.exit(2);
  }

  let bytes;
  let sourceDate = option(args, "--source-date");
  if (csvPath) {
    bytes = readFileSync(resolve(csvPath));
    if (!sourceDate) {
      console.error("ofac-addresses: --csv needs --source-date YYYY-MM-DD so an offline run does not invent a date");
      process.exit(2);
    }
  } else {
    let response;
    try {
      response = await fetch(SOURCE_URL, {
        redirect: "follow",
        headers: { "user-agent": "paystage-ofac-addresses/1.0 (+https://paystage.xyz)" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      console.error(`ofac-addresses: upstream fetch failed: ${error?.message ?? error}`);
      process.exit(1);
    }
    if (!response.ok) {
      console.error(`ofac-addresses: upstream answered HTTP ${response.status} ${response.statusText}`.trim());
      process.exit(1);
    }
    bytes = Buffer.from(await response.arrayBuffer());
    sourceDate = sourceDate ?? httpDate(response.headers.get("last-modified"));
    if (!sourceDate) {
      console.error("ofac-addresses: upstream gave no Last-Modified date; pass --source-date");
      process.exit(1);
    }
  }

  const { dataset, text, fixtureText } = buildOfacAddresses({ bytes, sourceDate, builtAt });
  writeFileSync(outPath, text);
  if (fixtureOut) writeFileSync(resolve(fixtureOut), fixtureText);
  console.log(
    `ofac-addresses: ${dataset.counts.clauses} clauses on ${dataset.counts.entries} entries across ${dataset.counts.prefixes} prefixes, ` +
      `${dataset.source.listVersion}, sha256 ${dataset.source.sha256.slice(0, 16)}…`,
  );
  console.log(`  wrote ${outPath}${fixtureOut ? ` and ${resolve(fixtureOut)}` : ""}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`ofac-addresses: ${error?.stack ?? error}`);
    process.exit(2);
  });
}
