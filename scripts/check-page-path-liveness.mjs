#!/usr/bin/env node
/**
 * The guard for #791: a page-derived price may only be emitted when its path answers.
 *
 * Read-only, offline, committed bytes only. It re-derives every state from the committed probe bytes
 * and refuses the record when:
 *
 *   1. the three-state counts do not add up to the sample;
 *   2. an emitted price is not `live` or carries no path probe;
 *   3. a stale-path or dead-host row is missing from `withheld`, or labelled with the wrong cause;
 *   4. the R133 sample is no longer 80 pages, or its states are outside the three allowed values;
 *   5. the publisher whose page and challenge disagree is averaged away instead of named;
 *   6. the price-index page does not read the record through the typed module.
 *
 *   node scripts/check-page-path-liveness.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 *
 * The live re-probe is `scripts/gen-page-path-liveness.mjs --probe`; CI never runs it, because another
 * party's host can go down and a red build on that is a gate people learn to bypass.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PAGE_PRICE_STATES,
  auditPagePriceIndex,
  classifyProbe,
  derivePagePriceIndex,
  stateLabel,
  unprobedPagePrices,
} from "./lib/page-path-liveness.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  sample: join(ROOT, "scripts/fixtures/r133-page-sample.json"),
  generated: join(ROOT, "apps/console/src/lib/page-path-liveness.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/page-path-liveness.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
};

const problems = [];
const fail = (message) => problems.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};

let sample = null;
try {
  sample = JSON.parse(read(FILES.sample, "the R133 sample"));
} catch (error) {
  console.error(`page-path-liveness: ${FILES.sample} is not JSON — ${error.message}`);
  process.exit(2);
}

let committed = null;
try {
  committed = JSON.parse(read(FILES.generated, "the committed liveness record"));
} catch (error) {
  console.error(`page-path-liveness: ${FILES.generated} is not JSON — ${error.message}`);
  process.exit(2);
}

/** 1–4. Re-derive everything from the probe bytes, then compare with the committed record. */
const { expected, problems: auditProblems } = auditPagePriceIndex(sample, committed);
for (const problem of auditProblems) fail(problem);

const rows = Array.isArray(sample?.rows) ? sample.rows : [];
if (sample?.id !== "r133") fail(`the sample is "${sample?.id}", not the R133 sample`);
if (sample?.sampledOn !== "2026-12-05") fail(`the sample date is "${sample?.sampledOn}", expected 2026-12-05`);
if (rows.length !== 80) fail(`the R133 sample has ${rows.length} rows, the published sample is 80`);

for (const row of rows) {
  const state = classifyProbe(row.probe);
  if (!PAGE_PRICE_STATES.includes(state)) fail(`${row.host}: state "${state}" is outside the three allowed states`);
  if (stateLabel(state) !== expected.rows.find((candidate) => candidate.host === row.host && candidate.url === row.url)?.stateLabel) {
    fail(`${row.host}: the committed state label does not match the probe`);
  }
  if (typeof row.url !== "string" || !/^https:\/\//.test(row.url)) fail(`${row.host}: no https page path`);
  if (!Number.isFinite(row.pagePriceUsd) || row.pagePriceUsd < 0) fail(`${row.host}: no readable page-derived price`);
  if (typeof row.pagePriceText !== "string" || !/^\$[0-9]/.test(row.pagePriceText)) fail(`${row.host}: no price text`);
  if (row.probe?.pathStatus === 404 && row.probe?.rootStatus === null) {
    fail(`${row.host}: a 404 path has no root probe — stale path and dead host cannot be told apart`);
  }
  if (typeof row.probe?.readOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.probe.readOn)) {
    fail(`${row.host}: the path probe has no read date`);
  }
}

/** 2. No emitted price may be non-live or unprobed. */
for (const problem of unprobedPagePrices(committed)) fail(problem);
for (const price of committed?.prices ?? []) {
  if (price.state !== "live" || price.stateLabel !== "answered") fail(`${price.host}: emitted price is state "${price.state}" / label "${price.stateLabel}"`);
  if (price.probe?.pathStatus === null || price.probe?.pathStatus === 404) fail(`${price.host}: emitted price has no answering path`);
}
for (const withheld of [...(committed?.withheld?.stalePath ?? []), ...(committed?.withheld?.deadHost ?? [])]) {
  if (withheld.state === "live") fail(`${withheld.host}: withheld as live`);
  if (!Array.isArray(committed?.prices) || committed.prices.some((price) => price.url === withheld.url)) {
    fail(`${withheld.host}: both withheld and emitted`);
  }
}

/** 5. The named operator and its page/challenge disagreement survive. */
const operators = committed?.operators ?? [];
const kopachelli = operators.find((operator) => operator.publisher === "kopachelli.workers.dev");
if (!kopachelli) {
  fail("the operator with the stale-path cluster is not named");
} else {
  if (kopachelli.stalePathCount < 2) fail("the named operator does not carry its stale-path count");
  if (!kopachelli.pageChallengeDisagreement) fail("the named operator's page/challenge disagreement is missing — it must be named, not averaged");
  if (kopachelli.pageChallengeDisagreement?.pageUsd === kopachelli.pageChallengeDisagreement?.challengeUsd) {
    fail("the named operator's page and challenge are shown equal, which would hide the disagreement");
  }
}

/** The R133 published aggregate is carried as a fact, including the correction the raw sample shows. */
const published = committed?.source?.r133Published ?? sample?.source?.r133Published ?? null;
if (!published) fail("the record does not state what R133 published");
else if (published.stalePath !== 3 || published.deadHost !== 3) fail("R133's published 3 stale / 3 dead counts are not recorded as published");

/** 6. The page reads the typed module, not a second copy. */
const page = read(FILES.page, "the price-index page");
const lib = read(FILES.lib, "the page-path-liveness module");
if (page && !/page-path-liveness/.test(page)) fail("the price-index page does not read the liveness record");
if (page && /stale.?path["']?\s*:\s*\d+/.test(page)) fail("the page types a withheld count instead of reading it");
if (lib && !/page-path-liveness\.generated\.json/.test(lib)) fail("the typed module does not import the committed record");
if (lib && !/isLivePrice|state === "live"/.test(lib)) fail("the module does not enforce that only live rows are prices");

if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(`page-path-liveness: ${problem}`);
  console.error(`page-path-liveness: ${problems.length} problem(s) — a page-derived price or its cause is unsupported`);
  process.exit(1);
}
console.log(
  `page-path-liveness: ${expected.population.sampled} page prices — ${expected.population.live} live emitted, ${expected.population.stalePath} stale path withheld, ${expected.population.deadHost} dead host withheld; ${operators.length} publisher named`,
);
