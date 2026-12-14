#!/usr/bin/env node
/**
 * Guard the corrected addressable denominator and the redirect rule (#1144).
 *
 *   node bin/check-market-population.mjs                 # full check
 *   node bin/check-market-population.mjs --probe-file <path>
 *       # check only a probe-result file (or {rows:[...]}) for 3xx + null payee; exit 1 names the rows
 *
 * The full check proves:
 *   1. docs/state/market-population.json and apps/console/src/lib/market-population.generated.json
 *      agree with the committed sweep + re-probe inputs (addressable = 4,172 today, and changes only
 *      when a re-sweep changes its inputs);
 *   2. no probe result in the sweep, the re-probe, the redirect resolutions or the payee sweep is 3xx
 *      with its payee recorded as null;
 *   3. every sweep script follows redirects (no `redirect: "manual"` in a sweep) and the committed
 *      payee sweep records the resolved URL for every row;
 *   4. the board method page publishes the denominator from the generated record, never a hardcoded
 *      literal — a typed 4,172 in the page or module is red.
 *
 * Exit 0 in step · 1 a problem · 2 an input is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertNoUnresolved3xxProbes,
  buildMarketPopulation,
  populationDrift,
  unresolved3xxProbeProblems,
} from "../scripts/lib/market-population.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const readJson = (path, label) => {
  if (!existsSync(path)) { console.error(`check-market-population: no ${label} at ${path}`); process.exit(2); }
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch (error) { console.error(`check-market-population: ${path} is not readable JSON — ${error.message}`); process.exit(2); }
};

const probeFile = flag("probe-file");
if (probeFile) {
  const parsed = readJson(resolve(probeFile), "probe file");
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.rows) ? parsed.rows : null;
  if (!rows) { console.error("check-market-population: the probe file has no rows array"); process.exit(2); }
  try {
    assertNoUnresolved3xxProbes(rows, { label: probeFile });
  } catch (error) {
    console.error(`check-market-population: FAIL — ${error.message}`);
    process.exit(1);
  }
  console.log(`check-market-population: OK — ${rows.length} probe row(s), none is 3xx with a null payee`);
  process.exit(0);
}

const problems = [];
const publishedPath = join(ROOT, "docs/state/market-population.json");
const publishedHead = existsSync(publishedPath) ? readJson(publishedPath, "published market population") : null;
const sweepRel = typeof publishedHead?.source === "string" && publishedHead.source.trim() !== "" ? publishedHead.source : "docs/state/host-sweep-2026-12-06.json";
const reprobeRel = typeof publishedHead?.reprobeSource === "string" && publishedHead.reprobeSource.trim() !== "" ? publishedHead.reprobeSource : "docs/state/null-reprobe-2026-12-13.json";
const sweepRows = readJson(join(ROOT, sweepRel), "sweep index");
const reprobe = readJson(join(ROOT, reprobeRel), "null-payee re-probe record");
const redirects = readJson(join(ROOT, "docs/state/host-sweep-redirects-2026-12-14.json"), "redirect resolutions");
const payeeSweep = readJson(join(ROOT, "apps/console/src/lib/payee-sweep.generated.json"), "payee sweep");

const sweepProblems = unresolved3xxProbeProblems(sweepRows.rows, redirects.rows);
for (const p of sweepProblems) problems.push(`host sweep: ${p}`);
for (const p of unresolved3xxProbeProblems(reprobe.rows ?? [], null)) problems.push(`null re-probe: ${p}`);
for (const p of unresolved3xxProbeProblems(redirects.rows ?? [], null)) {
  // A resolved row whose final status is non-3xx is fine; unresolved final 3xx is not.
  problems.push(`redirect resolution: ${p}`);
}
for (const p of unresolved3xxProbeProblems(payeeSweep.rows ?? [], null)) problems.push(`payee sweep: ${p}`);

if (!Array.isArray(payeeSweep.rows) || payeeSweep.rows.length === 0) problems.push("payee sweep has no rows");
else {
  const missing = payeeSweep.rows.filter((row) => typeof row.resolvedUrl !== "string" || row.resolvedUrl.trim() === "");
  if (missing.length > 0) problems.push(`payee sweep: ${missing.length} row(s) do not record the resolved URL (${missing.slice(0, 3).map((row) => row.host).join(", ")})`);
}

let derived = null;
try {
  derived = buildMarketPopulation(sweepRows, reprobe, redirects, {
    source: sweepRel,
    reprobeSource: reprobeRel,
  });
} catch (error) {
  problems.push(`derivation: ${error.message}`);
}
if (derived) {
  for (const [path, label] of [
    ["docs/state/market-population.json", "docs/state/market-population.json"],
    ["apps/console/src/lib/market-population.generated.json", "apps/console/src/lib/market-population.generated.json"],
  ]) {
    if (!existsSync(join(ROOT, path))) { problems.push(`${label} is missing`); continue; }
    let committed;
    try { committed = JSON.parse(readFileSync(join(ROOT, path), "utf8")); }
    catch (error) { problems.push(`${label} is not readable JSON — ${error.message}`); continue; }
    const drift = populationDrift(committed, derived);
    if (drift.length > 0) problems.push(`${label} disagrees with the sweep + re-probe inputs on: ${drift.join(", ")}`);
  }
}

// Every sweep follows redirects: source assertion so the next sweep cannot quietly switch back.
for (const file of [
  "scripts/sweep-payees.mjs",
  "scripts/reprobe-payee-redirects.mjs",
  "scripts/probe-unvisited-hosts.mjs",
  "scripts/capture-advertised-prices.mjs",
  "scripts/gen-page-path-liveness.mjs",
  "bin/reprobe-null-payees.mjs",
]) {
  const full = join(ROOT, file);
  if (!existsSync(full)) { problems.push(`sweep script missing: ${file}`); continue; }
  const src = readFileSync(full, "utf8");
  const codeLines = src.split("\n").filter((line) => {
    const trimmed = line.trim();
    return !trimmed.startsWith("*") && !trimmed.startsWith("//") && !trimmed.startsWith("/*");
  });
  if (codeLines.some((line) => /redirect\s*:\s*["']manual["']/.test(line))) {
    problems.push(`${file} still uses redirect: "manual" — a sweep must follow redirects`);
  }
  if (!/resolvedUrl/.test(src)) problems.push(`${file} does not record a resolved URL`);
}

// The page publishes the denominator from the generated module, never a hardcoded literal.
const methodPage = readFileSync(join(ROOT, "apps/console/src/app/board-site/method/page.tsx"), "utf8");
const component = readFileSync(join(ROOT, "apps/console/src/components/board-site/MarketPopulationSection.tsx"), "utf8");
const tsModule = readFileSync(join(ROOT, "apps/console/src/lib/market-population.ts"), "utf8");
if (!/MarketPopulationSection/.test(methodPage)) problems.push("the board method page does not render MarketPopulationSection");
if (!/MARKET_POPULATION/.test(component)) problems.push("MarketPopulationSection does not read MARKET_POPULATION from the generated module");
if (/4,172|4172/.test(component)) problems.push("MarketPopulationSection hardcodes the denominator — it must read MARKET_POPULATION.addressable");
if (/4,172|4172/.test(methodPage)) problems.push("the method page hardcodes the denominator — it must render it from MARKET_POPULATION");
if (/4,172|4172/.test(tsModule)) problems.push("market-population.ts hardcodes the denominator instead of importing the generated record");
if (!/from ["']@\/lib\/market-population\.generated\.json["']/.test(tsModule)) {
  problems.push("market-population.ts does not import the generated record");
}

if (problems.length > 0) {
  console.error(`check-market-population: FAIL — ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  · ${p}`);
  process.exit(1);
}
console.log(
  `check-market-population: OK — addressable ${derived.addressable} (${derived.withPayee} with payee + ${derived.addressableBasis.recoverable} recovered of ${derived.addressableBasis.reprobed} re-probed; ` +
    `${derived.addressableBasis.stillWithoutPayee} still without payee, ${derived.addressableBasis.noLonger402} no longer 402) · no 3xx-with-null probe · all sweeps follow redirects · window ${derived.window}`,
);
process.exit(0);
