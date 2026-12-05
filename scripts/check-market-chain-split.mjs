#!/usr/bin/env node
/**
 * #691's guard: the weekly per-chain split series is append-only, derived, and honest about what it cannot count.
 *
 * Static, committed bytes only, no network. Checked in both ci-local passes:
 *
 *  1. every JSONL line parses, is one ISO week, weeks are unique and ascending, and the JSON projection is the
 *     JSONL's own projection (a hand edit to either side is red);
 *  2. every row's arithmetic re-derives from its seller rows (`rowProblems`): counted + not measured = total,
 *     counted sellers are single-chain and not shared, and every non-counted per-chain cell is `null` with
 *     `not measured` — **a zero in a cell the capture cannot count fails here**;
 *  3. each chain's aggregate re-derives from the seller rows, and a chain with no counted seller publishes
 *     `null`, not 0;
 *  4. the page and API read the committed series, the cell formatter returns `not measured` for a null, and the
 *     x402 multi-chain share stays explicitly `not measured` until it is actually measured.
 *
 *   node scripts/check-market-chain-split.mjs        # 0 pass · 1/10 fail · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { rowProblems, SCHEMA } from "./lib/market-chain-split.mjs";
import { measuredProblems } from "./lib/market-chain-split-measured.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  jsonl: join(ROOT, "apps/console/src/lib/market-chain-split.generated.jsonl"),
  json: join(ROOT, "apps/console/src/lib/market-chain-split.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/market-chain-split.ts"),
  page: join(ROOT, "apps/console/src/app/market/chain-split/page.tsx"),
  api: join(ROOT, "apps/console/src/app/api/market/chain-split/route.ts"),
  lab: join(ROOT, "apps/console/src/app/lab/page.tsx"),
  test: join(ROOT, "apps/console/tests/market-chain-split.test.ts"),
  measured: join(ROOT, "apps/console/src/lib/market-chain-split-measured.generated.json"),
  measuredLib: join(ROOT, "scripts/lib/market-chain-split-measured.mjs"),
};

const failures = [];
const fail = (message) => failures.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const readJson = (path, label) => {
  const text = read(path, label);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
};

const jsonl = read(FILES.jsonl, "the committed series");
const rows = [];
if (jsonl) {
  for (const [index, line] of jsonl.split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      fail(`series line ${index + 1} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
if (rows.length === 0) fail("the series has no rows");
const weeks = new Set();
let previous = "";
for (const row of rows) {
  if (weeks.has(row.week)) fail(`duplicate week ${row.week} — the series is append-only and one row per week`);
  weeks.add(row.week);
  if (previous && String(row.week) <= previous) fail(`weeks are not strictly ascending: ${previous} then ${row.week}`);
  previous = String(row.week);
  for (const problem of rowProblems(row)) fail(`week ${row.week}: ${problem}`);
  if (row.x402Share?.status !== "not measured") {
    fail(`week ${row.week}: the x402 multi-chain share is published as ${JSON.stringify(row.x402Share?.status)} without a measurement`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.capture?.used?.at))) fail(`week ${row.week}: capture date is missing`);
  if (!String(row.capture?.used?.file ?? "").startsWith("docs/state/market-snapshots/")) {
    fail(`week ${row.week}: the capture file is not a market-snapshots path`);
  }
}

const projection = readJson(FILES.json, "the generated JSON projection");
if (projection && rows.length > 0) {
  if (projection.schema !== SCHEMA) fail(`projection schema is ${JSON.stringify(projection.schema)}`);
  const expectedWeeks = rows.slice().sort((a, b) => String(a.week).localeCompare(String(b.week)));
  const actualWeeks = Array.isArray(projection.weeks) ? projection.weeks : [];
  if (JSON.stringify(actualWeeks.map((row) => row.week)) !== JSON.stringify(expectedWeeks.map((row) => row.week))) {
    fail("the JSON projection's weeks are not the JSONL's weeks");
  }
  /**
   * A week row may carry the #782 `measured` block. It is not part of the append-only JSONL, so compare the
   * row itself with `measured` stripped, then validate the block separately below. */
  const stripMeasured = (row) => {
    const { measured: _measured, ...rest } = row;
    return rest;
  };
  if (JSON.stringify(stripMeasured(projection.latest)) !== JSON.stringify(expectedWeeks[expectedWeeks.length - 1])) {
    fail("the JSON projection's `latest` is not the last row of the series");
  }
  for (const row of actualWeeks) {
    const base = expectedWeeks.find((entry) => entry.week === row.week);
    if (!base || JSON.stringify(stripMeasured(row)) !== JSON.stringify(base)) fail(`projection ${row.week}: the row does not equal the committed JSONL row`);
  }
  for (const row of actualWeeks) {
    const problems = rowProblems(row);
    for (const problem of problems) fail(`projection ${row.week}: ${problem}`);
  }
}

