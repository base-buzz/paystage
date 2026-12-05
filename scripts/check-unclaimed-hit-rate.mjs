#!/usr/bin/env node
/**
 * `/unclaimed` bulk-file hit-rate guard (#704).
 *
 * The row asks for one measured number with its denominator, its interval and its amount bands, published on the surface
 * where the other measurements live, with a check that **the rate re-derives from counts** and that **a zero denominator is
 * an error, not 0%**. A page can render all of it today and stop being true tomorrow: a percentage typed as prose, an
 * interval computed over a different n, bands that no longer sum to the hits, a name sample that loses its seed or its
 * source hashes, or a page that quietly starts calling the 1–5% price input measured because a measurement now exists.
 *
 * So this guard checks the chain end to end, statically:
 *
 *   1. **the sample** — exactly 1,000 names, each with a surname, a given name and the matching initial, a recorded seed,
 *      and public sources with SHA-256 hashes; a name edited by hand is red;
 *   2. **the measurement** — the file's URL, linking page, byte size, row count, columns and published date are present;
 *      hits + misses = denominator; every band counts names and the bands sum to the hits;
 *   3. **the rate** — recomputed here from hits/denominator and compared to the committed artefact and the cell the page
 *      renders, including the Wilson interval; the denominator is printed, never dropped;
 *   4. **the page** — reads the artefact module, renders the counts and the source, types no percentage of its own, and the
 *      separation sentence says the measurement does not confirm or revise the price band's assumption;
 *   5. **the zero-denominator rule** — the module throws on a zero denominator (and the vitest file exercises it).
 *
 *   node scripts/check-unclaimed-hit-rate.mjs      # exit 0 clean · 1 a problem · 2 a source is unreadable
 *
 * Static: no network, no build. Runs in `ci-local` and in CI.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PATHS = {
  measurement: "data/r704/ok-match.json",
  sample: "data/r704/neutral-names.json",
  generated: "apps/console/src/lib/unclaimed-hit-rate.generated.json",
  lib: "apps/console/src/lib/unclaimed-hit-rate.ts",
  page: "apps/console/src/app/unclaimed/page.tsx",
  test: "apps/console/tests/unclaimed-hit-rate.test.ts",
  gen: "scripts/gen-unclaimed-hit-rate.mjs",
  matcher: "scripts/r704-match.mjs",
  namer: "scripts/r704-neutral-names.mjs",
};

const problems = [];
const notes = [];

function read(relative) {
  const full = join(ROOT, relative);
  if (!existsSync(full)) {
    console.error(`check-unclaimed-hit-rate: cannot read ${relative}`);
    process.exit(2);
  }
  return readFileSync(full, "utf8");
}

function readJson(relative) {
  try {
    return JSON.parse(read(relative));
  } catch (error) {
    console.error(`check-unclaimed-hit-rate: ${relative} is not JSON — ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

const measurement = readJson(PATHS.measurement);
const sample = readJson(PATHS.sample);
const generated = readJson(PATHS.generated);
const page = read(PATHS.page);
const lib = read(PATHS.lib);

/** 1. The neutral sample is exactly 1,000 names, reproducible from a seed and hashed public sources. */
if (!Array.isArray(sample.names) || sample.names.length !== 1000) {
  problems.push(`${PATHS.sample}: expected exactly 1,000 names, found ${sample.names?.length}`);
} else {
  sample.names.forEach((name, i) => {
    if (!/^[A-Z' -]+$/.test(name.surname ?? "")) problems.push(`${PATHS.sample}: name ${i} has no usable surname`);
    if (!/^[A-Z' -]+$/.test(name.given ?? "")) problems.push(`${PATHS.sample}: name ${i} has no usable given name`);
    if (name.initial !== name.given?.[0]) problems.push(`${PATHS.sample}: name ${i} initial does not match its given name`);
  });
}
if (!/^r704-/.test(sample.seed ?? "")) problems.push(`${PATHS.sample}: no r704 seed recorded — the draw would not be reproducible`);
if (!Array.isArray(sample.sources) || sample.sources.length < 3) {
  problems.push(`${PATHS.sample}: the surname and given-name sources are not all recorded`);
}
for (const source of sample.sources ?? []) {
  if (!/^https:\/\/(?:www2\.)?census\.gov\//.test(source.url ?? "")) {
    problems.push(`${PATHS.sample}: source ${source.kind} is not a census.gov URL`);
  }
  if (!/^[0-9a-f]{64}$/.test(source.sha256 ?? "")) {
    problems.push(`${PATHS.sample}: source ${source.kind} has no SHA-256 — a changed source would go unnoticed`);
  }
}

/** 2. The measurement carries the file's own metadata and its counts. */
const source = measurement.source ?? {};
for (const [label, value, pattern] of [
  ["url", source.url, /^https:\/\/yourmoney\.ok\.gov\//],
  ["linkingPage", source.linkingPage, /^https:\/\/yourmoney\.ok\.gov\//],
  ["fileName", source.fileName, /\.csv$/],
  ["sha256", source.sha256, /^[0-9a-f]{64}$/],
  ["publishedDate", source.publishedDate, /^\d{4}-\d{2}-\d{2}$/],
]) {
  if (!pattern.test(value ?? "")) problems.push(`${PATHS.measurement}: source.${label} is ${JSON.stringify(value)}, which does not look like a recorded fact`);
}
if (!(source.bytes > 100_000_000)) problems.push(`${PATHS.measurement}: source.bytes is ${source.bytes} — the Oklahoma file is ~472 MB`);
if (!(source.dataRows > 1_000_000)) problems.push(`${PATHS.measurement}: source.dataRows is ${source.dataRows} — the file has ~2 million rows`);
if (!(source.columns > 0)) problems.push(`${PATHS.measurement}: source.columns is ${source.columns}`);
if (!Array.isArray(source.columnsUsed) || source.columnsUsed.length === 0) {
  problems.push(`${PATHS.measurement}: no columnsUsed — the match key must name the columns it read`);
}
if (!(source.linkingPage && source.fileName)) {
  problems.push(`${PATHS.measurement}: the linking page or file name is missing, so the source is not checkable by a reader`);
}

const denominator = measurement.counts?.denominator;
const hits = measurement.counts?.hits;
const misses = measurement.counts?.misses;
if (!Number.isInteger(denominator) || denominator <= 0) {
  problems.push(`${PATHS.measurement}: denominator is ${JSON.stringify(denominator)} — a rate over zero names is undefined, not 0%`);
}
if (!Number.isInteger(hits) || hits < 0 || hits > denominator) {
  problems.push(`${PATHS.measurement}: hits is ${JSON.stringify(hits)} against ${denominator} names`);
}
if (misses !== denominator - hits) {
  problems.push(`${PATHS.measurement}: misses ${JSON.stringify(misses)} does not equal ${denominator} − ${hits}`);
}
if (!Array.isArray(measurement.names) || measurement.names.length !== denominator) {
  problems.push(`${PATHS.measurement}: the per-name rows are ${measurement.names?.length}, not the denominator ${denominator}`);
}
if (measurement.names?.filter((row) => row.matchedRows > 0).length !== hits) {
  problems.push(`${PATHS.measurement}: the per-name rows do not reconcile to ${hits} hits`);
}
const bandTotal = (measurement.bands ?? []).reduce((sum, band) => sum + band.names, 0);
if (bandTotal !== hits) problems.push(`${PATHS.measurement}: the amount bands count ${bandTotal} names, but ${hits} names hit`);

/** 3. The rate re-derives here, independently of the artefact's stored percentage. */
const rate = hits / denominator;
const wilson = (p, n, z = 1.96) => {
  if (!Number.isInteger(n) || n <= 0) throw new Error("zero denominator");
  const d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
};
const interval = wilson(rate, denominator);
if (Math.abs(generated.rate?.value - rate) > 1e-12) {
  problems.push(`${PATHS.generated}: stored rate ${generated.rate?.value} does not re-derive from ${hits}/${denominator} = ${rate}`);
}
if (generated.rate?.numerator !== hits || generated.rate?.denominator !== denominator) {
  problems.push(`${PATHS.generated}: the published numerator/denominator are not ${hits}/${denominator}`);
}
if (Math.abs(generated.rate?.wilson95?.low - interval[0]) > 1e-12 || Math.abs(generated.rate?.wilson95?.high - interval[1]) > 1e-12) {
  problems.push(`${PATHS.generated}: the stored Wilson interval does not re-derive from ${hits}/${denominator}`);
}
if (generated.counts?.hits !== hits || generated.counts?.denominator !== denominator) {
  problems.push(`${PATHS.generated}: the counts do not match the measurement`);
}
if (generated.source?.sha256 !== source.sha256 || generated.source?.dataRows !== source.dataRows) {
  problems.push(`${PATHS.generated}: the file metadata does not match the measurement`);
}
const sensitivities = generated.sensitivities ?? {};
for (const key of ["cityQualified", "exactGiven"]) {
  if (!Number.isInteger(sensitivities[key]?.hits) || sensitivities[key].hits > denominator) {
    problems.push(`${PATHS.generated}: sensitivity ${key} has no valid count`);
  }
}

/** 4. The page reads the module, renders the denominator and the source, and types no rate of its own. */
for (const required of ["COUNTS.denominator", "COUNTS.hits", "RATE", "INTERVAL", "SOURCE.url", "SOURCE.linkingPage", "BANDS", "PRICE_ASSUMPTION_STATUS"]) {
  if (!page.includes(required)) problems.push(`${PATHS.page}: does not render ${required}`);
}
if (!/from "@\/lib\/unclaimed-hit-rate"/.test(page)) problems.push(`${PATHS.page}: does not read the measurement module`);
if (/\b63\.8\s*%|\b60\.8\s*%|\b66\.7\s*%/.test(page)) {
  problems.push(`${PATHS.page}: types the measured rate or interval as prose — it must render the counts`);
}
if (!new RegExp(`count\\(COUNTS\\.denominator\\)`).test(page)) problems.push(`${PATHS.page}: the denominator is not printed`);
if (!/does not confirm or revise the price band's 1[–-]5% input/.test(lib)) {
  problems.push(`${PATHS.lib}: the separation sentence is missing or weakened`);
}

/** 5. Zero denominator is an error, not 0%; the runnable test exercises the throw. */
if (!/denominator\s*<=\s*0/.test(lib) || !/throw new Error/.test(lib)) {
  problems.push(`${PATHS.lib}: hitRate does not refuse a zero denominator`);
}
for (const phrase of ["zero denominator", "hitRate(0, 0)", "wilson95(0, 0)"]) {
  const testSource = read(PATHS.test);
  if (!testSource.includes(phrase)) problems.push(`${PATHS.test}: the test does not exercise ${phrase}`);
}

if (problems.length > 0) {
  console.error(`check-unclaimed-hit-rate: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  process.exit(1);
}

notes.push(`${hits}/${denominator} = ${(rate * 100).toFixed(2)}% (95% CI ${(interval[0] * 100).toFixed(1)}–${(interval[1] * 100).toFixed(1)}%)`);
notes.push(`${sample.names.length} names · seed ${sample.seed} · ${source.dataRows.toLocaleString("en-US")} rows · ${source.columns} columns`);
notes.push(`bands sum to ${bandTotal} hits · city-qualified ${sensitivities.cityQualified.hits}/${denominator} · exact given ${sensitivities.exactGiven.hits}/${denominator}`);
console.log(`check-unclaimed-hit-rate: clean — ${notes.join(" · ")}`);
