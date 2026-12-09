#!/usr/bin/env node
/**
 * Generate `docs/state/holder-prospects.json` — active FDIC-insured institutions with total
 * assets under $10B, for the holder pitch (#744).
 *
 * Source: https://api.fdic.gov/banks/institutions (FDIC BankFind Suite), filters `ACTIVE:1`.
 * The API reports ASSET in thousands of dollars; the artefact stores dollars as `ASSET * 1000`.
 *
 *   node scripts/holder-prospects.mjs
 *   node scripts/holder-prospects.mjs --fetched-on 2026-12-09
 *   node scripts/holder-prospects.mjs --check        # offline validation of the committed file
 *
 * Deterministic by construction: records are sorted by FDIC certificate number, fields are
 * written in one fixed order, and the fetch date is an input (today's UTC date by default) that
 * is stored in the file. Re-running on the same date against the same API index reproduces it.
 *
 * Exit 0 written · 1 fetch/build/write failed · 2 the committed artefact is unreadable or invalid.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ASSET_CEILING_USD,
  FDIC_INSTITUTIONS_URL,
  buildArtefact,
  validateArtefact,
} from "./lib/holder-prospects.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = join(ROOT, "docs/state/holder-prospects.json");
const FIELDS = "NAME,CITY,STALP,ASSET,CERT,WEBADDR";
const PAGE_SIZE = 10_000;

function usage() {
  return [
    "usage: node scripts/holder-prospects.mjs [--out <path>] [--fetched-on YYYY-MM-DD] [--check]",
    "",
    "  --out         write the artefact here (default docs/state/holder-prospects.json)",
    "  --fetched-on  the date stored in the file (default: today, UTC)",
    "  --check       read the committed artefact, validate it offline, write nothing",
  ].join("\n");
}

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT, fetchedOn: new Date().toISOString().slice(0, 10), check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") { console.log(usage()); process.exit(0); }
    if (arg === "--check") { args.check = true; continue; }
    if (arg === "--out") {
      if (!argv[i + 1]) throw new Error("--out needs a path");
      args.out = resolve(argv[++i]);
      continue;
    }
    if (arg === "--fetched-on") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(argv[i + 1] ?? "")) throw new Error("--fetched-on needs YYYY-MM-DD");
      args.fetchedOn = argv[++i];
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

async function fetchPage(offset) {
  const params = new URLSearchParams({
    filters: "ACTIVE:1",
    fields: FIELDS,
    limit: String(PAGE_SIZE),
    offset: String(offset),
    format: "json",
  });
  const url = `${FDIC_INSTITUTIONS_URL}?${params.toString()}`;
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) {
    const body = (await response.text()).slice(0, 500).replace(/\s+/g, " ");
    throw new Error(`${url}: HTTP ${response.status} ${response.statusText} — ${body}`);
  }
  const body = await response.json();
  if (!Array.isArray(body.data)) throw new Error(`${url}: response has no data array`);
  return { url, body };
}

async function fetchAllActive() {
  const first = await fetchPage(0);
  const rows = first.body.data.map((entry) => entry.data);
  const total = Number(first.body.meta?.total ?? rows.length);
  let offset = rows.length;
  while (offset < total) {
    const next = await fetchPage(offset);
    const page = next.body.data.map((entry) => entry.data);
    if (!page.length) throw new Error(`${FDIC_INSTITUTIONS_URL}: offset ${offset} returned no rows but total is ${total}`);
    rows.push(...page);
    offset += page.length;
  }
  return { rows, total, index: first.body.meta?.index ?? null };
}

function runCheck(path) {
  let artefact;
  try {
    artefact = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`holder-prospects: cannot read ${path}: ${String(error).slice(0, 300)}`);
    process.exit(2);
  }
  const problems = validateArtefact(artefact);
  if (problems.length) {
    console.error(`holder-prospects: ${path} is invalid:`);
    for (const problem of problems.slice(0, 20)) console.error(`  - ${problem}`);
    process.exit(2);
  }
  console.log(`holder-prospects: ${path} valid — ${artefact.records.length} records under $10B, fetchedOn ${artefact.source.fetchedOn}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.check) { runCheck(args.out); return; }

  const { rows, total, index } = await fetchAllActive();
  if (rows.length !== total) throw new Error(`fetched ${rows.length} rows but the API reported ${total}`);
  const artefact = buildArtefact({ rows, fetchedOn: args.fetchedOn, index });
  const problems = validateArtefact(artefact);
  if (problems.length) throw new Error(`built artefact is invalid: ${problems.slice(0, 5).join("; ")}`);

  writeFileSync(args.out, `${JSON.stringify(artefact, null, 2)}\n`, "utf8");
  const c = artefact.counts;
  console.log(`holder-prospects: ${c.activeBanks} active banks -> ${c.under10b} under $10B`);
  console.log(`holder-prospects: ${c.under1b} under $1B + ${c.oneToTenB} at $1B-$10B; ${c.atLeast10b} at/above $10B; ${c.missingAssets} missing assets`);
  console.log(`holder-prospects: fetchedOn ${args.fetchedOn} · API index ${index?.name ?? "unknown"} · wrote ${args.out}`);
  console.log(`holder-prospects: ceiling $${ASSET_CEILING_USD.toLocaleString("en-US")}; exit 0`);
}

main().catch((error) => {
  console.error(`holder-prospects: ${error.message}`);
  process.exit(1);
});
