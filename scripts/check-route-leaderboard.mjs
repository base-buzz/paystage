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
 *   4. `/routes` is a declared 402board page with a rewrite and its own route file.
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
const CSS = join(ROOT, "apps/console/src/app/board-site/board-site.css");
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
if (!lib || !/export function sortRoutes/.test(lib)) fail("route-leaderboard.ts does not export sortRoutes");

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
const css = existsSync(CSS) ? readFileSync(CSS, "utf8") : "";
/* The shared `.bs-prose code` rule keeps tokens on one line; the page footer's 64-char atlas hash must still wrap or
   it pushes the mobile page 40px wide. */
if (!/\.bs-routes-foot code\s*\{[^}]*white-space:\s*normal/s.test(css)) {
  fail("board-site.css does not let the atlas hash in .bs-routes-foot wrap");
}
if (!/\.bs-nav\s*\{[^}]*flex-wrap:\s*wrap/s.test(css)) fail("board-site.css does not wrap the board nav");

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
    `the $6.6T artifact is flagged and the page, sort links and host-row links agree`,
);
