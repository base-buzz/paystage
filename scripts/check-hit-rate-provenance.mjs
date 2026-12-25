#!/usr/bin/env node
/**
 * The unclaimed hit rate's provenance guard (#721, #722).
 *
 * The row asks the price page to state the unclaimed hit rate **and its basis** — the rate, the median, the p90, the file
 * and the date — with Wisconsin as the pilot's first state. The failure it is guarding against is not a typo: two
 * measurements exist, and merging them produces a number that belongs to neither. Wisconsin's is 595,677 distinct owners
 * in 774,221 rows (median $270.89, p90 $1,595.00) from `HeirFinderCD.xlsx`, read 2026-12-03. Oklahoma's is a 63.8%
 * name-match recall and a 16.0% precision from `RegularFinderFile_20261029.csv`, read 2026-12-05.
 *
 * So this guard checks the chain statically:
 *
 *   1. **the transcription** — every Wisconsin figure has a verbatim quote containing it, a cited report, a file and a
 *      read date; the population denominator is labelled approximate; the second-state scan is recorded;
 *   2. **the artefact re-derives** — `deriveProvenance` is re-run and compared to the committed artefact by **id set
 *      and value**, never by serialised bytes: a missing or added id is named, a changed figure is still red, and a
 *      whitespace or key-order change is not;
 *   3. **every row carries its own state, file and date**, a rate carries a non-zero denominator, and no two rows share
 *      an id;
 *   4. **the pages** — the price page reads the module and renders `state`, `file` and `dateRead` beside the value, both
 *      the price page and `/unclaimed` print "measured in Wisconsin on 2026-12-03; unverified elsewhere" (or the Oklahoma sentence),
 *      and neither types a measured percentage into its own copy;
 *   5. **every page that quotes the hit rate names Wisconsin as its single population** (#1867) — every `.ts`/`.tsx` under
 *      `apps/console/src/app` is walked, and any page that reads a hit-rate module, prints a measured rate value, an owner
 *      count or a money figure the rate is sold beside (the $270.89 median, the p90, the total) must also carry the dated
 *      Wisconsin sentence; any "measured in <state>" on it must be Wisconsin or the labelled Oklahoma sentence; and a page
 *      that mentions an open-data/Socrata route must say the Texas file is unmeasured. The open-data-portal route found one
 *      state-level file (Texas 2021, non-tabular, row API 403) and no API, and the Socrata federation search returns five
 *      datasets, four of them municipal/demo, so a page that quotes the unclaimed hit rate has exactly one comparable
 *      population: Wisconsin;
 *   6. **the render test** — the test file that asserts each rate is inside a row with its state, file and date exists
 *      and checks those fields by name.
 *
 *   node scripts/check-hit-rate-provenance.mjs      # exit 0 clean · 1 a problem · 2 a source is unreadable
 *
 * Static: no network, no build. Runs in `ci-local` and in CI.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { artefactDriftProblems, deriveProvenance, hitRatePageProblems, sourceProblems } from "./lib/hit-rate-provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PATHS = {
  source: "scripts/fixtures/hit-rate-provenance.source.json",
  generated: "apps/console/src/lib/hit-rate-provenance.generated.json",
  lib: "apps/console/src/lib/hit-rate-provenance.ts",
  pricePage: "apps/console/src/app/price-index/page.tsx",
  unclaimedPage: "apps/console/src/app/unclaimed/page.tsx",
  oklahoma: "apps/console/src/lib/unclaimed-hit-rate.generated.json",
  test: "apps/console/tests/hit-rate-provenance.test.ts",
  gen: "scripts/gen-hit-rate-provenance.mjs",
  parser: "scripts/r721-wisconsin-hieffinder.mjs",
  parserTest: "scripts/r721-wisconsin-file.test.mjs",
};

const problems = [];

/** The tests point this at a temp copy to prove a formatting-only edit passes and a dropped id fails. */
const GENERATED = process.env.PAYSTAGE_HIT_RATE_PROVENANCE
  ? resolve(process.env.PAYSTAGE_HIT_RATE_PROVENANCE)
  : join(ROOT, PATHS.generated);
const GENERATED_LABEL = process.env.PAYSTAGE_HIT_RATE_PROVENANCE ?? PATHS.generated;

function read(source) {
  const full = source.startsWith("/") ? source : join(ROOT, source);
  if (!existsSync(full)) {
    console.error(`check-hit-rate-provenance: cannot read ${source}`);
    process.exit(2);
  }
  return readFileSync(full, "utf8");
}

