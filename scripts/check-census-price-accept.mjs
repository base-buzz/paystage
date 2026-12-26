#!/usr/bin/env node
/**
 * #1705 — the census price field guard.
 *
 * The done-when is four rules, and this check keeps each one true:
 *
 *   1. the committed artefact re-derives from the committed sweep, byte for byte;
 *   2. the 402 accept is the quote and `pagePrice` is labelled advertised, never a quote;
 *   3. every differing host is present and named, with the page-higher outliers and the page-zero
 *      hosts called out by their own counts;
 *   4. the 1,330 hosts that advertise accepts on more than one network carry their per-network
 *      prices, one price per network.
 *
 *   node scripts/check-census-price-accept.mjs
 *
 * Offline: committed bytes only, no network, no ops volume.
 *
 * Exit 0 every rule holds · 1 a claim is unsupported · 2 unreadable input.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ADVERTISED_LABEL, QUOTE_LABEL, VERDICTS, deriveCensusPrice } from "./lib/census-price-accept.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  sweep: join(ROOT, "docs/state/host-sweep-2026-12-19.json"),
  committed: join(ROOT, "apps/console/src/lib/census-price-accept.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/census-price-accept.ts"),
  component: join(ROOT, "apps/console/src/components/board-site/CensusPriceAcceptPanel.tsx"),
  page: join(ROOT, "apps/console/src/app/board-site/market/page.tsx"),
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

let sweep;
let committed;
try {
  sweep = JSON.parse(read(FILES.sweep, "the 2026-12-19 host sweep"));
  committed = JSON.parse(read(FILES.committed, "the committed census price record"));
} catch (error) {
  console.error(`census-price-accept: a record is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

/* 1. The artefact re-derives from the sweep. */
let derived;
try {
  derived = deriveCensusPrice(sweep);
} catch (error) {
  console.error(`census-price-accept: the sweep cannot be derived — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
if (JSON.stringify(committed) !== JSON.stringify(derived)) {
  fail("the committed artefact is out of step with the sweep (run node scripts/gen-census-price-accept.mjs)");
}

/* 2. The accept is the quote; the page figure is advertised only. */
if (committed.labels?.quote !== QUOTE_LABEL) fail(`labels.quote is "${committed.labels?.quote}", expected "${QUOTE_LABEL}"`);
if (committed.labels?.advertised !== ADVERTISED_LABEL) fail(`labels.advertised is "${committed.labels?.advertised}", expected "${ADVERTISED_LABEL}"`);
if (/quote/i.test(String(committed.labels?.advertised ?? "").replace(/not a quote/i, ""))) {
  fail("the advertised label calls the page figure a quote");
}
if (!/not a quote/.test(String(committed.labels?.advertised ?? ""))) fail("the advertised label does not say it is not a quote");
if (!/402 accept/.test(String(committed.labels?.quote ?? ""))) fail("the quote label does not name the 402 accept");
if (!/asset|network/i.test(String(committed.unit ?? ""))) fail("the unit note does not say the asset and network travel with the figure");
for (const row of committed.hosts ?? []) {
  if (typeof row.quoteUsd !== "number") fail(`${row.host}: a differing host carries no 402 quote`);
  if (row.quoteUsd === row.advertisedUsd && row.verdict !== VERDICTS.AGREES) {
    fail(`${row.host}: the quote equals the advertised figure but the verdict is "${row.verdict}"`);
  }
  if (row.verdict === VERDICTS.PAGE_HIGHER && !(row.advertisedUsd > row.quoteUsd)) {
    fail(`${row.host}: labelled page-higher while the advertised figure is not above the quote`);
  }
}

/* 3. The differing hosts are named, with the outliers and the zeros counted separately. */
const population = committed.population ?? {};
if (population.hostsWithBoth !== derived.population.hostsWithBoth) fail("population.hostsWithBoth does not re-derive");
if (population.agrees + population.differs !== population.hostsWithBoth) fail("the population does not close (agrees + differs != hosts with both)");
if ((committed.hosts ?? []).length !== population.differs) {
  fail(`hosts[] lists ${(committed.hosts ?? []).length} hosts, the population says ${population.differs} differ`);
}
const hostNames = new Set((committed.hosts ?? []).map((row) => row.host));
if (hostNames.size !== (committed.hosts ?? []).length) fail("hosts[] repeats a host");
if (population.pageHigher !== (committed.hosts ?? []).filter((row) => row.verdict === VERDICTS.PAGE_HIGHER).length) {
  fail("population.pageHigher does not equal the page-higher rows in hosts[]");
}
if (population.pageZero !== (committed.hosts ?? []).filter((row) => row.advertisedUsd === 0 && row.verdict === VERDICTS.PAGE_LOWER).length) {
  fail("population.pageZero does not equal the zero-page rows in hosts[]");
}
if (!(population.pageZero > 0) || !(population.pageHigher > 0)) fail("the record has no page-zero or page-higher host to call out");
/** The two named examples must resolve to a real row, and their quote must be the 402's, not the page's. */
for (const [host, expected] of [
  ["polynews.news", { advertisedUsd: 500, quoteUsd: 0.001 }],
  ["x402.monis.dpdns.org", { advertisedUsd: 100, quoteUsd: 0.004 }],
]) {
  const row = (committed.hosts ?? []).find((entry) => entry.host === host);
  if (!row) fail(`the named example ${host} is not in hosts[]`);
  else {
    if (row.advertisedUsd !== expected.advertisedUsd) fail(`${host}: advertised is ${row.advertisedUsd}, expected ${expected.advertisedUsd}`);
    if (row.quoteUsd !== expected.quoteUsd) fail(`${host}: quote is ${row.quoteUsd}, expected ${expected.quoteUsd}`);
    if (row.verdict !== VERDICTS.PAGE_HIGHER) fail(`${host}: expected page-higher, got ${row.verdict}`);
  }
}

/* 4. Every host with accepts on more than one network carries one price per network. */
const networkVarying = committed.networkVarying ?? [];
if (networkVarying.length !== population.networkVarying) {
  fail(`networkVarying[] lists ${networkVarying.length} hosts, the population says ${population.networkVarying}`);
}
for (const row of networkVarying) {
  const networks = Array.isArray(row.networks) ? row.networks : [];
  if (networks.length < 2) fail(`${row.host}: listed as network-varying with ${networks.length} network(s)`);
  const names = networks.map((entry) => entry.network);
  if (new Set(names).size !== names.length) fail(`${row.host}: repeats a network`);
  if (new Set(networks.map((entry) => entry.minUsd)).size < 2) fail(`${row.host}: every network quotes the same amount, so it is not network-varying`);
  for (const entry of networks) {
    if (typeof entry.minUsd !== "number" || !Number.isFinite(entry.minUsd)) fail(`${row.host} ${entry.network}: no readable price`);
    if (!entry.asset) fail(`${row.host} ${entry.network}: no asset beside the price`);
    if (!(entry.acceptCount >= 1)) fail(`${row.host} ${entry.network}: no accept behind the price`);
  }
}

/* 5. The page prints the quote and the advertised figure with their labels, never the page figure as the price. */
const lib = read(FILES.lib, "the typed module");
if (lib) {
  if (!/census-price-accept\.generated\.json/.test(lib)) fail("the typed module does not read the committed artefact");
  if (!/advertisedLabel|ADVERTISED_LABEL/.test(lib)) fail("the typed module does not carry the advertised label");
}
const component = read(FILES.component, "the panel");
if (component) {
  for (const [needle, label] of [
    ["data-census-price-accept", "the panel marker"],
    ["data-census-price-quote", "the 402 quote cell"],
    ["data-census-price-advertised", "the advertised figure cell"],
    ["data-census-price-verdict", "the verdict"],
    ["data-census-price-network", "the per-network price"],
  ]) {
    if (!component.includes(needle)) fail(`the panel does not render ${label}`);
  }
  if (/data-census-price-quote[^>]*>\s*\{[^}]*advertisedUsd/.test(component)) fail("the quote cell renders the advertised figure");
  if (!/data-census-price-advertised[^>]*>\s*\{[^}]*advertisedUsd/s.test(component)) fail("the advertised cell does not render the page figure as advertised");
  if (!/data-census-price-quote[^>]*>\s*\{[^}]*quoteUsd/s.test(component)) fail("the quote cell does not render the 402 accept");
}
const page = read(FILES.page, "the market page");
if (page && !/CensusPriceAcceptPanel/.test(page)) fail("the board-site market page does not render the census price panel");

if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(`census-price-accept: ${problem}`);
  console.error(`census-price-accept: ${problems.length} problem(s) — a price is not the 402's, or a differing host is hidden`);
  process.exit(1);
}
console.log(
  `census-price-accept: ${population.hostsWithBoth.toLocaleString("en-US")} hosts hold both figures, ` +
    `${population.agrees.toLocaleString("en-US")} agree and ${population.differs.toLocaleString("en-US")} differ ` +
    `(${population.pageHigher} page-higher, ${population.pageLower} page-lower of which ${population.pageZero} are page 0); ` +
    `${population.networkVarying.toLocaleString("en-US")} hosts quote per-network prices; the 402 accept is the quote and the page figure is advertised`,
);
