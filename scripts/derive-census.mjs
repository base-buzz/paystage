#!/usr/bin/env node
/**
 * Re-derive every census figure from the raw rows, and fail when a published copy disagrees (#498).
 *
 * The defect this exists for: on 2026-11-27 a median of **3,144** was filed where the raw headers say **3,142**,
 * because `sorted(s)[len(s)//2]` takes the upper middle of an even-length sample instead of averaging the two middles.
 * Nothing caught it — the page quoted a generated JSON that nothing re-derived, so a wrong number and a right number
 * looked identical.
 *
 * This script checks both census surfaces:
 *
 *   supply   `/state-of-x402` and `/lab` — resources, accepts, payees, hosts, networks, screening, Base/Solana/bare
 *            accepts, median ask, p90 ask, top-10 concentration, the row schema and whether a method is recorded. Raw
 *            source: the newest ops supply snapshot's `items[]`.
 *   checked  `/lists` — header-byte min/median/max, oversize count, both resource/host denominators, the GET/POST method
 *            split (#466) and the price-shape map with its unknown rows (#466). Raw source: the checked-seller probe's
 *            `rows[]` challenge headers.
 *
 * `node scripts/derive-census.mjs` prints `statistic · published · derived · agree`.
 *
 * Exit 0 every published figure matches the rows · 10 one or more disagree (each is named) · 2 a source is unreadable.
 *
 * Sources are overridable so CI can run from committed fixtures:
 *   PAYSTAGE_SUPPLY_FILE / PAYSTAGE_SUPPLY_DIR
 *   PAYSTAGE_CENSUS_PUBLISHED
 *   PAYSTAGE_CATALOGUE
 *   PAYSTAGE_CHECKED_SELLERS_GENERATED / PAYSTAGE_CHECKED_SELLERS_JSON
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveCheckedSellersCensus,
  deriveSupplyCensus,
  compareCensus,
  sameNumber,
} from "./lib/census.mjs";
import { deriveOriginCensus } from "./lib/origin-categories.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OPS_SUPPLY_DIR = "/work/ops/docs/state/supply";
const OPS_STATE_DIR = "/work/ops/docs/state";
const FIXTURE_SUPPLY_DIR = join(ROOT, "scripts/fixtures/supply");
const FIXTURE_CHECKED = join(ROOT, "scripts/fixtures/checked-sellers-probe-2026-11-27.json.gz");
const OPS_CHECKED_DIR = "/work/ops/docs/state";
const CENSUS_PUBLISHED = process.env.PAYSTAGE_CENSUS_PUBLISHED ?? join(ROOT, "apps/console/src/lib/census.generated.json");
const CATALOGUE = process.env.PAYSTAGE_CATALOGUE ?? join(ROOT, "apps/console/src/lib/catalogue.json");
const CHECKED_PUBLISHED =
  process.env.PAYSTAGE_CHECKED_SELLERS_GENERATED ?? join(ROOT, "apps/console/src/lib/checked-sellers.generated.json");
const ORIGIN_PUBLISHED =
  process.env.PAYSTAGE_ORIGIN_GENERATED ?? join(ROOT, "apps/console/src/lib/origin-categories.generated.json");
const supplyOnly = process.argv.includes("--supply-only");

function fail(code, message) {
  console.error(message);
  process.exit(code);
}

function readJson(path) {
  const bytes = readFileSync(path);
  const text = path.endsWith(".gz") ? gunzipSync(bytes).toString("utf8") : bytes.toString("utf8");
  return JSON.parse(text);
}

function newestJson(dir, pattern) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((name) => pattern.test(name)).sort();
  return files.length === 0 ? null : join(dir, files.at(-1));
}

/** The newest ops snapshot when the volume is mounted, otherwise the committed fixture that CI can read. */
function supplySource() {
  if (process.env.PAYSTAGE_SUPPLY_FILE) return process.env.PAYSTAGE_SUPPLY_FILE;
  const dir = process.env.PAYSTAGE_SUPPLY_DIR ?? OPS_SUPPLY_DIR;
  if (process.env.PAYSTAGE_SUPPLY_DIR || existsSync(OPS_SUPPLY_DIR)) {
    const newest = newestJson(dir, /^\d{4}-\d{2}-\d{2}\.json$/);
    if (!newest) fail(2, `derive-census: no dated supply snapshots in ${dir} — cannot derive anything`);
    return newest;
  }
  const fixture = newestJson(FIXTURE_SUPPLY_DIR, /^\d{4}-\d{2}-\d{2}\.json\.gz$/);
  if (!fixture) fail(2, `derive-census: no ops supply volume and no committed fixture in ${FIXTURE_SUPPLY_DIR}`);
  return fixture;
}

