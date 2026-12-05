#!/usr/bin/env node
/**
 * The guard for #776 / R125: a price is dated by its capture, `checkedAt` is only a record date, and
 * a published sentence may not use `uptime72h` or the observatory's `live` flag without the
 * 2026-11-20 date or a probe of our own.
 *
 * R125 compared four observatory captures. `cheapestUsd` moved on 22 of 5,005 hosts while
 * `checkedAt`, `uptime72h`, `live` and `lastCheck` moved on none, so #775's rule — date every field
 * by the row's `checkedAt` — dates a moving price by a frozen field. The corrected rule is:
 *
 *   - `priceDate` = the capture's own date (moves with the price);
 *   - `checkedAt` = the observatory's last per-host check (a record date, not a price date);
 *   - `uptime72h` / `live` are frozen records, published only beside 2026-11-20 or our own probe.
 *
 * Read-only, offline, committed bytes only. It refuses the change when:
 *
 *   1. the listings capture has no readable capture date or no dated rows;
 *   2. R125's movement artefact is missing, malformed, or contradicts the finding (price did not
 *      move, or the record date did);
 *   3. the freshness module stops putting the price on the capture date, or resurrects the row-date
 *      price label / frozen-price sentence;
 *   4. the page stops stamping every price with its capture date, or starts dating one by checkedAt;
 *   5. the table stops showing the price capture date and the record check date as two columns.
 *
 *   node scripts/check-observatory-freshness.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  listings: join(ROOT, "apps/console/src/lib/listings.generated.json"),
  movement: join(ROOT, "apps/console/src/lib/observatory-movement.generated.json"),
  freshness: join(ROOT, "apps/console/src/lib/observatory-freshness.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  table: join(ROOT, "apps/console/src/components/PricedHostsTable.tsx"),
  pricedHosts: join(ROOT, "apps/console/src/lib/priced-hosts.ts"),
  providerPathsPage: join(ROOT, "apps/console/src/lib/provider-paths.ts"),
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
const movement = json(FILES.movement, "R125's movement artefact");
const source = read(FILES.freshness, "the freshness module");
const page = read(FILES.page, "the price-index page");
const table = read(FILES.table, "the priced-host table");
const pricedHosts = read(FILES.pricedHosts, "the priced-host module");
const providerPathsLib = read(FILES.providerPathsPage, "the provider-path module");

const DAY_MS = 86_400_000;
const dateOnly = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const hasPrice = (row) => isNumber(row?.cheapestUsd) || isNumber(row?.minPriceUsd);
const daysBetween = (older, newer) => {
  const from = Date.parse(`${older}T00:00:00Z`);
  const to = Date.parse(`${newer}T00:00:00Z`);
  return Number.isFinite(from) && Number.isFinite(to) ? Math.floor((to - from) / DAY_MS) : null;
};

/** 1. The capture's own dates, derived from the committed bytes. */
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
const staleRows = dated.filter((row) => (daysBetween(dateOnly(row.checkedAt), captureDate) ?? 0) > threshold).length;
const stalePricedRows = datedPriced.filter((row) => (daysBetween(dateOnly(row.checkedAt), captureDate) ?? 0) > threshold).length;
const undatedRows = rows.length - dated.length;
const undatedPricedRows = priced.length - datedPriced.length;

/** 2. R125's movement artefact must still say the price moved and the record date did not. */
if (movement?.schema !== "paystage-observatory-field-movement/v1") fail("R125's movement artefact has the wrong schema");
if (!Array.isArray(movement?.captures) || movement.captures.length !== 4) fail("R125's movement artefact does not name four captures");
if (!Number.isInteger(movement?.hostsInAllFour) || movement.hostsInAllFour <= 0) fail("R125's movement artefact has no host population");
const movedPrice = movement?.fields?.cheapestUsd;
const movedRecord = movement?.fields?.checkedAt;
if (!movedPrice || movedPrice.moved <= 0) fail("R125's movement artefact says cheapestUsd never moved — the price's date could then be the row date, and #776 is unnecessary");
if (!movedRecord || movedRecord.moved !== 0) fail("R125's movement artefact says checkedAt moved — then it could date a price, and #776's premise is wrong");
for (const field of ["uptime72h", "live", "lastCheck"]) {
  if (movement?.fields?.[field]?.moved !== 0) fail(`R125's movement artefact says ${field} moved — a published sentence would then need a newer date or a probe`);
}

