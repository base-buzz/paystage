#!/usr/bin/env node
/**
 * Publish the #704 bulk-file hit rate as a committed artefact (#704).
 *
 * `data/r704/ok-match.json` is the measurement: 1,000 neutral names, the Oklahoma file's own counts, and every matched
 * name. This script projects it into the small JSON `/unclaimed` renders, and **derives** the rate and the interval from
 * the counts instead of copying a percentage. The page re-derives them again at render time, so a stored number that
 * drifts is caught in two places:
 *
 *   node scripts/gen-unclaimed-hit-rate.mjs           # write the page's artefact
 *   node scripts/gen-unclaimed-hit-rate.mjs --check   # exit 10 when the committed bytes no longer re-derive
 *
 * Exit 0 written/in step · 10 out of step · 2 the measurement is missing or invalid.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MEASUREMENT = join(ROOT, "data/r704/ok-match.json");
const NAMES = join(ROOT, "data/r704/neutral-names.json");
const OUT = join(ROOT, "apps/console/src/lib/unclaimed-hit-rate.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(`gen-unclaimed-hit-rate: ${message}`);
  process.exit(code);
};

for (const [label, file] of [["measurement", MEASUREMENT], ["name sample", NAMES]]) {
  if (!existsSync(file)) fail(2, `${label} missing at ${file} — run scripts/r704-match.mjs first`);
}

let measurement;
let sample;
try {
  measurement = JSON.parse(readFileSync(MEASUREMENT, "utf8"));
  sample = JSON.parse(readFileSync(NAMES, "utf8"));
} catch (error) {
  fail(2, `a source is not JSON — ${error instanceof Error ? error.message : error}`);
}

/** Wilson score interval, recomputed here rather than trusted from the measurement file. */
function wilson95(hits, n, z = 1.96) {
  if (!Number.isInteger(hits) || !Number.isInteger(n) || n <= 0) {
    throw new Error(`wilson95: ${hits}/${n} is not a rate — a zero or non-integer denominator is undefined, not 0%`);
  }
  if (hits < 0 || hits > n) throw new Error(`wilson95: ${hits} hits out of ${n} is impossible`);
  const p = hits / n;
  const denominator = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

const counts = measurement.counts ?? {};
const denominator = counts.denominator;
const hits = counts.hits;
if (!Number.isInteger(denominator) || denominator <= 0) {
  fail(2, `the measurement's denominator is ${JSON.stringify(denominator)} — a hit rate over zero names is undefined, not 0%`);
}
if (!Number.isInteger(hits) || hits < 0 || hits > denominator) {
  fail(2, `the measurement's hits are ${JSON.stringify(hits)} against ${denominator} names`);
}
if (counts.misses !== denominator - hits) {
  fail(2, `the measurement says ${counts.misses} misses, but ${denominator} − ${hits} = ${denominator - hits}`);
}
if (sample.names?.length !== denominator) {
  fail(2, `the name sample carries ${sample.names?.length} names, the measurement says ${denominator}`);
}

const rate = hits / denominator;
const interval = wilson95(hits, denominator);
const bandTotal = (measurement.bands ?? []).reduce((sum, band) => sum + band.names, 0);
if (bandTotal !== hits) fail(2, `the amount bands count ${bandTotal} names, but ${hits} names hit`);

const payload = {
  schema: "paystage-unclaimed-hit-rate/v1",
  row: 704,
  measuredAt: measurement.measuredAt,
  headline:
    "1,000 neutral US names matched against Oklahoma's owner-level unclaimed-property CSV by last name + given-name initial",
  source: {
    url: measurement.source.url,
    linkingPage: measurement.source.linkingPage,
    fileName: measurement.source.fileName,
    bytes: measurement.source.bytes,
    sha256: measurement.source.sha256,
    dataRows: measurement.source.dataRows,
    malformedRows: measurement.source.malformedRows,
    columns: measurement.source.columns,
    columnsUsed: measurement.source.columnsUsed,
    publishedDate: measurement.source.publishedDate,
    publishedDateEvidence: measurement.source.publishedDateEvidence,
    fetchedAt: measurement.source.fetchedAt,
  },
  sample: {
    seed: measurement.sample.seed,
    n: measurement.sample.n,
    derivation: measurement.sample.derivation,
    sources: measurement.sample.sources,
  },
  counts: {
    denominator,
    hits,
    misses: counts.misses,
    cityQualifiedHits: counts.cityQualifiedHits,
    exactGivenHits: counts.exactGivenHits,
  },
  rate: {
    numerator: hits,
    denominator,
    value: rate,
    percent: rate * 100,
    wilson95: { low: interval[0], high: interval[1], percentLow: interval[0] * 100, percentHigh: interval[1] * 100 },
  },
  sensitivities: {
    cityQualified: {
      hits: counts.cityQualifiedHits,
      denominator,
      percent: (counts.cityQualifiedHits / denominator) * 100,
      wilson95: wilson95(counts.cityQualifiedHits, denominator),
    },
    exactGiven: {
      hits: counts.exactGivenHits,
      denominator,
      percent: (counts.exactGivenHits / denominator) * 100,
      wilson95: wilson95(counts.exactGivenHits, denominator),
    },
    namesWithAFileFullGiven: measurement.sensitivities?.namesWithAFileFullGiven ?? null,
  },
  bands: measurement.bands,
  bandBasis: measurement.bandBasis,
  matchedRows: measurement.matchedRows,
  matchKey: measurement.matchKey,
};

const text = `${JSON.stringify(payload, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) fail(10, `${OUT.replace(`${ROOT}/`, "")} is missing — run without --check and commit the result`);
  if (readFileSync(OUT, "utf8") !== text) {
    fail(
      10,
      `${OUT.replace(`${ROOT}/`, "")} no longer re-derives from ${MEASUREMENT.replace(`${ROOT}/`, "")} — a count changed, a band drifted, or the artefact was edited by hand. Re-run and commit.`,
    );
  }
  console.log(`gen-unclaimed-hit-rate: ${hits}/${denominator} (${(rate * 100).toFixed(2)}%, 95% CI ${(interval[0] * 100).toFixed(2)}–${(interval[1] * 100).toFixed(2)}%) re-derived from the counts`);
  process.exit(0);
}

writeFileSync(OUT, text);
console.log(
  `gen-unclaimed-hit-rate: ${hits}/${denominator} (${(rate * 100).toFixed(2)}%, 95% CI ${(interval[0] * 100).toFixed(2)}–${(interval[1] * 100).toFixed(2)}%) → ${OUT.replace(`${ROOT}/`, "")}`,
);
