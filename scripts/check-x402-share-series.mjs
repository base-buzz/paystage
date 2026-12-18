#!/usr/bin/env node
/**
 * #1367's guard: the x402 share is captured **weekly at a fixed weekday and hour under the 826-payee
 * map**, the page prints each point's numerator and denominator beside the share, and no copy calls the
 * share growth unless the x402 transfer count rose.
 *
 * All static or committed bytes, **no network**:
 *
 *  1. the committed series holds at least four complete weekly points at the same slot (Wednesday
 *     02:00–03:00 UTC), each re-deriving its share from its own x402 count and all-USDC count and value;
 *  2. the 826-payee map is present (805 watchlist + the 21 directory payees), floor stated, and every
 *     point was measured under it;
 *  3. the weekly job pins the fixed slot, runs through `bin/x402-share.mjs`, writes one point and has an
 *     offline `--check`; the scheduled workflow runs at the fixed weekday/hour and opens a PR;
 *  4. the page component reads the committed series through the typed reader, prints the fraction and
 *     both sides for every point, and contains no growth wording when the x402 count did not rise.
 *
 * Runs in `scripts/ci-local.mjs`'s fast pass.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  series: join(ROOT, "apps/console/src/lib/x402-share-series.generated.json"),
  module: join(ROOT, "apps/console/src/lib/x402-share-series.ts"),
  component: join(ROOT, "apps/console/src/components/X402ShareSeries.tsx"),
  market: join(ROOT, "apps/console/src/components/board-site/MarketSections.tsx"),
  test: join(ROOT, "apps/console/tests/x402-share-series.test.ts"),
  watchlist: join(ROOT, "apps/console/src/lib/payto-watchlist-826.generated.json"),
  generator: join(ROOT, "bin/x402-share-weekly.mjs"),
  shareGenerator: join(ROOT, "bin/x402-share.mjs"),
  workflow: join(ROOT, ".github/workflows/x402-share-weekly.yml"),
};
const SLOT = { weekday: "Wednesday", weekdayUtc: 3, hourUtc: 2, durationMinutes: 60, label: "Wednesdays 02:00–03:00 UTC" };
const MAP_SIZE = 826;
const MAP_EVM_MATCHABLE = 823;
const MIN_POINTS = 4;
const AX1 = "0x7284d41b5b852f2bd4c99bdf95043d84452d299c";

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
const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);
const isInteger = (v) => typeof v === "number" && Number.isInteger(v);
const isIso = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const tolerance = 1e-9;

const series = readJson(FILES.series, "the weekly x402 share series");
const watchlist = readJson(FILES.watchlist, "the 826-payee map");
const moduleSource = read(FILES.module, "the weekly series module");
const component = read(FILES.component, "the weekly series component");
const market = read(FILES.market, "the market tab");
const test = read(FILES.test, "the weekly series test");
const generator = read(FILES.generator, "the weekly capture job");
const shareGenerator = read(FILES.shareGenerator, "the x402 share measurement");
const workflow = read(FILES.workflow, "the weekly workflow");

if (watchlist) {
  const addresses = watchlist.addresses ?? [];
  if (addresses.length !== MAP_SIZE) fail(`the 826-payee map holds ${addresses.length} addresses, not ${MAP_SIZE}`);
  if (watchlist.coverage?.addresses !== MAP_SIZE) fail(`watchlist coverage names ${watchlist.coverage?.addresses} addresses, not ${MAP_SIZE}`);
  if (watchlist.coverage?.evmMatchable !== MAP_EVM_MATCHABLE) {
    fail(`watchlist coverage names ${watchlist.coverage?.evmMatchable} EVM-matchable addresses, not ${MAP_EVM_MATCHABLE}`);
  }
  const seen = new Set();
  for (const entry of addresses) {
    const key = String(entry?.payTo ?? "").toLowerCase();
    if (!key) fail("the 826-payee map has an entry with no payTo");
    if (seen.has(key)) fail(`the 826-payee map repeats ${entry.payTo}`);
    seen.add(key);
  }
  if (!seen.has(AX1)) fail("the 826-payee map omits AX1, the largest known x402 seller (R62)");
}

if (series) {
  if (series.schema !== "paystage-x402-share-series/v1") fail(`series schema is "${series.schema}"`);
  if (!series.slot || series.slot.weekdayUtc !== SLOT.weekdayUtc || series.slot.hourUtc !== SLOT.hourUtc || series.slot.durationMinutes !== SLOT.durationMinutes) {
    fail(`series slot is not the fixed ${SLOT.label} window`);
  }
  if (!series.map || series.map.knownPayees !== MAP_SIZE) fail(`series map is ${series.map?.knownPayees}, not ${MAP_SIZE}`);
  if (series.map?.evmMatchable !== MAP_EVM_MATCHABLE) fail(`series map names ${series.map?.evmMatchable} EVM-matchable addresses, not ${MAP_EVM_MATCHABLE}`);
  if (series.map?.floor !== true) fail("series map does not state the share is a floor");
  if (typeof series.map?.statement !== "string" || !/floor/i.test(series.map.statement)) fail("series map statement does not say floor");
  if (watchlist && series.map?.knownPayees !== (watchlist.addresses ?? []).length) {
    fail(`series map names ${series.map?.knownPayees} payees but the committed map holds ${(watchlist.addresses ?? []).length}`);
  }
  const points = Array.isArray(series.points) ? series.points : [];
  if (points.length < MIN_POINTS) fail(`series holds ${points.length} weekly points, fewer than ${MIN_POINTS}`);
  const complete = points.filter((point) => point?.partial === false && point?.failedChunks === 0);
  if (complete.length < MIN_POINTS) fail(`series holds ${complete.length} complete weekly points, fewer than ${MIN_POINTS}`);
  const seen = new Set();
  let previous = null;
  for (const [index, point] of points.entries()) {
    const at = `point ${index + 1}${point?.week ? ` (${point.week})` : ""}`;
    if (typeof point?.week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(point.week)) fail(`${at}: week is not YYYY-MM-DD`);
    if (!isIso(point?.window?.from) || !isIso(point?.window?.to)) {
      fail(`${at}: window is not a pair of ISO timestamps`);
      continue;
    }
    const from = Date.parse(point.window.from);
    const to = Date.parse(point.window.to);
    if (to - from !== SLOT.durationMinutes * 60_000) fail(`${at}: window is not ${SLOT.durationMinutes} minutes`);
    const fromDate = new Date(from);
    if (fromDate.getUTCDay() !== SLOT.weekdayUtc) fail(`${at}: window does not start on ${SLOT.weekday} UTC`);
    if (fromDate.getUTCHours() !== SLOT.hourUtc || fromDate.getUTCMinutes() !== 0) fail(`${at}: window does not start at 02:00 UTC`);
    if (point.week !== new Date(from).toISOString().slice(0, 10)) fail(`${at}: week does not match the window's UTC date`);
    if (!isIso(point?.measuredAt)) fail(`${at}: measuredAt is not a timestamp`);
    if (!point?.blockRange || !isInteger(point.blockRange.from) || !isInteger(point.blockRange.to) || point.blockRange.from <= 0 || point.blockRange.to < point.blockRange.from) {
      fail(`${at}: block range is invalid`);
    }
    if (point?.mapSize !== MAP_SIZE) fail(`${at}: map size is ${point?.mapSize}, not ${MAP_SIZE}`);
    if (!isInteger(point?.x402Count) || point.x402Count < 0) fail(`${at}: x402 count is not a non-negative integer`);
    if (!isInteger(point?.allUsdcCount) || point.allUsdcCount <= 0) fail(`${at}: all-USDC count is not a positive integer`);
    if (isInteger(point?.x402Count) && isInteger(point?.allUsdcCount)) {
      if (point.x402Count > point.allUsdcCount) fail(`${at}: x402 count exceeds all-USDC count`);
      if (point.allUsdcCount > 0 && Math.abs(point.shareByCount - point.x402Count / point.allUsdcCount) > tolerance) {
        fail(`${at}: count share does not re-derive from x402Count/allUsdcCount`);
      }
    }
    if (!isFiniteNumber(point?.value?.x402Usd) || point.value.x402Usd < 0) fail(`${at}: x402 USD value is invalid`);
    if (!isFiniteNumber(point?.value?.allUsdcUsd) || point.value.allUsdcUsd <= 0) fail(`${at}: all-USDC USD value is invalid`);
    if (isFiniteNumber(point?.value?.x402Usd) && isFiniteNumber(point?.value?.allUsdcUsd) && point.value.allUsdcUsd > 0) {
      if (point.value.x402Usd > point.value.allUsdcUsd) fail(`${at}: x402 USD value exceeds all-USDC USD value`);
      if (Math.abs(point.shareByValue - point.value.x402Usd / point.value.allUsdcUsd) > Math.max(tolerance, Math.abs(point.shareByValue) * 1e-6)) {
        fail(`${at}: value share does not re-derive from x402Usd/allUsdcUsd`);
      }
    }
    for (const [side, interval, share] of [
      ["count", point?.countInterval, point?.shareByCount],
      ["value", point?.valueInterval, point?.shareByValue],
    ]) {
      if (!Array.isArray(interval) || interval.length !== 2 || !isFiniteNumber(interval[0]) || !isFiniteNumber(interval[1])) fail(`${at}: ${side} interval is not a pair of numbers`);
      else if (!(interval[0] <= share && share <= interval[1])) fail(`${at}: ${side} share is outside its interval`);
    }
    if (!isInteger(point?.chunks) || point.chunks <= 0) fail(`${at}: chunks is not positive`);
    if (!isInteger(point?.failedChunks) || point.failedChunks < 0) fail(`${at}: failedChunks is not non-negative`);
    if (isInteger(point?.chunks) && isInteger(point?.failedChunks) && point.failedChunks > point.chunks) fail(`${at}: failedChunks exceeds chunks`);
    if (typeof point?.partial !== "boolean") fail(`${at}: partial is not a boolean`);
    else if (point.partial !== (isInteger(point.failedChunks) && point.failedChunks > 0)) fail(`${at}: partial does not agree with failedChunks`);
    if (!Array.isArray(point?.endpoints) || point.endpoints.length === 0) fail(`${at}: no endpoint named`);
    if (typeof point?.week === "string") {
      if (seen.has(point.week)) fail(`${at}: duplicate week`);
      seen.add(point.week);
    }
    if (previous && isIso(previous.window?.from)) {
      const gapDays = (Date.parse(point.window.from) - Date.parse(previous.window.from)) / 86_400_000;
      if (!(gapDays > 0)) fail(`${at}: points are not in ascending week order`);
      else if (gapDays % 7 !== 0) fail(`${at}: ${gapDays} days after the previous point — not a whole number of weeks`);
    }
    previous = point;
  }
}

if (moduleSource) {
  if (!/export function readX402ShareSeries/.test(moduleSource)) fail("the series module has no readX402ShareSeries()");
  if (!/export function pointFraction/.test(moduleSource)) fail("the series module has no pointFraction()");
  if (!/export function describeShareMove/.test(moduleSource)) fail("the series module has no describeShareMove()");
  if (!/growthLanguageAllowed/.test(moduleSource) || !/countRose/.test(moduleSource)) {
    fail("describeShareMove does not encode the count-rose rule for growth wording");
  }
  if (!/denominator, not from more x402 transfers/.test(moduleSource)) {
    fail("the movement copy does not say a higher share without a rising count came from the denominator");
  }
  if (!/SERIES_MIN_POINTS\s*=\s*4/.test(moduleSource)) fail("the module does not require four points for readiness");
  if (!/Wednesdays 02:00–03:00 UTC/.test(moduleSource)) fail("the module does not name the fixed Wednesday slot");
}

if (component) {
  if (!/data-x402-share-series="true"/.test(component)) fail("the component does not carry a data-x402-share-series marker");
  if (!/data-x402-series-point=/.test(component)) fail("the component does not mark each weekly point");
  if (!/data-x402-series-fraction="count"/.test(component) || !/data-x402-series-fraction="value"/.test(component)) {
    fail("the component does not mark the count and value fractions");
  }
  if (!/readX402ShareSeries/.test(component)) fail("the component does not read the committed series through the typed reader");
  if (!/pointFraction\(point, "count"\)/.test(component) || !/pointFraction\(point, "value"\)/.test(component)) {
    fail("the component does not derive both fractions from the point");
  }
  if (!/\{countFraction\.text\}/.test(component) || !/\{countFraction\.numeratorLabel\}/.test(component) || !/\{countFraction\.denominatorLabel\}/.test(component)) {
    fail("the component does not print the count fraction with both sides named");
  }
  if (/formatSharePercent\(/.test(component)) fail("the component formats a percentage itself — it must come from pointFraction()");
  if (!/latestShareMove\(/.test(component)) fail("the component does not derive the movement sentence from the two latest points");
  if (!/seriesReadiness\(/.test(component)) fail("the component does not state weekly-series readiness");
  if (!/containsGrowthLanguage\(/.test(component)) fail("the component has no render guard against growth wording when the count did not rise");
  const copyOnly = component
    .replace(/growthLanguageAllowed/g, "")
    .replace(/containsGrowthLanguage/g, "")
    .replace(/data-x402-share-series-move=/g, "");
  if (/\b(?:growing|growth|grows?|grew|rising|rose)\b/i.test(copyOnly)) {
    fail("the component carries growth wording; a share move may not be called growth without the x402 count rising");
  }
}

if (market && !/X402ShareSeries/.test(market)) fail("the market tab does not render the weekly series");
if (test) {
  if (!/data-x402-share-series/.test(test) || !/renderToStaticMarkup/.test(test)) fail("the test does not render the weekly block");
  if (!/does not read as growth|not read as growth|growth wording|count-not-up/.test(test)) fail("the test has no negative proof for growth wording");
  if (!/at least four weekly points/.test(test)) fail("the test does not assert four weekly points at the same hour");
  if (!/826-payee map/.test(test)) fail("the test does not assert the 826-payee map");
  if (/\bfetch\s*\(|https?:\/\//.test(test.replace(/https:\/\/example\.test/g, ""))) fail("the test references the network — it must run on committed bytes");
}

if (generator) {
  if (!/SLOT_WEEKDAY_UTC\s*=\s*3/.test(generator)) fail("the weekly job does not pin Wednesday (UTC day 3)");
  if (!/SLOT_HOUR_UTC\s*=\s*2/.test(generator)) fail("the weekly job does not pin 02:00 UTC");
  if (!/SLOT_DURATION_MINUTES\s*=\s*60/.test(generator)) fail("the weekly job does not pin a one-hour window");
  if (!/MAP_SIZE\s*=\s*826/.test(generator)) fail("the weekly job does not pin the 826-payee map");
  if (!/bin\/x402-share\.mjs/.test(generator)) fail("the weekly job does not call the x402-share measurement");
  if (!/transfers1h/.test(generator)) fail("the weekly job does not read the merged transfers1h field from bin/x402-share.mjs");
  if (!/writeFileSync/.test(generator) || !/renameSync/.test(generator)) fail("the weekly job does not write the series atomically");
  if (!/--check/.test(generator)) fail("the weekly job has no offline --check mode");
  if (/sendTransaction|writeContract|privateKey|mnemonic|signTransaction/.test(generator)) {
    fail("the weekly job contains a wallet/payment path — this is read-only chain data");
  }
  if (shareGenerator && !/x402-share/.test(generator)) fail("the weekly job does not reference the share measurement");
}
if (workflow) {
  const cron = /cron:\s*["'](\S+ \S+ \S+ \S+ \S+)["']/.exec(workflow)?.[1];
  if (!cron) fail("the weekly workflow has no schedule cron");
  else {
    const [minute, hour, , , dow] = cron.split(/\s+/);
    if (dow !== String(SLOT.weekdayUtc)) fail(`the weekly workflow cron day-of-week is "${dow}", not the fixed Wednesday (${SLOT.weekdayUtc})`);
    if (hour !== String(SLOT.hourUtc + SLOT.durationMinutes / 60)) {
      fail(`the weekly workflow cron hour is "${hour}" — it should run after the fixed ${SLOT.label} slot closes (hour ${SLOT.hourUtc + SLOT.durationMinutes / 60})`);
    }
    if (!/^\d+$/.test(minute ?? "")) fail("the weekly workflow cron minute is not numeric");
  }
  if (!/workflow_dispatch/.test(workflow)) fail("the weekly workflow has no workflow_dispatch trigger");
  if (!/node bin\/x402-share-weekly\.mjs/.test(workflow)) fail("the weekly workflow does not run the weekly capture job");
  if (!/node bin\/x402-share-weekly\.mjs --check/.test(workflow)) fail("the weekly workflow does not run the offline series check");
  if (!/gh pr create/.test(workflow)) fail("the weekly workflow does not open a PR for the new point");
  if (/git push[^\n]*origin[^\n]*\bmain\b/.test(workflow)) fail("the weekly workflow pushes to main; it must open a PR");
}

if (failures.length > 0) {
  console.error("check-x402-share-series: FAIL");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(
  `check-x402-share-series: ok (${series?.points?.length ?? 0} weekly points at ${series?.slot?.label ?? "the fixed slot"}, ${series?.map?.knownPayees ?? 0}-payee map, fraction + both sides rendered, growth wording gated)`,
);
