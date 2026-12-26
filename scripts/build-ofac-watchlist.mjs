#!/usr/bin/env node
/**
 * Build the stored OFAC watchlist dataset used by the `dataset:ofac-watchlist` hosted handler (#2091).
 *
 * The Treasury host publishes the SDN list as one 5.87 MB CSV with no query API. Fetching it per paid call is
 * impossible under the 64 KB reply cap and would put a third-party request on every buyer's path, so the handler
 * matches against this committed snapshot instead. The file records the source URL, its SHA-256, the publisher's
 * date and a list version so every match can name the exact bytes it was made from.
 *
 *   node scripts/build-ofac-watchlist.mjs
 *   node scripts/build-ofac-watchlist.mjs --csv /tmp/SDN.CSV --source-date 2026-12-18 --built-at 2026-12-26T19:20:00Z
 *
 * The second form is offline and deterministic: it reads a CSV already on disk and writes the same JSON shape.
 * A failed live fetch exits non-zero without touching the committed file.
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
export const DEFAULT_OUT = join(ROOT, "apps", "console", "data", "ofac-watchlist.json");
const FETCH_TIMEOUT_MS = 180_000;

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function collapse(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function compareText(a, b) {
  return a === b ? 0 : a < b ? -1 : 1;
}

/** The SDN Program cell joins codes with `] [`; strip brackets and dedupe (`NPWMD] [IFSR` → NPWMD, IFSR). */
export function parseOfacPrograms(raw) {
  const text = String(raw ?? "").trim();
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
  programs.sort((a, b) => compareText(a.toLowerCase(), b.toLowerCase()) || compareText(a, b));
  return programs;
}

const OFAC_KINDS = { individual: "individual", vessel: "vessel", aircraft: "aircraft", entity: "entity" };

/** Parse the publisher's 12-column SDN CSV into the stored records. Nothing is invented for a blank field. */
export function parseOfacWatchlistCsv(csvText) {
  const records = [];
  for (const row of parseCsv(csvText)) {
    if (row.length < 12) continue;
    const entityId = collapse(row[0]);
    if (!/^\d+$/.test(entityId)) continue;
    const name = collapse(row[1]);
    if (!name) continue;
    const remarks = row[11] ?? "";
    const aliases = [];
    const seen = new Set([name.toLowerCase()]);
    for (const match of remarks.matchAll(/(?:a\.k\.a\.|f\.k\.a\.|n\.k\.a\.)\s*['"]([^'"]+)['"]/gi)) {
      const alias = collapse(match[1]);
      if (!alias) continue;
      const key = alias.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      aliases.push(alias);
    }
    aliases.sort((a, b) => compareText(a.toLowerCase(), b.toLowerCase()) || compareText(a, b));
    const kind = OFAC_KINDS[collapse(row[2]).toLowerCase()] ?? "unknown";
    records.push({
      id: `ofac-sdn:${entityId}`,
      name,
      aliases,
      programs: parseOfacPrograms(row[3]),
      kind,
    });
  }
  return records;
}

function serializeDataset(dataset) {
  const head = [
    `  "schemaVersion": ${dataset.schemaVersion},`,
    `  "dataset": ${JSON.stringify(dataset.dataset)},`,
    `  "source": ${JSON.stringify(dataset.source, null, 2).replace(/\n/g, "\n  ")},`,
    `  "builtAt": ${JSON.stringify(dataset.builtAt)},`,
    `  "recordCount": ${dataset.recordCount},`,
  ];
  const lines = ["{", ...head, '  "records": ['];
  dataset.records.forEach((record, index) => {
    lines.push(`    ${JSON.stringify(record)}${index === dataset.records.length - 1 ? "" : ","}`);
  });
  lines.push("  ]", "}", "");
  return lines.join("\n");
}

/** Build the committed dataset object and its deterministic text from the SDN CSV bytes. */
export function buildOfacWatchlist({ bytes, sourceDate, builtAt }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) throw new Error(`invalid source date "${sourceDate}"`);
  const digest = sha256(bytes);
  const records = parseOfacWatchlistCsv(bytes.toString("utf8"));
  if (records.length === 0) throw new Error("parsed zero OFAC SDN records");
  const listVersion = `ofac-sdn@${sourceDate}+${digest.slice(0, 12)}`;
  const dataset = {
    schemaVersion: 1,
    dataset: "ofac-watchlist",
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
    recordCount: records.length,
    records,
  };
  return { dataset, text: serializeDataset(dataset) };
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
  const builtAt = option(args, "--built-at") ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(builtAt))) {
    console.error(`ofac-watchlist: --built-at is not a parseable timestamp: ${builtAt}`);
    process.exit(2);
  }

  let bytes;
  let sourceDate = option(args, "--source-date");
  if (csvPath) {
    bytes = readFileSync(resolve(csvPath));
    if (!sourceDate) {
      console.error("ofac-watchlist: --csv needs --source-date YYYY-MM-DD so an offline run does not invent a date");
      process.exit(2);
    }
  } else {
    let response;
    try {
      response = await fetch(SOURCE_URL, {
        redirect: "follow",
        headers: { "user-agent": "paystage-ofac-watchlist/1.0 (+https://paystage.xyz)" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      console.error(`ofac-watchlist: fetch failed: ${String(error?.message ?? error)}`);
      process.exit(1);
    }
    if (!response.ok) {
      console.error(`ofac-watchlist: upstream answered HTTP ${response.status} ${response.statusText}`.trim());
      process.exit(1);
    }
    bytes = Buffer.from(await response.arrayBuffer());
    sourceDate = sourceDate ?? httpDate(response.headers.get("last-modified"));
    if (!sourceDate) {
      console.error("ofac-watchlist: upstream gave no Last-Modified date; pass --source-date");
      process.exit(1);
    }
  }

  const { dataset, text } = buildOfacWatchlist({ bytes, sourceDate, builtAt });
  writeFileSync(outPath, text);
  console.log(
    `ofac-watchlist: ${dataset.recordCount.toLocaleString("en-US")} records, ${dataset.source.bytes.toLocaleString("en-US")} source bytes, ` +
      `${dataset.source.listVersion}, sha256 ${dataset.source.sha256.slice(0, 16)}…`,
  );
  console.log(`  wrote ${outPath}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`ofac-watchlist: ${error?.stack ?? error}`);
    process.exit(2);
  });
}
