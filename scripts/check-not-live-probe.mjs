#!/usr/bin/env node
/**
 * The guard for #794: the price page lists every priced host and filters none out.
 *
 * Read-only, offline, committed bytes only. It refuses the change when:
 *
 *   1. the listings capture has a priced row missing from the generated population;
 *   2. live + not live + unchecked does not equal priced;
 *   3. a row with no check date is counted as live;
 *   4. the R136 table no longer sums to 98 probes or 68 402 answers;
 *   5. the page renders the population through anything other than `pricedHosts()` and
 *      `PricedHostsTable`, or stops saying `never-visited` (the #795 successor of `unchecked`).
 *
 *   node scripts/check-not-live-probe.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  listings: join(ROOT, "apps/console/src/lib/listings.generated.json"),
  fixture: join(ROOT, "scripts/fixtures/r136-not-live-probe.json"),
  generated: join(ROOT, "apps/console/src/lib/not-live-probe.generated.json"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  table: join(ROOT, "apps/console/src/components/PricedHostsTable.tsx"),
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
    console.error(`priced-hosts: ${label} is not JSON — ${error.message}`);
    process.exit(2);
  }
};

const listings = json(FILES.listings, "the listings capture");
const fixture = json(FILES.fixture, "the R136 fixture");
const generated = json(FILES.generated, "the committed priced-host record");
const page = read(FILES.page, "the price-index page");
const table = read(FILES.table, "the priced-host table");

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);
const priceOf = (row) => (isNumber(row.cheapestUsd) ? row.cheapestUsd : isNumber(row.minPriceUsd) ? row.minPriceUsd : null);

/** 1–3. Re-derive the population from the capture, then compare with the committed record. */
const rows = Array.isArray(listings.listings) ? listings.listings : [];
const priced = rows.filter((row) => priceOf(row) !== null);
const checked = priced.filter((row) => isDate(row.checkedAt));
const live = checked.filter((row) => row.live === true);
const notLive = checked.filter((row) => row.live === false);
const unchecked = priced.filter((row) => !isDate(row.checkedAt) || (row.live !== true && row.live !== false));
const expected = {
  priced: priced.length,
  live: live.length,
  notLive: notLive.length,
  unchecked: unchecked.length,
  checkedOn: [...new Set(checked.map((row) => row.checkedAt.slice(0, 10)))].sort()[0] ?? null,
};

if (generated?.population?.priced !== expected.priced) {
  fail(`the record counts ${generated?.population?.priced} priced hosts, the capture holds ${expected.priced}`);
}
for (const key of ["live", "notLive", "unchecked"]) {
  if (generated?.population?.[key] !== expected[key]) {
    fail(`the record counts ${generated?.population?.[key]} ${key}, the capture holds ${expected[key]}`);
  }
}
if (generated?.population?.checkedOn !== expected.checkedOn) {
  fail(`the record states check date ${generated?.population?.checkedOn}, the capture holds ${expected.checkedOn}`);
}
if (generated?.population?.live + generated?.population?.notLive + generated?.population?.unchecked !== generated?.population?.priced) {
  fail("the population does not close: live + not live + unchecked ≠ priced");
}
if (generated?.population?.priced !== rows.filter((row) => priceOf(row) !== null).length) {
  fail("a priced row was filtered out of the population");
}
for (const row of unchecked) {
  if (isDate(row.checkedAt) && row.live === true) fail(`${row.host}: has a check date and a live flag but was counted unchecked`);
}

/** 4. R136's table must keep its arithmetic. */
const sum = Object.values(fixture?.results ?? {}).reduce((total, value) => total + (isNumber(value) ? value : 0), 0);
if (fixture?.probes !== 98) fail(`the R136 fixture has ${fixture?.probes} probes, the report says 98`);
if (sum !== 98) fail(`the R136 results sum to ${sum}, not 98`);
if (fixture?.results?.pricedChallenge !== 68) fail(`the R136 402 count is ${fixture?.results?.pricedChallenge}, the report says 68`);
if (generated?.probe?.answeringPriced !== 68) fail(`the record carries ${generated?.probe?.answeringPriced} 402 answers, the report says 68`);
if (generated?.probe?.sampledOn !== fixture?.sampledOn) fail("the record's sample date does not match the fixture");

/** 5. The page must render the whole population through the typed module, not a filtered copy. */
if (!/from "@\/lib\/priced-hosts"/.test(page)) fail("the page does not import the priced-host module");
if (!/pricedHosts\(\)/.test(page)) fail("the page does not render `pricedHosts()`");
if (!/PricedHostsTable/.test(page)) fail("the page does not render PricedHostsTable");
if (!/never-visited/.test(table)) fail("the table does not render the `never-visited` state");
if (!/data-visit-state/.test(table)) fail("the table does not carry the three visit states (#795)");
if (!/data-priced-host=\{row\.host\}/.test(table)) fail("the table rows carry no data-priced-host marker for the count test");

if (problems.length > 0) {
  for (const problem of problems) console.error(`priced-hosts: ${problem}`);
  process.exit(1);
}
console.log(
  `priced-hosts: ${expected.priced} priced hosts all accounted for — ${expected.live} live, ${expected.notLive} not live, ${expected.unchecked} unchecked; R136 68/98 answered a 402`,
);
