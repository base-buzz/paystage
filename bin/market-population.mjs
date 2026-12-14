#!/usr/bin/env node
/**
 * Write the corrected addressable denominator (#1144, R339).
 *
 *   node bin/market-population.mjs            # derive and write docs/state/market-population.json + the console copy
 *   node bin/market-population.mjs --check    # offline: re-derive and refuse any drift
 *   node bin/market-population.mjs --json     # print the record, write nothing
 *
 * Inputs are committed artefacts, never network calls:
 *   docs/state/host-sweep-2026-12-06.json             5113 host listings (probed/402/payee)
 *   docs/state/null-reprobe-2026-12-13.json           R339's 128-null re-probe (50 recoverable)
 *   docs/state/host-sweep-redirects-2026-12-14.json   the 2026-06 sweep's 3xx-without-payee rows, resolved
 *
 * The addressable denominator is `withPayee + recoverable` (4,122 + 50 = 4,172). It changes when a
 * re-sweep writes a new sweep/re-probe record, and nowhere else: a direct edit to either output is
 * caught by `--check` and by `bin/check-market-population.mjs`.
 *
 * Exit 0 written/in step · 1 refused or out of step · 2 an input is unreadable.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildMarketPopulation,
  populationDrift,
  populationProblems,
} from "../scripts/lib/market-population.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
let SWEEP = resolve(flag("sweep") ?? join(ROOT, "docs/state/host-sweep-2026-12-06.json"));
let REPROBE = resolve(flag("reprobe") ?? join(ROOT, "docs/state/null-reprobe-2026-12-13.json"));
const REDIRECTS = resolve(flag("redirects") ?? join(ROOT, "docs/state/host-sweep-redirects-2026-12-14.json"));
const OUT = resolve(flag("out") ?? join(ROOT, "docs/state/market-population.json"));
const CONSOLE_OUT = resolve(flag("console-out") ?? join(ROOT, "apps/console/src/lib/market-population.generated.json"));
const CHECK = argv.includes("--check");

/**
 * After a re-sweep the published record names its own inputs. In check mode, with no explicit
 * overrides, follow those names so a dated re-probe file is checked instead of the original R339 one.
 */
if (CHECK && flag("sweep") === null && flag("reprobe") === null && existsSync(OUT)) {
  try {
    const published = JSON.parse(readFileSync(OUT, "utf8"));
    if (typeof published?.source === "string" && published.source.trim() !== "") SWEEP = resolve(ROOT, published.source);
    if (typeof published?.reprobeSource === "string" && published.reprobeSource.trim() !== "") REPROBE = resolve(ROOT, published.reprobeSource);
  } catch { /* the missing/unreadable file is refused below */ }
}
const AS_JSON = argv.includes("--json");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const readJson = (path, label) => {
  if (!existsSync(path)) fail(2, `market-population: no ${label} at ${path}`);
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch (error) { fail(2, `market-population: ${path} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`); }
};

const sweep = readJson(SWEEP, "sweep index");
const reprobe = readJson(REPROBE, "null-payee re-probe record");
const redirects = existsSync(REDIRECTS) ? readJson(REDIRECTS, "redirect resolutions") : null;

let population;
try {
  population = buildMarketPopulation(sweep, reprobe, redirects, {
    source: SWEEP.startsWith(ROOT) ? SWEEP.slice(ROOT.length + 1) : SWEEP,
    reprobeSource: REPROBE.startsWith(ROOT) ? REPROBE.slice(ROOT.length + 1) : REPROBE,
  });
} catch (error) {
  fail(1, `market-population: ${error instanceof Error ? error.message : String(error)}`);
}
const problems = populationProblems(population, sweep.rows);
if (problems.length > 0) {
  for (const problem of problems) console.error(`  · ${problem}`);
  fail(1, `market-population: the record contradicts itself (${problems.length} problem(s))`);
}
const text = `${JSON.stringify(population, null, 2)}\n`;

if (CHECK) {
  for (const [path, label] of [[OUT, "docs/state/market-population.json"], [CONSOLE_OUT, "apps/console/src/lib/market-population.generated.json"]]) {
    if (!existsSync(path)) fail(1, `market-population: ${label} is missing — run node bin/market-population.mjs`);
    let committed;
    try { committed = JSON.parse(readFileSync(path, "utf8")); }
    catch (error) { fail(1, `market-population: ${label} is not readable JSON — ${error.message}`); }
    const drift = populationDrift(committed, population);
    if (drift.length > 0) {
      fail(1, `market-population: ${label} is out of step with the committed inputs — ${drift.join(", ")}; run node bin/market-population.mjs`);
    }
  }
  if (!AS_JSON) {
    console.log(
      `market-population: in step — addressable ${population.addressable} = withPayee ${population.withPayee} + recoverable ${population.addressableBasis.recoverable} ` +
        `(of ${population.addressableBasis.reprobed} re-probed; ${population.addressableBasis.stillWithoutPayee} still without payee, ${population.addressableBasis.noLonger402} no longer 402) · ` +
        `probed ${population.probed}, answered 402 ${population.answered402}, real payee ${population.realPayee} · window ${population.window}`,
    );
  }
  process.exit(0);
}

if (AS_JSON) {
  console.log(text.trimEnd());
  process.exit(0);
}
for (const path of [OUT, CONSOLE_OUT]) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  } catch (error) {
    fail(2, `market-population: cannot write ${path} — ${error.message}`);
  }
}
console.log(
  `market-population: addressable ${population.addressable} = withPayee ${population.withPayee} + recoverable ${population.addressableBasis.recoverable} ` +
    `· probed ${population.probed}, answered 402 ${population.answered402}, real payee ${population.realPayee}`,
);
console.log(`  wrote ${OUT}`);
console.log(`  wrote ${CONSOLE_OUT}`);