function readJson(relative) {
  try {
    return JSON.parse(read(relative));
  } catch (error) {
    console.error(`check-hit-rate-provenance: ${relative} is not JSON — ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

const source = readJson(PATHS.source);
const oklahoma = readJson(PATHS.oklahoma);
const committed = read(GENERATED);
const lib = read(PATHS.lib);
const pricePage = read(PATHS.pricePage);
const unclaimedPage = read(PATHS.unclaimedPage);

/** 1. The transcription names its reports, its files, its dates and a quote for every figure. */
for (const problem of sourceProblems(source)) problems.push(`${PATHS.source}: ${problem}`);
for (const [id, expected] of [
  ["R69", /r69-hit-rate-measured\.md$/],
  ["R82", /r82-second-state\.md$/],
]) {
  const report = (source.reports ?? []).find((candidate) => candidate.id === id);
  if (!report) problems.push(`${PATHS.source}: ${id} is not cited — the transcription must name its source report`);
  else if (!expected.test(report.path ?? "")) problems.push(`${PATHS.source}: ${id} cites ${report.path}, not the expected note`);
}

/**
 * 2. The committed artefact re-derives from the transcription and the Oklahoma artefact by **id set and value**.
 *
 * The old assertion compared the committed file to `JSON.stringify(derived, null, 2)` byte for byte, so any
 * formatter run turned it red with "no longer re-derives" and no row named. An id set names the rows that actually
 * moved, and a per-id value comparison keeps the part the id set cannot see: a figure changed under the same id.
 */
let derived;
try {
  derived = deriveProvenance(source, oklahoma);
} catch (error) {
  console.error(`check-hit-rate-provenance: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
let published;
try {
  published = JSON.parse(committed);
} catch (error) {
  console.error(`check-hit-rate-provenance: ${GENERATED_LABEL} is not JSON`);
  process.exit(2);
}
for (const problem of artefactDriftProblems(published, derived)) problems.push(`${GENERATED_LABEL}: ${problem}`);

/** 3. Every row carries its own state, file, date and (for a rate) a denominator; no id is repeated. */
const rows = Array.isArray(published.rows) ? published.rows : [];
if (rows.length === 0) problems.push(`${GENERATED_LABEL}: no rows — the page would have nothing to render`);
const seen = new Set();
for (const row of rows) {
  if (seen.has(row.id)) problems.push(`${GENERATED_LABEL}: duplicate row id ${row.id}`);
  seen.add(row.id);
  for (const field of ["state", "file", "dateRead", "figure", "valueDisplay", "basis", "sourceId"]) {
    if (typeof row[field] !== "string" || row[field].trim() === "") {
      problems.push(`${GENERATED_LABEL}: ${row.id} has no ${field} — a figure without it is a claim, not a measurement`);
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dateRead ?? "")) problems.push(`${GENERATED_LABEL}: ${row.id}.dateRead is not an ISO date`);
  if (row.kind === "rate") {
    if (!Number.isInteger(row.numerator) || !Number.isInteger(row.denominator) || row.denominator <= 0) {
      problems.push(`${GENERATED_LABEL}: ${row.id} is a rate without a positive denominator`);
    }
    if (!/^\d+(?:\.\d+)?%$/.test(row.valueDisplay ?? "")) problems.push(`${GENERATED_LABEL}: ${row.id} is a rate that does not display as a percentage`);
  }
}
if (!published.unverifiedElsewhere?.wisconsin) problems.push(`${GENERATED_LABEL}: the Wisconsin 'unverified elsewhere' sentence is missing`);
if (published.pilot?.state !== "Wisconsin" || published.pilot?.first !== true) {
  problems.push(`${GENERATED_LABEL}: the pilot's first state is not Wisconsin`);
}
const states = new Set(rows.map((row) => row.state));
if (!states.has("Wisconsin") || !states.has("Oklahoma")) {
  problems.push(`${GENERATED_LABEL}: the rows do not carry both measured states — one state's figure cannot stand in for the other`);
}
/** No row may average the two states: a value equal to a blend of both measurements is the defect, not a figure. */
const rates = rows.filter((row) => row.kind === "rate");
if (rates.length < 3) problems.push(`${GENERATED_LABEL}: expected the Wisconsin owner share, the Oklahoma recall and the Oklahoma precision — found ${rates.length} rates`);
for (const rate of rates) {
  const recomputed = rate.numerator / rate.denominator;
  if (Math.abs(recomputed - rate.value) > 1e-12) {
    problems.push(`${GENERATED_LABEL}: ${rate.id} shows ${rate.value} but ${rate.numerator}/${rate.denominator} = ${recomputed}`);
  }
}

/** 4. The pages read the artefact and print the provenance beside the value. */
if (!/from "@\/lib\/hit-rate-provenance"/.test(pricePage)) problems.push(`${PATHS.pricePage}: does not read the provenance module`);
for (const required of ["PROVENANCE_ROWS", "row.valueDisplay", "row.file", "row.dateRead", "row.state", "UNVERIFIED_ELSEWHERE", "OKLAHOMA_UNVERIFIED_ELSEWHERE", "TWO_MEASUREMENTS"]) {
  if (!pricePage.includes(required)) problems.push(`${PATHS.pricePage}: does not render ${required}`);
}
if (!unclaimedPage.includes("OKLAHOMA_UNVERIFIED_ELSEWHERE") || !unclaimedPage.includes("UNVERIFIED_ELSEWHERE")) {
  problems.push(`${PATHS.unclaimedPage}: quotes a measured rate without the 'unverified elsewhere' sentences`);
}
for (const [path, text] of [
  [PATHS.pricePage, pricePage],
  [PATHS.unclaimedPage, unclaimedPage],
]) {
  if (/(?<!\d)(?:10\.1|63\.8|16\.0)\s*%/.test(text)) {
    problems.push(`${path}: types a measured rate as prose — the percentage must be rendered from its counts`);
  }
}
if (!/^measured in Wisconsin on \d{4}-\d{2}-\d{2}; unverified elsewhere$/.test(published.unverifiedElsewhere?.wisconsin ?? "")) {
  problems.push(`${GENERATED_LABEL}: the Wisconsin sentence must name the state, its measurement date and 'unverified elsewhere'`);
}
if (published.unverifiedElsewhere?.oklahoma !== "measured in Oklahoma; unverified elsewhere") {
  problems.push(`${GENERATED_LABEL}: the verbatim Oklahoma sentence is missing`);
}
if (!/UNVERIFIED_ELSEWHERE/.test(lib) || !/OKLAHOMA_UNVERIFIED_ELSEWHERE/.test(lib)) {
  problems.push(`${PATHS.lib}: the two 'unverified elsewhere' sentences are not exported`);
}
if (!/never combined|never merged/.test(lib)) problems.push(`${PATHS.lib}: the module does not say the measurements are never combined`);
if (!/provenanceGaps/.test(lib)) problems.push(`${PATHS.lib}: no gap checker for a row missing its state, file or date`);
if (!/OPEN_DATA_ROUTE_UNMEASURED/.test(lib)) problems.push(`${PATHS.lib}: the Texas 2021 open-data caveat is not exported as a shared sentence`);
if (!/Texas[^.\n]{0,160}2021/i.test(lib) || !/unmeasured|non-tabular/i.test(lib)) {
  problems.push(`${PATHS.lib}: the open-data caveat does not name the Texas 2021 file as unmeasured`);
}

/**
 * 5. Every page that quotes the hit rate names Wisconsin as its single population (#1867).
 *
 * The previous checks named two pages by hand, so a third page could quote the rate with no population at all. The walk
 * is the rule: every `.ts`/`.tsx` under `apps/console/src/app` is read, and any file that quotes the rate must carry the
 * dated Wisconsin sentence and must not present a second population as its source.
 */
const APP_DIR = join(ROOT, "apps/console/src/app");
function walkApp(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!["node_modules", ".next", "dist"].includes(entry.name)) walkApp(full, out);
    } else if (/\.(tsx|ts)$/.test(entry.name)) {
      out.push({ path: full.replace(`${ROOT}/`, ""), text: readFileSync(full, "utf8") });
    }
  }
  return out;
}
const appPages = walkApp(APP_DIR);
if (appPages.length === 0) problems.push("apps/console/src/app: no pages found to walk");
for (const problem of hitRatePageProblems(appPages, {
  wisconsin: published.unverifiedElsewhere?.wisconsin,
  oklahoma: published.unverifiedElsewhere?.oklahoma,
  measuredValues: rates.map((rate) => rate.valueDisplay),
  ownerCounts: rows.filter((row) => row.kind === "count").map((row) => row.valueDisplay),
  moneyValues: rows.filter((row) => row.kind === "money").map((row) => row.valueDisplay),
})) {
  problems.push(problem);
}

