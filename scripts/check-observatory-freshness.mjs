#!/usr/bin/env node
/**
 * The guard for #775 / R124: the price column must say it is frozen, and every price figure must
 * carry the row's own `checkedAt` rather than the capture's date.
 *
 * R124 compared three observatory captures: `cheapestUsd` moved on **0 of 5,048 hosts** while
 * transfers and income moved on 2,514, because every host carries the same `checkedAt` of
 * 2026-11-20. The payload is refreshed; the row date never is. That makes a stale column look
 * current, which is the defect this check refuses to let back in.
 *
 * Read-only, offline, committed bytes only. It refuses the change when:
 *
 *   1. the listings capture has no readable capture date or no dated rows;
 *   2. the module that derives the counters or the copy is missing;
 *   3. the price page stops rendering the frozen-column sentence, the staleness counter, or the
 *      row-date label beside every price figure;
 *   4. the frozen sentence is not derived from the row date and the capture date, or the capture
 *      date is used as the price's date;
 *   5. the priced-hosts table stops showing the per-row check date it already carries.
 *
 *   node scripts/check-observatory-freshness.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  listings: join(ROOT, "apps/console/src/lib/listings.generated.json"),
  freshness: join(ROOT, "apps/console/src/lib/observatory-freshness.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  table: join(ROOT, "apps/console/src/components/PricedHostsTable.tsx"),
  pricedHosts: join(ROOT, "apps/console/src/lib/priced-hosts.ts"),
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
const json = (path, label) => {
  try {
    return JSON.parse(read(path, label));
  } catch (error) {
    console.error(`observatory-freshness: ${label} is not JSON — ${error.message}`);
    process.exit(2);
  }
};

const listings = json(FILES.listings, "the listings capture");
const source = read(FILES.freshness, "the freshness module");
const page = read(FILES.page, "the price-index page");
const table = read(FILES.table, "the priced-host table");
const pricedHosts = read(FILES.pricedHosts, "the priced-host module");

const DAY_MS = 86_400_000;
const dateOnly = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const hasPrice = (row) => isNumber(row?.cheapestUsd) || isNumber(row?.minPriceUsd);
const daysBetween = (older, newer) => {
  const from = Date.parse(`${older}T00:00:00Z`);
  const to = Date.parse(`${newer}T00:00:00Z`);
  return Number.isFinite(from) && Number.isFinite(to) ? Math.floor((to - from) / DAY_MS) : null;
};

const captureDate = dateOnly(listings.generatedAt);
const rows = Array.isArray(listings.listings) ? listings.listings : [];
if (captureDate === null) fail("the listings capture has no readable generatedAt date");
if (rows.length === 0) fail("the listings capture has no rows");

const threshold = Number(/STALE_AFTER_DAYS = (\d+)/.exec(source)?.[1]);
if (!Number.isInteger(threshold) || threshold <= 0) fail("the freshness module has no readable STALE_AFTER_DAYS threshold");

const dated = rows.filter((row) => dateOnly(row.checkedAt) !== null);
const priced = rows.filter(hasPrice);
const datedPriced = priced.filter((row) => dateOnly(row.checkedAt) !== null);
const rowDates = [...new Set(dated.map((row) => dateOnly(row.checkedAt)))].sort();
const rowDate = rowDates.length === 1 ? rowDates[0] : null;
const daysStale = rowDate === null || captureDate === null ? null : daysBetween(rowDate, captureDate);
const frozen = rowDate !== null && daysStale !== null && daysStale > 0;
const staleRows = dated.filter((row) => (daysBetween(dateOnly(row.checkedAt), captureDate) ?? 0) > threshold).length;
const stalePricedRows = datedPriced.filter((row) => (daysBetween(dateOnly(row.checkedAt), captureDate) ?? 0) > threshold).length;
const undatedRows = rows.length - dated.length;
const undatedPricedRows = priced.length - datedPriced.length;

/** 2. The module deriving the counters must still be the one the page reads. */
if (!/export function fieldFreshness/.test(source)) fail("the freshness module has no `fieldFreshness` derivation");
if (!/export function priceColumnFrozenSentence/.test(source)) fail("the freshness module has no frozen-column sentence");
if (!/export function stalenessCounterSentence/.test(source)) fail("the freshness module has no staleness counter");
if (!/export function figureDateLabel/.test(source)) fail("the freshness module has no per-figure date label");

/** 3. The page must render the sentence and the counter from that module, not retype them. */
if (!/from "@\/lib\/observatory-freshness"/.test(page)) fail("the price page does not import the freshness module");
if (!/priceColumnFrozenSentence\(\)/.test(page)) fail("the price page does not render `priceColumnFrozenSentence()`");
if (!/stalenessCounterSentence\(\)/.test(page)) fail("the price page does not render `stalenessCounterSentence()`");
if (!/figureDateLabel\(\)/.test(page)) fail("the price page does not render `figureDateLabel()`");
if (!/seriesPriceDateSentence\(\)/.test(page)) fail("the series does not state the row date behind its prices");
if (!/data-frozen-price-column/.test(page)) fail("the frozen-column sentence has no marker a test can find");
if (!/data-staleness-counter/.test(page)) fail("the staleness counter has no marker a test can find");
if (!/data-series-price-date/.test(page)) fail("the series row-date sentence has no marker a test can find");
if (!/\{rowDateLabel\}/.test(page)) fail("the series price cells do not render the per-row date label");

/** 4. The sentence must be about the row date and the capture date, and must not stand in one for the other. */
if (frozen) {
  if (!/The price column is frozen at \$\{freshness\.rowDate\}/.test(source)) {
    fail("the frozen sentence does not name the row date it is derived from");
  }
  if (!/no dated row is newer than it/.test(source)) fail("the frozen sentence does not say why the column is frozen");
  if (!/The capture is dated/.test(source) || !/freshness\.captureDate/.test(source)) fail("the frozen sentence does not name the separate capture date");
  if (!/never the price on the capture date/.test(source)) fail("the frozen sentence does not refuse the capture date as the price's date");
} else {
  fail(`the price column is no longer frozen (row dates ${rowDates.join(", ") || "none"} against ${captureDate}) — R124 is resolved, refile #775 before shipping`);
}

/** 5. The table must keep showing each row's own check date. */
if (!/checkedOn \?\? "no check date"/.test(table)) fail("the priced-hosts table stopped showing per-row check dates");
if (!/rowDate/.test(table)) fail("the priced-hosts table caption does not name the row date");
if (!/every check date inside it is a row's own/.test(pricedHosts)) fail("the coverage sentence stopped separating the capture date from the row date");

if (problems.length > 0) {
  for (const problem of problems) console.error(`observatory-freshness: ${problem}`);
  process.exit(1);
}
console.log(
  `observatory-freshness: price column frozen at ${rowDate} (${daysStale} days before the ${captureDate} capture); ` +
    `staleness ${staleRows}/${rows.length} hosts and ${stalePricedRows}/${priced.length} priced older than ${threshold} days; ` +
    `${undatedRows} undated (${undatedPricedRows} priced) — sentence, counter and per-figure date are rendered from the artefact`,
);
