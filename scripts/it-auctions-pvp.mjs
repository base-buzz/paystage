#!/usr/bin/env node
/**
 * Ingest one Italian court's judicial-auction lots from the official Portale delle Vendite
 * Pubbliche (PVP) and write them as one normalised JSON file.
 *
 *   node scripts/it-auctions-pvp.mjs --codice 0151460094 --from 2026-12-03 \
 *     --out data/it-auctions/milano-lots.json
 *
 * The search page is a JS app; the JSON behind it is public. This script calls the same
 * endpoints the page calls, with no cookie, login or subscription:
 *
 *   POST /ric-.../ric-ms/ricerca/vendite   -> the court's lot rows
 *   GET  /ve-.../ve-ms/vendite/{id}        -> one sale: RGE, cadastral, attachments
 *   GET  /ve-.../ve-ms/vendite/lotti/{id}/vendite-precedenti -> prior sale dates + prices
 *
 * Network happens here only. The parser is pure (`scripts/lib/it-auctions.mjs`) and the test
 * runs against committed fixtures.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  SCHEMA,
  outputMetadata,
  normaliseLot,
} from "./lib/it-auctions.mjs";

const PVP = "https://pvp.giustizia.it";
const VENDITE = `${PVP}/ve-3f723b85-986a1b71/ve-ms`;
const RICERCA = `${PVP}/ric-496b258c-986a1b71/ric-ms`;
const HEADERS = {
  "user-agent": "paystage-it-auctions-pilot/1 (one court; public data; contact via paystage.xyz)",
  "content-type": "application/json",
  accept: "application/json",
};

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const codice = option("codice", "0151460094");
const from = option("from", new Date().toISOString().slice(0, 10));
const out = resolve(option("out", "data/it-auctions/milano-lots.json"));
const concurrency = Math.max(1, Number(option("concurrency", "8")));
const limit = Number(option("limit", "0")) || Infinity;
/** Sale ids outside the window, included only to demonstrate the history shape. */
const historyExampleIds = (option("history-example", "") || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean)
  .map(Number);
const pageSize = 200;
const retrievedAt = new Date().toISOString();

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function json(url, init = {}) {
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(url, { ...init, headers: { ...HEADERS, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(45_000) });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < 4) await sleep(400 * attempt);
    }
  }
  throw lastError;
}

async function courtName() {
  const payload = await json(`${VENDITE}/tribunali`);
  const court = (payload.body ?? []).find((row) => row.codUfficio === codice);
  if (!court) throw new Error(`court ${codice} is not in the PVP tribunali list`);
  return court.nomeUfficio;
}

/** Newest-first pages until the page's oldest sale date is before the cutoff. */
async function searchRows() {
  const rows = [];
  for (let page = 0; ; page += 1) {
    const query = new URLSearchParams({ language: "it", page: String(page), size: String(pageSize) });
    query.append("sort", "dataOraVendita,desc");
    const payload = await json(`${RICERCA}/ricerca/vendite?${query}`, {
      method: "POST",
      body: JSON.stringify({ flagRicerca: 1, codiceTribunale: codice }),
    });
    const content = payload.body?.content ?? [];
    if (!content.length) break;
    rows.push(...content.filter((row) => row.dataVendita >= from));
    const oldest = content[content.length - 1]?.dataVendita;
    console.log(`search page ${page}: ${content.length} rows, oldest ${oldest}`);
    if (oldest < from) break;
    if (rows.length >= (payload.body?.totalElements ?? 0)) break;
  }
  return rows;
}

async function detail(row) {
  const sale = (await json(`${VENDITE}/vendite/${row.id}`)).body;
  if (!sale?.lotto?.idLotto) return { sale, prior: [] };
  const prior = (await json(`${VENDITE}/vendite/lotti/${sale.lotto.idLotto}/vendite-precedenti`)).body ?? [];
  return { sale, prior };
}

const name = await courtName();
const rows = (await searchRows())
  .sort((a, b) => String(a.dataOraVendita).localeCompare(String(b.dataOraVendita)))
  .slice(0, limit);
console.log(`court: ${name} (${codice}); ${rows.length} lots with sale date >= ${from}`);

const lots = new Array(rows.length);
let next = 0;
let done = 0;
async function worker() {
  while (next < rows.length) {
    const index = next++;
    const row = rows[index];
    try {
      const { sale, prior } = await detail(row);
      lots[index] = normaliseLot(sale, prior, retrievedAt);
    } catch (error) {
      console.error(`lot ${row.id} failed: ${error.message}`);
      lots[index] = null;
    }
    done += 1;
    if (done % 25 === 0 || done === rows.length) console.log(`  ${done}/${rows.length}`);
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));

const kept = lots.filter(Boolean);

const historyExamples = [];
for (const saleId of historyExampleIds) {
  const { sale, prior } = await detail({ id: saleId });
  const record = normaliseLot(sale, prior, retrievedAt);
  historyExamples.push({
    ...record,
    note:
      "Outside the ingest window. This record is here only to show the history field: the " +
      "same lot was offered on the dates below at the stated prices.",
  });
}

const payload = {
  schema: SCHEMA,
  generatedAt: retrievedAt,
  ...outputMetadata({ courtCode: codice, courtName: name, from, retrievedAt }),
  counts: {
    lots: kept.length,
    failed: lots.length - kept.length,
    withCadastral: kept.filter((lot) => lot.lot.cadastral.length > 0).length,
    withSaleNotice: kept.filter((lot) => lot.documents.some((document) => document.saleNotice)).length,
    withHistory: kept.filter((lot) => lot.history.length > 0).length,
    historyRows: kept.reduce((total, lot) => total + lot.history.length, 0),
    historyExamples: historyExamples.length,
    historyExamplesWithHistory: historyExamples.filter((lot) => lot.history.length > 0).length,
  },
  lots: kept,
  historyExamples,
};

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`);
console.log(`wrote ${out}: ${payload.counts.lots} lots, ${payload.counts.withHistory} with history`);