/** The probe that produced the published checked-seller record, matched by its `verifiedOn` date. */
function checkedSource(publishedChecked) {
  if (process.env.PAYSTAGE_CHECKED_SELLERS_JSON) return process.env.PAYSTAGE_CHECKED_SELLERS_JSON;
  const date = publishedChecked?.verifiedOn;
  if (typeof date === "string") {
    /* The probe now writes its dated record into this repo (`docs/state/`), so a clean checkout can re-derive the
       published census. The ops copy and the gzipped fixture stay as fallbacks for older runs. */
    const repo = join(ROOT, "docs/state", `checked-sellers-probe-${date}.json`);
    if (existsSync(repo)) return repo;
    const ops = join(OPS_CHECKED_DIR, `checked-sellers-probe-${date}.json`);
    if (existsSync(ops)) return ops;
    const fixture = join(ROOT, "scripts/fixtures", `checked-sellers-probe-${date}.json.gz`);
    if (existsSync(fixture)) return fixture;
  }
  if (existsSync(FIXTURE_CHECKED)) return FIXTURE_CHECKED;
  return null;
}

/** The classifier run the published origin table was built from, matched by its `date`. */
function originSource(publishedOrigin) {
  if (process.env.PAYSTAGE_ORIGINS_CLASSIFIED) return process.env.PAYSTAGE_ORIGINS_CLASSIFIED;
  const date = publishedOrigin?.date;
  if (typeof date === "string") {
    const ops = join(OPS_STATE_DIR, `origins-classified-${date}.json`);
    if (existsSync(ops)) return ops;
    const fixture = join(ROOT, "scripts/fixtures", `origins-classified-${date}.json.gz`);
    if (existsSync(fixture)) return fixture;
  }
  const newestOps = existsSync(OPS_STATE_DIR)
    ? readdirSync(OPS_STATE_DIR)
        .filter((name) => /^origins-classified-\d{4}-\d{2}-\d{2}\.json$/.test(name))
        .sort()
        .at(-1)
    : null;
  if (newestOps) return join(OPS_STATE_DIR, newestOps);
  const fixtureDir = join(ROOT, "scripts/fixtures");
  const newestFixture = existsSync(fixtureDir)
    ? readdirSync(fixtureDir)
        .filter((name) => /^origins-classified-\d{4}-\d{2}-\d{2}\.json\.gz$/.test(name))
        .sort()
        .at(-1)
    : null;
  return newestFixture ? join(fixtureDir, newestFixture) : null;
}

function formatValue(value) {
  if (value === undefined) return "(missing)";
  if (value === null) return "null";
  if (Array.isArray(value)) return JSON.stringify(value);
  if (typeof value === "number") {
    if (Number.isInteger(value)) return value.toLocaleString("en-US");
    return String(Number(value.toPrecision(10)));
  }
  return String(value);
}

function printRows(rows) {
  const width = Math.max(34, ...rows.map((row) => row.statistic.length));
  console.log(`${"statistic".padEnd(width)}  ${"published".padStart(22)}  ${"derived".padStart(22)}  agree`);
  console.log(`${"-".repeat(width)}  ${"-".repeat(22)}  ${"-".repeat(22)}  ${"-".repeat(5)}`);
  for (const row of rows) {
    console.log(
      `${row.statistic.padEnd(width)}  ${formatValue(row.published).padStart(22)}  ${formatValue(row.derived).padStart(22)}  ${row.agree ? "yes" : "NO"}`,
    );
  }
}

let publishedCensus;
let catalogue;
let publishedChecked;
let publishedOrigin;
let supplySnapshot;
let supplySourcePath;
let checkedProbe;
let originSnapshot;
try {
  publishedCensus = readJson(CENSUS_PUBLISHED);
  catalogue = readJson(CATALOGUE);
  publishedChecked = supplyOnly ? null : readJson(CHECKED_PUBLISHED);
  publishedOrigin = readJson(ORIGIN_PUBLISHED);
  supplySourcePath = supplySource();
  supplySnapshot = readJson(supplySourcePath);
  const source = supplyOnly ? null : checkedSource(publishedChecked);
  if (!supplyOnly && source === null) {
    fail(2, "derive-census: no checked-seller probe source — cannot verify the /lists median");
  }
  checkedProbe = source === null ? null : readJson(source);
  const originPath = originSource(publishedOrigin);
  if (originPath === null) {
    fail(2, "derive-census: no origin classifier run and no committed fixture — cannot verify the origin table");
  }
  originSnapshot = readJson(originPath);
} catch (error) {
  fail(2, `derive-census: a source is unreadable — ${error instanceof Error ? error.message : String(error)}`);
}

let derivedSupply;
let derivedChecked;
let derivedOrigin;
try {
  derivedSupply = deriveSupplyCensus(supplySnapshot);
  /**
   * The fixture is the same snapshot, gzipped — so the name must be compared without its compression suffix. CI reads
   * `2026-11-24.json.gz` while a developer's volume holds `2026-11-24.json`, and treating those as different snapshots made the check fail on
   * the file extension rather than on a number.
   */
  derivedSupply.snapshot = basename(supplySourcePath).replace(/\.gz$/, "");
  derivedChecked = checkedProbe === null ? null : deriveCheckedSellersCensus(checkedProbe);
  derivedOrigin = deriveOriginCensus(originSnapshot);
} catch (error) {
  fail(2, `derive-census: the raw rows cannot be derived — ${error instanceof Error ? error.message : String(error)}`);
}