/** 6. The render test asserts the proximity rule by field name. */
for (const required of ["row.state", "row.file", "row.dateRead", "renderToStaticMarkup", "provenanceGaps"]) {
  if (!read(PATHS.test).includes(required)) problems.push(`${PATHS.test}: the render test does not check ${required}`);
}
if (!/hit-rate-provenance/.test(read(PATHS.gen))) problems.push(`${PATHS.gen}: the generator does not name the provenance artefact`);

/** 7. The pilot's parser reads the file's own columns, and the committed columns are the transcription's. */
const parser = read(PATHS.parser);
for (const column of source.wisconsin?.columns ?? []) {
  if (!parser.includes(`"${column}"`)) problems.push(`${PATHS.parser}: does not carry the published column ${JSON.stringify(column)}`);
}
for (const required of ["distinctOwners", "median", "p90", "nearestRank", "interpolated"]) {
  if (!parser.includes(required)) problems.push(`${PATHS.parser}: does not derive ${required} from the published columns`);
}
if (!/r721-wisconsin-sample\.csv/.test(read(PATHS.parserTest))) problems.push(`${PATHS.parserTest}: does not pin the arithmetic on the committed sample`);
if (!/r721-wisconsin-hieffinder\.mjs/.test(read(PATHS.parserTest))) problems.push(`${PATHS.parserTest}: does not import the parser`);

if (problems.length > 0) {
  console.error(`check-hit-rate-provenance: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  process.exit(1);
}

console.log(
  `check-hit-rate-provenance: clean — ${rows.length} figures in ${[...states].join(" and ")}, every row has state · file · date; ${rates
    .map((row) => `${row.valueDisplay} ${row.state}`)
    .join(" · ")} · pilot first state ${published.pilot.state} · ${appPages.length} pages walked, every page quoting the rate names Wisconsin`,
);