/** 3. The module must put the price on the capture date and keep checkedAt as a record. */
if (!/priceDate: string \| null/.test(source)) fail("the freshness module has no `priceDate` field");
if (!/priceDate: captureDate,/.test(source)) fail("the freshness module does not set `priceDate` from the capture date");
if (!/recordDateFrozen/.test(source)) fail("the freshness module does not name the checkedAt freeze as a record-date fact");
if (!/export function priceDateLabel/.test(source)) fail("the freshness module has no `priceDateLabel`");
if (!/export function priceDateSentence/.test(source)) fail("the freshness module has no `priceDateSentence`");
if (!/export function seriesPriceDateSentence/.test(source)) fail("the freshness module has no `seriesPriceDateSentence`");
if (!/export function stalenessCounterSentence/.test(source)) fail("the freshness module has no `stalenessCounterSentence`");
if (/priceColumnFrozenSentence/.test(source)) fail("the frozen-price-column sentence is back — R125 shows the price moves, so it cannot be called frozen");
if (/figureDateLabel/.test(source)) fail("the row-`checkedAt` price label is back — a price may not be dated by checkedAt");
if (!/never the price's date/.test(source)) fail("the price-date sentence does not refuse checkedAt as the price's date");
if (!/checkedAt moved on/.test(source)) fail("the price-date sentence does not cite R125's checkedAt movement");

/** 4. The page must render the price's capture date, and must not date a price by checkedAt. */
if (!/from "@\/lib\/observatory-freshness"/.test(page)) fail("the price page does not import the freshness module");
if (!/priceDateSentence\(\)/.test(page)) fail("the price page does not render `priceDateSentence()`");
if (!/priceDateLabel\(capture\.at\)/.test(page)) fail("the series does not stamp each price cell with its own capture date");
if (!/priceDateLabel\(row\.priceDate\)/.test(table)) fail("the priced-host table does not stamp a row's price with the row's price date");
if (!/stalenessCounterSentence\(\)/.test(page)) fail("the price page does not render `stalenessCounterSentence()`");
if (!/data-price-date/.test(page)) fail("the price-date sentence has no marker a test can find");
if (/data-frozen-price-column/.test(page)) fail("the page still marks a frozen price column");
if (/figureDateLabel|priceColumnFrozenSentence|rowDateLabel/.test(page)) fail("the page still uses the row-`checkedAt` price label");
if (/row checkedAt/.test(page + table)) fail("a price figure is still labelled `row checkedAt`");
if (/uptime72h/.test(page + table)) fail("a published sentence names uptime72h");

/**
 * #778/R127: liveness can now come from our own path probe instead of the frozen 2026-11-20 check. When the
 * page publishes it, the sentence must be read from the typed record (so its date cannot drift), and it must
 * name the listed path as the evidence — "the root answered" is not a liveness probe.
 */
if (/data-provider-paths/.test(page)) {
  if (!/providerPathsSentence\(\)/.test(page)) fail("the path-liveness sentence is not read from the typed module");
  if (!/provider-paths\.generated\.json/.test(providerPathsLib)) fail("the path-liveness module does not import its dated capture");
  if (!/sampledOn/.test(providerPathsLib)) fail("the path-liveness sentence does not carry the capture date");
  if (!/never the root returning 200/.test(providerPathsLib)) fail("the path-liveness sentence does not say the listed path, not the root, is the evidence");
}

/** 5. The table must show the price date and the record check date as two different columns. */
if (!/price captured/.test(table)) fail("the priced-host table has no `price captured` column");
if (!/checked \(record\)/.test(table)) fail("the priced-host table does not label its check column as a record date");
if (!/checkedOn \?\? "no check date"/.test(table)) fail("the priced-host table stopped showing the record check date");
if (!/Every check date inside the record is a row's own/.test(pricedHosts)) fail("the coverage sentence stopped separating the capture date from the record date");
if (!/data-visit-state/.test(table)) fail("the priced-host table does not carry the three visit states (#795)");
if (/\b(?:hosts?\s+(?:are|were|is|was)\s+live|live\s+hosts?|not\s+live)\b/i.test(table)) fail("the priced-host table still says live (#795)");

if (problems.length > 0) {
  for (const problem of problems) console.error(`observatory-freshness: ${problem}`);
  process.exit(1);
}
console.log(
  `observatory-freshness: price dated by the ${captureDate} capture; checkedAt is a record date at ${rowDate ?? "mixed dates"} ` +
    `(${daysBetween(rowDate, captureDate)} days older); R125 movement price ${movedPrice.moved}/${movedPrice.comparable}, ` +
    `checkedAt ${movedRecord.moved}/${movedRecord.comparable}; record staleness ${staleRows}/${rows.length} hosts and ` +
    `${stalePricedRows}/${priced.length} priced older than ${threshold} days; ${undatedRows} undated (${undatedPricedRows} priced)`,
);
