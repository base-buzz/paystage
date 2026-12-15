#!/usr/bin/env node
/**
 * 402board route leaderboard guard (#1294).
 *
 * The snapshot is generated from the 57 MB atlas and committed, so the guard re-checks the invariants that make the
 * page honest without needing the atlas in CI:
 *
 *   1. the sanity rule is really applied — clean rows pass, flagged rows are above the ratio, malformed rows have no
 *      numeric price, and the known $6.6T parse artifact is flagged rather than presented as a clean price;
 *   2. the committed snapshot's counts agree with its own rows and with the atlas distribution it names;
 *   3. the page says "advertised price" and does not label the quote as revenue; the sortable price column has both
 *      directions; and the host row links to `/routes?origin=…` from the board, the sellers page, the seller card and the
 *      price-index host table;
 *   4. `/routes` is a declared 402board page with a rewrite and its own route file;
 *   5. #1301: every stored row carries a `sizeHint` (object or null), a hint has text + number + unit,
 *      hints are sparse (some rows have one, some do not), the field is labelled advertised and the view
 *      says size hints are prose, not measurements.
 *
 *   node scripts/check-route-leaderboard.mjs
 * Exit 0 clean · 1 a problem · 2 unreadable snapshot/site.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = join(ROOT, "apps/console/src/lib/route-leaderboard.generated.json");
const PAGE = join(ROOT, "apps/console/src/app/board-site/routes/page.tsx");
const COMPONENT = join(ROOT, "apps/console/src/components/board-site/RouteLeaderboard.tsx");
const LIB = join(ROOT, "apps/console/src/lib/route-leaderboard.ts");
const INVENTORY = join(ROOT, "apps/console/src/lib/board-site.json");
const CONFIG = join(ROOT, "apps/console/next.config.ts");
const HOST_LINKS = [
  join(ROOT, "apps/console/src/components/board-site/MarketSections.tsx"),
  join(ROOT, "apps/console/src/app/board-site/sellers/page.tsx"),
  join(ROOT, "apps/console/src/app/board-site/seller/[address]/page.tsx"),
  join(ROOT, "apps/console/src/components/PricedHostsTable.tsx"),
];

if (!existsSync(SNAPSHOT)) {
  console.error("route-leaderboard: no committed snapshot — run scripts/gen-route-leaderboard.mjs");
  process.exit(2);
}
let snapshot;
try {
  snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
} catch (error) {
  console.error(`route-leaderboard: cannot parse snapshot — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const problems = [];
const fail = (message) => problems.push(message);

if (snapshot.schema !== "paystage-route-leaderboard/v1") fail(`schema is ${snapshot.schema}`);
if (snapshot.sanity?.ratio !== 100) fail(`sanity ratio is ${snapshot.sanity?.ratio}, expected 100`);
const pop = snapshot.population ?? {};
if (pop.routeEntries !== 399638) fail(`routeEntries is ${pop.routeEntries}, expected 399638`);
if (pop.pricedEntries !== 149860) fail(`pricedEntries is ${pop.pricedEntries}, expected 149860`);
if (pop.medianUsd !== 0.013) fail(`medianUsd is ${pop.medianUsd}, expected 0.013`);
if (pop.p90Usd !== 0.132) fail(`p90Usd is ${pop.p90Usd}, expected 0.132`);
if (pop.cleanRoutes !== pop.validRoutes - pop.flaggedRoutes) fail("clean + flagged does not equal valid routes");
if (pop.advertisedRoutes !== pop.validRoutes + pop.malformedRoutes) fail("advertised routes does not equal valid + malformed");

const clean = snapshot.rows?.clean ?? [];
const flagged = snapshot.rows?.flagged ?? [];
const malformed = snapshot.rows?.malformed ?? [];
if (clean.length === 0 || flagged.length === 0 || malformed.length === 0) fail("snapshot is missing a row table");
for (const row of clean) {
  if (row.flag !== "clean") fail(`clean table holds flagged row ${row.host}${row.path}`);
  if (!(row.priceUsd > 0) || !(row.hostMedianUsd > 0)) fail(`clean row ${row.host}${row.path} lacks a numeric price or median`);
  else if (row.priceUsd > snapshot.sanity.ratio * row.hostMedianUsd) fail(`clean row ${row.host}${row.path} is above the sanity ratio`);
  if (!row.description || !row.capturedOn || !row.surfaces?.length) fail(`clean row ${row.host}${row.path} lacks description/source/date`);
}
for (const row of flagged) {
  if (row.flag !== "above-host-median") fail(`flagged table holds non-outlier row ${row.host}${row.path}`);
  if (!(row.priceUsd > snapshot.sanity.ratio * row.hostMedianUsd)) fail(`flagged row ${row.host}${row.path} is not above the sanity ratio`);
}
for (const row of malformed) {
  if (row.flag !== "malformed") fail(`malformed table holds non-malformed row ${row.host}${row.path}`);
  if (row.priceUsd !== null) fail(`malformed row ${row.host}${row.path} carries a numeric price`);
  if (/^[0-9]+(\.[0-9]+)?$/.test(row.advertised ?? "") && Number(row.advertised) > 0) fail(`malformed row ${row.host}${row.path} is a valid decimal`);
}
if (malformed.length !== pop.malformedRoutes) fail(`malformed rows ${malformed.length} do not match count ${pop.malformedRoutes}`);
if (flagged.length !== pop.flaggedRoutes) fail(`flagged rows ${flagged.length} do not match count ${pop.flaggedRoutes}`);
if (clean.length > pop.cleanRoutes) fail("clean table holds more rows than the clean population");

// #1301: an advertised size hint is prose (text + number + unit) or null, never a measured payload size.
const storedRows = [...clean, ...flagged, ...malformed];
let hintedRows = 0;
for (const row of storedRows) {
  if (!Object.prototype.hasOwnProperty.call(row, "sizeHint")) {
    fail(`row ${row.host}${row.path} has no sizeHint field`);
    continue;
  }
  if (row.sizeHint === null) continue;
  hintedRows += 1;
  const hint = row.sizeHint;
  if (typeof hint?.text !== "string" || hint.text.trim() === "") fail(`row ${row.host}${row.path} sizeHint has no text`);
  if (typeof hint?.number !== "number" || !Number.isFinite(hint.number)) fail(`row ${row.host}${row.path} sizeHint has no numeric value`);
  if (typeof hint?.unit !== "string" || hint.unit.trim() === "") fail(`row ${row.host}${row.path} sizeHint has no unit`);
  else if (typeof hint?.text === "string" && !hint.text.toLowerCase().includes(hint.unit.toLowerCase())) {
    fail(`row ${row.host}${row.path} sizeHint text "${hint.text}" does not carry its unit ${hint.unit}`);
  }
}
if (hintedRows === 0) fail("no stored route carries a sizeHint — the parser or snapshot lost the hints");
if (hintedRows === storedRows.length) fail("every stored route carries a sizeHint — hints are prose and sparse, not universal");
const sizeHintRows = snapshot.rows?.sizeHints ?? [];
if (!Array.isArray(sizeHintRows) || sizeHintRows.length === 0) fail("snapshot.rows.sizeHints is empty — the hinted route list is missing");
let hintedRoutes = 0;
for (const row of sizeHintRows) {
  hintedRoutes += 1;
  const hint = row.sizeHint;
  if (typeof hint?.text !== "string" || hint.text.trim() === "") fail(`sizeHints row ${row.host}${row.path} has no hint text`);
  if (typeof hint?.number !== "number" || !Number.isFinite(hint.number)) fail(`sizeHints row ${row.host}${row.path} has no hint number`);
  if (typeof hint?.unit !== "string" || !hint.text?.toLowerCase().includes(hint.unit?.toLowerCase() ?? "")) {
    fail(`sizeHints row ${row.host}${row.path} hint does not carry its unit`);
  }
}
if (hintedRoutes !== 98) fail(`sizeHints rows is ${hintedRoutes}, expected 98`);
const seeded = sizeHintRows.find((row) => row.host === "api.shopsocial-api.workers.dev" && row.path.endsWith("social_youtube_shorts"));
if (seeded?.sizeHint?.text !== "first ~48 items" || seeded?.sizeHint?.unit !== "items") {
  fail("the youtube Shorts row does not carry 'first ~48 items' as 'items'");
}
if (pop.sizeHintEntries !== 233) fail(`sizeHintEntries is ${pop.sizeHintEntries}, expected 233`);
if (pop.routesWithSizeHint !== 136) fail(`routesWithSizeHint is ${pop.routesWithSizeHint}, expected 136`);
if (pop.hostsWithSizeHint !== 30) fail(`hostsWithSizeHint is ${pop.hostsWithSizeHint}, expected 30`);

const artifact = flagged.find((row) => row.host === "x402helper.xyz" && row.path === "/f553f2/api/paid/stores");
if (!artifact || artifact.advertised !== "6600000000000.001" || artifact.flag !== "above-host-median") {
  fail("the $6.6T x402helper parse artifact is not flagged in the snapshot");
}
if (clean.some((row) => row.advertised === "6600000000000.001")) fail("the $6.6T parse artifact appears in the clean ranking");
if (clean[0]?.host !== "agent.api.0x.org" || clean[0]?.advertised !== "10000") {
  fail(`top clean route is ${clean[0]?.host} ${clean[0]?.advertised}, expected agent.api.0x.org 10000`);
}

const page = existsSync(PAGE) ? readFileSync(PAGE, "utf8") : "";
const component = existsSync(COMPONENT) ? readFileSync(COMPONENT, "utf8") : "";
const lib = existsSync(LIB) ? readFileSync(LIB, "utf8") : "";
if (!page) fail("routes/page.tsx is missing");
if (!/canonical:\s*boardUrl\(/.test(page)) fail("routes page does not set its canonical boardUrl()");
if (!component) fail("RouteLeaderboard.tsx is missing");
if (!/advertised price/i.test(component)) fail("the route leaderboard does not say advertised price");
if (/\brevenue\b/i.test(component)) fail("the route leaderboard component uses the word revenue");
if (!/RouteLeaderboard/.test(page)) fail("routes page does not render RouteLeaderboard");
if (!/aria-sort=/.test(component) || !/sort === "desc" \? "asc" : "desc"/.test(component)) fail("the price column is not sortable both ways");
if (!/routesHref/.test(component)) fail("the route leaderboard does not build its sort links through routesHref");
if (!/malformed/.test(component) || !/flagReason/.test(component)) fail("malformed values are not flagged in the view");
if (!/Advertised size hint/.test(component)) fail("the route row does not label the size-hint field advertised");
if (!/Size hints are prose, not measurements\./.test(component)) fail("the route view does not say size hints are prose, not measurements");
if (!/SIZE_HINT_MEANING/.test(component)) fail("the route view does not render the size-hint meaning sentence");
if (!/sizeHintLabel/.test(component)) fail("the route rows do not render sizeHintLabel");
if (!lib || !/export function sortRoutes/.test(lib)) fail("route-leaderboard.ts does not export sortRoutes");
if (!lib || !/export function sizeHintLabel/.test(lib)) fail("route-leaderboard.ts does not export sizeHintLabel");
if (!lib || !/not stated/.test(lib)) fail("route-leaderboard.ts does not render a route without a hint as not stated");
if (!lib || !/not a measured payload size/.test(lib)) fail("route-leaderboard.ts does not say a size hint is not a measured payload size");

let inventory;
try {
  inventory = JSON.parse(readFileSync(INVENTORY, "utf8"));
} catch {
  fail("board-site.json is unreadable");
}
if (!inventory?.pages?.some((entry) => entry.path === "/routes" && entry.file === "routes/page.tsx")) {
  fail("board-site.json does not declare /routes");
}
const config = existsSync(CONFIG) ? readFileSync(CONFIG, "utf8") : "";
if (!/boardRewrite\("\/routes"/.test(config)) fail("next.config.ts has no 402board.com rewrite for /routes");

for (const file of HOST_LINKS) {
  if (!existsSync(file)) {
    fail(`host link surface is missing: ${file.replace(`${ROOT}/`, "")}`);
    continue;
  }
  const source = readFileSync(file, "utf8");
  if (!/\/routes\?origin=/.test(source)) fail(`${file.replace(`${ROOT}/`, "")} has no /routes?origin= link`);
}

if (problems.length > 0) {
  console.error("route-leaderboard: FAIL");
  for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `route-leaderboard: ok — ${clean.length} clean rows, ${flagged.length} flagged outliers, ${malformed.length} malformed rows; ` +
    `the $6.6T artifact is flagged; ${hintedRoutes} hinted routes (${hintedRows} hint rows across the result tables) and ${pop.sizeHintEntries} atlas entries state a count; ` +
    `the page, sort links and host-row links agree`,
);