const rows = [];
const supplyRows = compareCensus(derivedSupply, publishedCensus?.supply, "supply.");
/**
 * **`measuredAt` is compared by day, not by instant.** The ops supply volume is re-captured several times a day, so an exact-timestamp comparison makes the check red
 * every time the newest capture lands after the published catalogue was generated — a difference of three minutes read as a wrong figure. What matters is that the
 * catalogue was measured on the day it claims; the instant is provenance, not a figure.
 */
for (const row of supplyRows) {
  if (row.statistic === "supply.measuredAt" && typeof row.published === "string" && typeof row.derived === "string") {
    row.agree = row.published.slice(0, 10) === row.derived.slice(0, 10);
    row.note = "compared by day: the supply volume is re-captured within the same day";
  }
}
rows.push(...supplyRows);

/** The counts `/lists` reads from `catalogue.json` must be the same derivation, not a second copy. */
rows.push(
  { statistic: "catalogue.rows", published: catalogue?.rows, derived: derivedSupply.accepts, agree: sameNumber(catalogue?.rows, derivedSupply.accepts) },
  { statistic: "catalogue.payees", published: catalogue?.payees, derived: derivedSupply.payees, agree: sameNumber(catalogue?.payees, derivedSupply.payees) },
  {
    statistic: "catalogue.totalAdvertised",
    published: catalogue?.totalAdvertised,
    derived: derivedSupply.totalAdvertised,
    agree: sameNumber(catalogue?.totalAdvertised, derivedSupply.totalAdvertised),
  },
  { statistic: "catalogue.snapshot", published: catalogue?.snapshot, derived: publishedCensus?.snapshot, agree: catalogue?.snapshot === publishedCensus?.snapshot },
);

if (derivedChecked !== null && publishedChecked !== null) {
  rows.push(...compareCensus(derivedChecked.headerBytes, publishedChecked.headerBytes, "checked."));
  rows.push(...compareCensus(derivedChecked.denominators, publishedChecked.denominators, "checked."));
  /**
   * #466: the method split and the price-shape map are census figures too. The POST-only count is derived per row from
   * `method_that_402s`, and the shape map re-decodes each `payment-required` challenge with the shared extractor — so a
   * page that says "22 POST-only" or "96 read at accepts[0].amount" goes red here if the rows stop saying it.
   */
  rows.push(...compareCensus(derivedChecked.methodSplit, publishedChecked.methodSplit, "checked.methodSplit."));
  rows.push(...compareCensus(derivedChecked.priceShapes, publishedChecked.priceShapes, "checked.priceShapes."));
  rows.push({
    statistic: "checked.headerBytes.oversizeCount",
    published: Array.isArray(publishedChecked.headerBytes?.oversize) ? publishedChecked.headerBytes.oversize.length : undefined,
    derived: derivedChecked.headerBytes.oversize.length,
    agree: publishedChecked.headerBytes?.oversize?.length === derivedChecked.headerBytes.oversize.length,
  });
  rows.push({
    statistic: "checked.verifiedOn",
    published: publishedChecked.verifiedOn,
    derived: derivedChecked.measuredAt,
    agree: publishedChecked.verifiedOn === derivedChecked.measuredAt,
  });
}

/**
 * #528: the origin-category table is a census figure too. Its denominator, coverage, publish/drop decision and every
 * per-category count are re-derived from the classifier rows. A table that says "21 sell or gate agent spend" fails
 * here if the rows say 20.
 */
rows.push(...compareCensus(derivedOrigin, publishedOrigin, "origin."));
rows.push({
  statistic: "origin.categorySum",
  published: publishedOrigin?.classified,
  derived: derivedOrigin.byCategory.reduce((sum, category) => sum + category.count, 0),
  agree:
    publishedOrigin?.classified ===
    derivedOrigin.byCategory.reduce((sum, category) => sum + category.count, 0),
});

printRows(rows);

const disagreements = rows.filter((row) => !row.agree);
if (disagreements.length > 0) {
  console.error(`\nderive-census: ${disagreements.length} published census figure(s) disagree with the raw rows:`);
  for (const row of disagreements) {
    console.error(`  ${row.statistic}: published ${formatValue(row.published)}, rows say ${formatValue(row.derived)}`);
  }
  console.error("  regenerate with `node scripts/gen-catalogue-snapshot.mjs` (supply), `node scripts/gen-checked-sellers.mjs` (checked) or `node scripts/gen-origin-categories.mjs` (origins)");
  process.exit(10);
}

console.log(
  `\nderive-census: ${rows.length} figure(s) agree — supply ${derivedSupply.snapshot ?? "(fixture)"}, checked ${derivedChecked?.measuredAt ?? "skipped"}`,
);
process.exit(0);
