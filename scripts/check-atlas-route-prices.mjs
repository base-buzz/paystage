#!/usr/bin/env node
/**
 * Guard for the atlas route prices (#1326 / R428).
 *
 * The snapshot and page are the product; this check re-derives every claim from the committed capture and fails when:
 *
 *   1. the snapshot differs from a fresh derivation of `scripts/fixtures/atlas-route-prices.json`;
 *   2. the R428 counts move — 100 docs, 78 with x-payment-info, 96 with any x402 mark, 7,964 marked paths, 40 probes
 *      (34 answered 402, 4 404, 1 400, 1 200), 23 both prices agreeing, 11 of 34 402 paths with no declared price and
 *      still a challenge price;
 *   3. the two Solana raw amounts (5000, 20000) do not convert to $0.005 / $0.02 by their asset's decimals;
 *   4. an 18-decimal raw amount is divided by 1e6 instead of 10^18, or an unknown asset is guessed instead of left
 *      unconverted;
 *   5. a route row lacks `docPrice`, `challengePrice` or `priceAgrees`, or a real disagreement is not derived and
 *      sorted first/flagged by the view;
 *   6. the page or component drops either price column, the authority note, the disagreement display, or the
 *      /routes/prices rewrite/inventory entry.
 *
 *   node scripts/check-atlas-route-prices.mjs
 * Exit 0 clean · 1 a problem · 2 unreadable snapshot/capture/site.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DOC_PRICE_AUTHORITY_NOTE,
  convertAtomicAmount,
  deriveRoutePriceRow,
  disagreementRows,
  sortRoutePriceRows,
} from "./lib/atlas-route-prices.mjs";
import { buildAtlasRoutePrices } from "./gen-atlas-route-prices.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "scripts/fixtures/atlas-route-prices.json");
const SNAPSHOT = join(ROOT, "apps/console/src/lib/atlas-route-prices.generated.json");
const LIB = join(ROOT, "apps/console/src/lib/atlas-route-prices.ts");
const PAGE = join(ROOT, "apps/console/src/app/board-site/routes/prices/page.tsx");
const COMPONENT = join(ROOT, "apps/console/src/components/board-site/RoutePriceTable.tsx");
const INVENTORY = join(ROOT, "apps/console/src/lib/board-site.json");
const CONFIG = join(ROOT, "apps/console/next.config.ts");
const CAPTURE = join(ROOT, "scripts/capture-atlas-route-prices.mjs");
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

for (const [label, path] of [
  ["capture", FIXTURE],
  ["snapshot", SNAPSHOT],
  ["page", PAGE],
  ["component", COMPONENT],
]) {
  if (!existsSync(path)) {
    console.error(`atlas-route-prices: missing ${label} at ${path.replace(`${ROOT}/`, "")}`);
    process.exit(2);
  }
}

let fixture;
let snapshot;
try {
  fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));
  snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
} catch (error) {
  console.error(`atlas-route-prices: unreadable capture/snapshot — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const problems = [];
const fail = (message) => problems.push(message);

let derived;
try {
  derived = buildAtlasRoutePrices(fixture);
} catch (error) {
  console.error(`atlas-route-prices: cannot derive from the capture — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
if (JSON.stringify(derived) !== JSON.stringify(snapshot)) {
  fail("the committed snapshot does not equal a fresh derivation of scripts/fixtures/atlas-route-prices.json — re-run scripts/gen-atlas-route-prices.mjs");
}

if (snapshot.schema !== "paystage-atlas-route-prices/v1") fail(`schema is ${snapshot.schema}`);
if (snapshot.authority !== DOC_PRICE_AUTHORITY_NOTE) fail("snapshot.authority is not the authority note");
if (!/402 challenge is the authority/i.test(snapshot.authority) || !/document price is for discovery and sorting/i.test(snapshot.authority)) {
  fail("the authority note does not put the 402 challenge in authority and the document price in discovery/sorting");
}

const source = snapshot.source ?? {};
for (const [field, expected] of [
  ["documentsRead", 100],
  ["documentsWithXPaymentInfo", 78],
  ["documentsWithAnyX402Mark", 96],
  ["markedPaths", 7964],
  ["probedPaths", 40],
]) {
  if (source[field] !== expected) fail(`source.${field} is ${source[field]}, expected ${expected}`);
}

const pop = snapshot.population ?? {};
for (const [field, expected] of [
  ["routeRows", 40],
  ["withBothPrices", 23],
  ["agrees", 23],
  ["disagrees", 0],
  ["challengeWithoutDocPrice", 11],
  ["solanaConverted", 2],
]) {
  if (pop[field] !== expected) fail(`population.${field} is ${pop[field]}, expected ${expected}`);
}
for (const [status, expected] of [["402", 34], ["404", 4], ["400", 1], ["200", 1]]) {
  if (pop.probeStatus?.[status] !== expected) fail(`population.probeStatus.${status} is ${pop.probeStatus?.[status]}, expected ${expected}`);
}

const rows = snapshot.rows ?? [];
if (!Array.isArray(rows) || rows.length !== 40) fail(`rows is ${rows?.length}, expected 40`);
for (const row of rows) {
  if (!Object.prototype.hasOwnProperty.call(row, "docPrice")) fail(`${row.host}${row.path} has no docPrice field`);
  if (!Object.prototype.hasOwnProperty.call(row, "challengePrice")) fail(`${row.host}${row.path} has no challengePrice field`);
  if (!Object.prototype.hasOwnProperty.call(row, "priceAgrees")) fail(`${row.host}${row.path} has no priceAgrees field`);
  if (row.priceAgrees === false) fail(`${row.host}${row.path} is a committed disagreement — the page must show it, and this capture reported 0`);
  if (row.docPrice !== null && row.challengePrice !== null && row.priceAgrees !== true) {
    fail(`${row.host}${row.path} has both prices but priceAgrees is ${row.priceAgrees}`);
  }
  if (row.challengeStatus === 402 && row.challengePrice === null) fail(`${row.host}${row.path} answered 402 with no challenge price`);
}

const answered402 = rows.filter((row) => row.challengeStatus === 402);
const noDocPrice = answered402.filter((row) => row.docPrice === null);
if (noDocPrice.length !== 11) fail(`402 rows without a document price is ${noDocPrice.length}, expected 11 of 34`);
if (!noDocPrice.every((row) => row.challengePrice !== null && row.challengePriceText !== null)) {
  fail("a 402 row with no document price lost its challenge price");
}

const solana = rows.filter((row) => typeof row.challengeNetwork === "string" && row.challengeNetwork.startsWith("solana:"));
if (solana.length !== 2) fail(`Solana rows is ${solana.length}, expected 2`);
for (const [path, raw, usd, text] of [
  ["/v1/solana/token-risk", "5000", 0.005, "$0.005"],
  ["/v1/solana/wallet-snapshot", "20000", 0.02, "$0.02"],
]) {
  const row = solana.find((entry) => entry.path === path);
  if (!row) fail(`missing Solana row ${path}`);
  else if (row.challengePriceRaw !== raw || row.challengePrice !== usd || row.challengePriceText !== text || row.challengeDecimals !== 6) {
    fail(`${path} does not convert raw ${raw} to ${text} by its asset's 6 decimals (got raw ${row.challengePriceRaw}, ${row.challengePriceText}, ${row.challengeDecimals})`);
  }
}

// Raw-unit conversion guard: an 18-decimal amount is not a six-decimal amount; an unknown asset is not guessed.
const eighteen = convertAtomicAmount("5000", { asset: "0x4200000000000000000000000000000000000006", network: "eip155:8453" });
if (eighteen.exact !== "0.000000000000005") fail(`an 18-decimal raw 5000 converted to ${eighteen.exact}, expected 0.000000000000005 (not 0.005 / ÷1e6)`);
const unknown = convertAtomicAmount("5000", { asset: "0xdeadbeef", network: "eip155:8453" });
if (unknown.usd !== null || unknown.exact !== null) fail("an unknown asset amount was converted instead of left unconverted");

// Disagreement guard: a synthetic row with doc $0.01 and 402 $0.02 must derive priceAgrees false and sort first.
const synthetic = deriveRoutePriceRow({
  host: "guard.example",
  method: "POST",
  path: "/disagree",
  url: "https://guard.example/disagree",
  xPaymentInfo: { price: { mode: "fixed", currency: "USD", amount: "0.01" } },
  status: 402,
  accepts: [{ scheme: "exact", network: "eip155:8453", asset: BASE_USDC, amount: "20000" }],
  capturedOn: "2026-12-15",
});
if (synthetic.priceAgrees !== false || synthetic.agreement !== "disagrees") {
  fail("a document $0.01 vs 402 $0.02 row was not derived as a disagreement");
}
if (disagreementRows([synthetic]).length !== 1) fail("disagreementRows dropped a disagreement");
const agreed = deriveRoutePriceRow({
  host: "a.example",
  method: "GET",
  path: "/agree",
  url: "https://a.example/agree",
  xPaymentInfo: { price: { mode: "fixed", currency: "USD", amount: "0.02" } },
  status: 402,
  accepts: [{ scheme: "exact", network: "eip155:8453", asset: BASE_USDC, amount: "20000" }],
  capturedOn: "2026-12-15",
});
if (sortRoutePriceRows([agreed, synthetic])[0].priceAgrees !== false) fail("sortRoutePriceRows did not put the disagreement first");

const page = readFileSync(PAGE, "utf8");
const component = readFileSync(COMPONENT, "utf8");
const lib = existsSync(LIB) ? readFileSync(LIB, "utf8") : "";
if (!/canonical:\s*boardUrl\(/.test(page)) fail("the page does not set its canonical boardUrl()");
if (!/page\.title/.test(page) || !/page\.description/.test(page)) fail("the page does not read its inventory title/description");
if (!/RoutePriceTable/.test(page)) fail("the page does not render RoutePriceTable");
if (!/snapshot\.authority/.test(page) || !/authority/i.test(page)) fail("the page does not print the authority note from the snapshot");
if (!/raw-unit|asset&apos;s decimals|asset's decimals/i.test(page)) fail("the page does not state that raw units convert by the asset's decimals");
if (!/Document price/.test(component) || !/Challenge price/.test(component)) fail("the route table does not show both Document price and Challenge price columns");
if (!/data-route-price-row/.test(component)) fail("the component does not mark route price rows");
if (!/data-price-agrees/.test(component) || !/data-price-agreement/.test(component)) fail("the component does not expose data-price-agrees/data-price-agreement on rows");
if (!/disagreementRows/.test(component) || !/data-disagreement-section/.test(component)) fail("the component has no disagreement section");
if (
  !/bs-price-disagrees/.test(lib) ||
  !/DISAGREES/.test(lib) ||
  !/bs-price-disagrees/.test(readFileSync(join(ROOT, "apps/console/src/app/board-site/board-site.css"), "utf8"))
) {
  fail("the disagreement label/badge style is missing");
}
if (!/documentPriceLabel/.test(component) || !/challengePriceLabel/.test(component) || !/agreementLabel/.test(component)) {
  fail("the route rows do not render the document price, challenge price and agreement labels");
}
if (!/sortRoutePriceRows/.test(component)) fail("the component does not sort disagreements first");
if (!/priceAgrees/.test(lib) || !/docPrice/.test(lib) || !/challengePrice/.test(lib)) fail("the typed module does not expose docPrice/challengePrice/priceAgrees");
if (!existsSync(CAPTURE)) fail("scripts/capture-atlas-route-prices.mjs is missing");

let inventory;
try {
  inventory = JSON.parse(readFileSync(INVENTORY, "utf8"));
} catch {
  fail("board-site.json is unreadable");
}
if (!inventory?.pages?.some((entry) => entry.path === "/routes/prices" && entry.file === "routes/prices/page.tsx")) {
  fail("board-site.json does not declare /routes/prices");
}
const config = existsSync(CONFIG) ? readFileSync(CONFIG, "utf8") : "";
if (!/boardRewrite\("\/routes\/prices"/.test(config)) fail("next.config.ts has no 402board.com rewrite for /routes/prices");

if (problems.length > 0) {
  console.error("atlas-route-prices: FAIL");
  for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `atlas-route-prices: ok — ${source.documentsRead} docs (${source.documentsWithXPaymentInfo} with x-payment-info, ${source.markedPaths.toLocaleString("en-US")} marked paths), ` +
    `${rows.length} probed rows: ${pop.withBothPrices} with both prices (${pop.agrees} agree, ${pop.disagrees} disagree), ` +
    `${pop.challengeWithoutDocPrice} of ${pop.probeStatus["402"]} 402 answers without a document price still carry a challenge price; ` +
    `${pop.solanaConverted} Solana raw amounts converted by asset decimals; the row, disagreement and site guards all pass`,
);