const measured = readJson(FILES.measured, "the measured artefact");
if (measured) {
  for (const problem of measuredProblems(measured)) fail(`measured: ${problem}`);
  const match = rows.find((row) => row.capture?.used?.at === measured.capture?.at);
  if (!match) fail("the measured block is not joined to any capture week");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(measured.capture?.at))) fail("measured.capture.at is not a date");
  if (!(measured.coverage?.measuredSellers + measured.coverage?.notMeasuredSellers === measured.sellers.length)) {
    fail("measured coverage does not add up");
  }
}
const measuredLib = read(FILES.measuredLib, "the measured derivation");
if (measuredLib && /\bfetch\s*\(/.test(measuredLib)) fail("the pure measured module calls fetch — it must stay testable with committed bytes");

const lib = read(FILES.lib, "the read-side model");
if (lib) {
  if (!/market-chain-split\.generated\.json/.test(lib)) fail("the read-side model does not import the committed series");
  if (!/NOT_MEASURED\s*=\s*"not measured"/.test(lib)) fail("the model has no `not measured` label");
  if (!/incomeUsd === null \? NOT_MEASURED/.test(lib)) fail("the cell formatter does not turn a null into `not measured`");
  if (!/formatChainCell/.test(lib)) fail("the model has no per-chain cell formatter");
  if (/\bdivide\b|incomeUsd\s*\/\s*chains/i.test(lib)) fail("the model appears to allocate income across chains");
}

const page = read(FILES.page, "the per-chain split page");
if (page) {
  if (!/market-chain-split/.test(page)) fail("the page does not import the committed series model");
  if (!/formatChainCell/.test(page)) fail("the page does not use the null-safe cell formatter");
  if (!/not measured/i.test(page)) fail("the page does not say `not measured`");
  if (!/\/api\/market\/chain-split/.test(page)) fail("the page does not link the API route");
  if (!/capture/.test(page) || !/week/i.test(page)) fail("the page does not name its capture and week");
  if (/incomeUsd\s*:\s*0\b/.test(page)) fail("the page contains a literal zero income");
  if (/\$\s*[0-9]/.test(page)) fail("the page holds a typed dollar figure instead of reading the series");
  if (!/measured/i.test(page)) fail("the page does not render the measured block");
}

const api = read(FILES.api, "the chain-split API route");
if (api) {
  if (!/CHAIN_SPLIT/.test(api)) fail("the API route does not serve the committed series");
  if (!/market-chain-split/.test(api)) fail("the API route does not import the read-side model");
  if (!/force-static/.test(api)) fail("the API route is not static");
}

const lab = read(FILES.lab, "the lab page");
if (lab && !/\/market\/chain-split/.test(lab)) fail("the lab page does not link the per-chain split");

const test = read(FILES.test, "the split's read-side test");
if (test) {
  if (!/NOT_MEASURED/.test(test)) fail("the read-side test does not pin the not-measured label");
  if (!/incomeUsd\).toBeNull/.test(test)) fail("the read-side test does not pin a null per-chain cell");
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`check-market-chain-split: ${failure}`);
  console.error(`\ncheck-market-chain-split: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log(`check-market-chain-split: ${rows.length} week(s), ${rows[0]?.sellers?.length ?? 0} sellers in the latest row — append-only, derived, gaps labelled`);
