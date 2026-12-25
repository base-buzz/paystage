#!/usr/bin/env node
/**
 * #1178's guard: the market shape curve is append-only, derived, names its capture and outlier, and
 * the board renders five sparklines with the `of N sellers, M clear $X per week` sentence.
 *
 * Static, committed bytes only, no network. Checked in both ci-local passes:
 *
 *  1. every JSONL line parses, is one capture date, dates are unique and strictly ascending, and the
 *     JSON projection is the JSONL's own projection (a hand edit to either side is red);
 *  2. every row carries the five thresholds, non-increasing counts re-derive from the population, the
 *     capture date, and the named excluded outlier;
 *  3. the board component reads the committed series, draws one sparkline per threshold, and prints
 *     the sentence plus the capture date and the excluded outlier;
 *  4. the page mounts the component and the API serves the committed series.
 *
 *   node scripts/check-market-shape.mjs        # 0 pass · 1/10 fail · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { THRESHOLDS, rowProblems, SCHEMA } from "./lib/market-shape.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  jsonl: join(ROOT, "apps/console/src/lib/market-shape.generated.jsonl"),
  json: join(ROOT, "apps/console/src/lib/market-shape.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/market-shape.ts"),
  component: join(ROOT, "apps/console/src/components/board-site/MarketShapeCurve.tsx"),
  sections: join(ROOT, "apps/console/src/components/board-site/MarketSections.tsx"),
  page: join(ROOT, "apps/console/src/app/board-site/page.tsx"),
  api: join(ROOT, "apps/console/src/app/api/market/shape/route.ts"),
  generator: join(ROOT, "scripts/gen-market-shape.mjs"),
  pure: join(ROOT, "scripts/lib/market-shape.mjs"),
  scriptTest: join(ROOT, "scripts/market-shape.test.mjs"),
  consoleTest: join(ROOT, "apps/console/tests/market-shape.test.ts"),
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
const dates = new Set();
let previous = "";
for (const row of rows) {
  if (dates.has(row.at)) fail(`duplicate capture date ${row.at} — the series is append-only and one row per capture date`);
  dates.add(row.at);
  if (previous && String(row.at) <= previous) fail(`capture dates are not strictly ascending: ${previous} then ${row.at}`);
  previous = String(row.at);
  for (const problem of rowProblems(row)) fail(`capture ${row.at}: ${problem}`);
  if (!Array.isArray(row.population?.excluded) || row.population.excluded.length === 0) {
    fail(`capture ${row.at}: the excluded outlier is not named`);
  }
  if (!Array.isArray(row.thresholds) || JSON.stringify(row.thresholds.map((entry) => entry.thresholdUsd)) !== JSON.stringify(THRESHOLDS)) {
    fail(`capture ${row.at}: thresholds are not the five ${THRESHOLDS.join(", ")} values`);
  }
}

const projection = readJson(FILES.json, "the generated JSON projection");
if (projection && rows.length > 0) {
  if (projection.schema !== SCHEMA) fail(`projection schema is ${JSON.stringify(projection.schema)}`);
  const expected = rows.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const actual = Array.isArray(projection.series) ? projection.series : [];
  if (JSON.stringify(actual.map((row) => row.at)) !== JSON.stringify(expected.map((row) => row.at))) {
    fail("the JSON projection's series dates are not the JSONL's dates");
  }
  for (const row of expected) {
    const base = actual.find((entry) => entry.at === row.at);
    if (!base || JSON.stringify(base) !== JSON.stringify(row)) fail(`projection ${row.at}: the row does not equal the committed JSONL row`);
  }
  if (JSON.stringify(projection.latest) !== JSON.stringify(expected[expected.length - 1])) {
    fail("the JSON projection's latest is not the last row of the series");
  }
  if (JSON.stringify(projection.thresholds) !== JSON.stringify(THRESHOLDS)) {
    fail("the JSON projection's thresholds are not the five curve thresholds");
  }
  if (!Array.isArray(projection.gaps)) fail("the projection has no gaps list");
  for (const gap of projection.gaps ?? []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(gap?.at)) || !String(gap?.reason ?? "").trim()) {
      fail(`gap ${JSON.stringify(gap)} does not carry a date and a reason`);
    }
  }
}

const pure = read(FILES.pure, "the pure derivation");
if (pure) {
  if (/\bfetch\s*\(/.test(pure)) fail("the pure module calls fetch — it must stay testable with committed bytes");
  for (const threshold of THRESHOLDS) {
    if (!new RegExp(`\\b${String(threshold).replace(".", "\\.")}\\b`).test(pure)) {
      fail(`the pure module does not declare the ${threshold} threshold`);
    }
  }
  if (!/excludedHosts/.test(pure)) fail("the pure module does not apply the named outlier cut");
}

const lib = read(FILES.lib, "the read-side model");
if (lib) {
  if (!/market-shape\.generated\.json/.test(lib)) fail("the read-side model does not import the committed series");
  if (!/export function shapeSentence/.test(lib)) fail("the model has no shapeSentence formatter");
  if (!/of \$\{sellers\} sellers, \$\{count\} clear \$\{thresholdLabelUsd\(thresholdUsd\)\} per week/.test(lib)) {
    fail("shapeSentence does not format `of N sellers, M clear $X per week`");
  }
  if (!/export function sparklinePoints/.test(lib)) fail("the model has no sparklinePoints helper");
  if (!/export function excludedOutlierLabel/.test(lib)) fail("the model has no excluded outlier label");
}

const component = read(FILES.component, "the board shape component");
if (component) {
  if (!/@\/lib\/market-shape/.test(component)) fail("the component does not import the committed series model");
  if (!/data-market-shape/.test(component)) fail("the component carries no data-market-shape marker");
  if (!/data-sparkline/.test(component)) fail("the component renders no sparklines");
  if (!/shapeThresholds\(\)/.test(component) || !/\.map\(/.test(component)) {
    fail("the component does not render one sparkline per threshold");
  }
  if (!/shapeSentence\(latest, threshold\)/.test(component)) fail("the component does not render the count sentence from the committed row");
  if (!/excludedOutlierLabel\(latest\)/.test(component)) fail("the component does not name the excluded outlier");
  if (!/latest\.at/.test(component)) fail("the component does not state the capture date");
  if (!/x402 is early/.test(component)) fail("the component does not say x402 is early");
  if (!/never a forecast|not a forecast|never a projection/i.test(component)) {
    fail("the component does not refuse a growth projection");
  }
}

const sections = read(FILES.sections, "the board market sections");
if (sections) {
  if (!/MarketShapeCurve/.test(sections)) fail("the market sections do not import the shape component");
  if (!/<MarketShapeCurve\s*\/>/.test(sections)) fail("the market sections do not mount the shape component");
}

const page = read(FILES.page, "the board page");
if (page) {
  if (!/MarketTabContent/.test(page) || !/MarketSections/.test(page)) fail("the board page does not import the market sections");
  if (!/<MarketTabContent\b/.test(page)) fail("the board page does not mount the market sections");
}

const api = read(FILES.api, "the shape API route");
if (api) {
  if (!/SHAPE/.test(api)) fail("the API route does not serve the committed series");
  if (!/market-shape/.test(api)) fail("the API route does not import the read-side model");
  if (!/force-static/.test(api)) fail("the API route is not static");
}

const generator = read(FILES.generator, "the generator");
if (generator) {
  if (!/append-only/.test(generator)) fail("the generator does not state its append-only refusal");
  if (!/--check/.test(generator)) fail("the generator has no --check mode");
  if (!/deriveShapeRow/.test(generator)) fail("the generator does not re-derive from the pure module");
}
for (const [path, label] of [
  [FILES.scriptTest, "the offline derivation test"],
  [FILES.consoleTest, "the board shape test"],
]) {
  if (!existsSync(path)) fail(`${label} is missing at ${path}`);
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`check-market-shape: ${failure}`);
  console.error(`\ncheck-market-shape: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log(
  `check-market-shape: ${rows.length} capture(s) from ${rows[0]?.at} to ${rows[rows.length - 1]?.at} — ` +
    `five thresholds, capture date and excluded outlier named, append-only`,
);
