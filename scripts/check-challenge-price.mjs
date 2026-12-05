#!/usr/bin/env node
/**
 * The guard for #783 / R129: a price on `/price-index` is the 402's amount, the page's figure is an
 * aid, and every disagreement is flagged rather than rendered as agreement.
 *
 * Read-only, offline, committed bytes only. It refuses the record or the page when:
 *
 *   1. a rendered challenge price is not the smallest amount the challenge actually quoted, or has no
 *      read date from the same fetch;
 *   2. a path's page figure differs from its 402 and the record does not mark it `mismatch` +
 *      `disagreement`, or a page figure is labelled as agreeing;
 *   3. a host with no readable 402 is given a price instead of a named cause;
 *   4. the page renders the price cell from anything but the challenge, or the page figure without the
 *      aid marker, or drops the disagreement branch;
 *   5. the typed module takes the figure from the page price rather than the observed challenge amount.
 *
 *   node scripts/check-challenge-price.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 *
 * The live capture is `scripts/capture-provider-paths.mjs`; CI reads committed bytes and never calls
 * another party's host.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveProviderPaths, formatMicroUsd, observedMicroUsd } from "./lib/provider-paths.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  sample: join(ROOT, "scripts/fixtures/r127-provider-paths.json"),
  committed: join(ROOT, "apps/console/src/lib/provider-paths.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/provider-paths.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  capture: join(ROOT, "scripts/capture-provider-paths.mjs"),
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

let sample;
let committed;
try {
  sample = JSON.parse(read(FILES.sample, "the R127 capture"));
  committed = JSON.parse(read(FILES.committed, "the committed provider-path record"));
} catch (error) {
  console.error(`challenge-price: a record is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const derived = deriveProviderPaths(sample);
const rows = (committed.providers ?? []).flatMap((provider) => (provider.paths ?? []).map((path) => ({ provider, path })));

let pricedPaths = 0;
let disagreements = 0;
let unreadableHosts = 0;

for (const { provider, path } of rows) {
  const where = `${provider.host} ${path.method} ${path.path}`;
  const challenge = path.challenge;
  const amounts = Array.isArray(challenge?.amountsMicroUsd) ? challenge.amountsMicroUsd : [];
  const expectedMicro = observedMicroUsd(challenge);
  if (path.challengePriceMicroUsd !== null) {
    pricedPaths += 1;
    /** 1. The figure is the challenge's own smallest amount, printed without lossy rounding. */
    if (!Number.isInteger(expectedMicro)) fail(`${where}: a challenge price exists with no readable amount`);
    if (path.challengePriceMicroUsd !== expectedMicro) {
      fail(`${where}: renders ${path.challengePriceMicroUsd} µUSD, the challenge quotes ${expectedMicro}`);
    }
    if (path.challengePriceText !== formatMicroUsd(expectedMicro)) {
      fail(`${where}: renders "${path.challengePriceText}", the challenge amount is "${formatMicroUsd(expectedMicro)}"`);
    }
    if (path.challengeReadOn !== path.probe?.readOn) fail(`${where}: the price date is not the fetch that returned the 402`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(path.challengeReadOn))) fail(`${where}: the challenge price is undated`);

    /** 2. Page vs 402 is decided by the numbers, and a difference must be visible. */
    const pageMicro =
      typeof path.pagePriceUsd === "number" && Number.isFinite(path.pagePriceUsd) ? Math.round(path.pagePriceUsd * 1_000_000) : null;
    const differs = pageMicro !== null && pageMicro !== expectedMicro;
    if (differs && path.disagreement !== true) fail(`${where}: page ${path.pagePriceText} differs from 402 ${path.challengePriceText} but is not flagged`);
    if (differs && path.pageVerdict !== "mismatch") fail(`${where}: a differing page figure is labelled "${path.pageVerdict}", not mismatch`);
    if (!differs && path.disagreement === true) fail(`${where}: flagged as a disagreement while the figures agree`);
    if (differs) {
      disagreements += 1;
      if (!path.disagreementText || !/402 says/.test(path.disagreementText)) fail(`${where}: a disagreement does not name the 402`);
    }
  } else {
    /** 3. No decoded challenge is a finding with a cause, never a zero. */
    if (path.challengePriceText !== null) fail(`${where}: a price text exists with no challenge amount`);
    if (path.disagreement === true) fail(`${where}: a path with no challenge claims a disagreement`);
  }
}

for (const provider of committed.providers ?? []) {
  if (provider.challengeState === "unreadable") {
    unreadableHosts += 1;
    if (provider.paths.some((path) => path.challengePriceMicroUsd !== null)) fail(`${provider.host}: unreadable but carries a challenge price`);
    if (!/no readable 402/.test(provider.challengeNote ?? "")) fail(`${provider.host}: unreadable challenge has no explaining note`);
  }
  if (provider.challengeState === "priced" && provider.pricedPathCount === 0) fail(`${provider.host}: priced with no priced path`);
}

if (pricedPaths !== committed.population?.pricedPaths) {
  fail(`population.pricedPaths is ${committed.population?.pricedPaths}, the rows carry ${pricedPaths}`);
}
if (disagreements !== committed.population?.pageAidDisagreements) {
  fail(`population.pageAidDisagreements is ${committed.population?.pageAidDisagreements}, the rows carry ${disagreements}`);
}
if (pricedPaths !== derived.population.pricedPaths) fail("the committed priced population is out of step with the capture");
if (disagreements !== derived.population.pageAidDisagreements) fail("the committed disagreement count is out of step with the capture");

/** 4. The page renders the challenge figure, the page figure only as an aid, and the disagreement branch. */
const page = read(FILES.page, "the price-index page");
if (page) {
  const required = [
    ["challengePriceSentence()", "the challenge-price sentence"],
    ["challengePriceRows()", "the challenge-price table source"],
    ["hostsWithoutChallenge()", "the unreadable-host list"],
    ["data-challenge-price-table", "the challenge-price table marker"],
    ["data-challenge-price", "the price-cell marker"],
    ["data-page-price-aid", "the page-figure aid marker"],
    ["data-page-challenge-verdict", "the page-vs-402 verdict marker"],
    ["data-challenge-unreadable", "the unreadable-host marker"],
    ["data-page-challenge-disagreement", "the disagreement callout"],
  ];
  for (const [needle, label] of required) if (!page.includes(needle)) fail(`the price-index page does not render ${label}`);

  /** The price cell must read the challenge field; the aid cell must read the page field. */
  if (!/data-challenge-price[^>]*>\s*\{row\.challengePriceText\}/s.test(page)) {
    fail("the price cell does not render row.challengePriceText — a page figure must never be the price");
  }
  if (!/data-page-price-aid[^>]*>\s*\{row\.pagePriceText/s.test(page)) {
    fail("the page figure is not rendered inside the aid-only cell");
  }
  if (!/row\.disagree\s*\?/.test(page)) fail("the page does not branch on the disagreement flag");
  if (/data-challenge-price[^>]*>\s*\{row\.pagePriceText/s.test(page)) fail("the price cell renders the page figure");
}

/** 5. The typed module derives the rendered figure from the challenge, not the page. */
const lib = read(FILES.lib, "the provider-paths module");
if (lib) {
  if (!/challengePriceText/.test(lib)) fail("the typed module does not expose the challenge price text");
  if (!/filter\(\(path\)\s*=>\s*path\.challengePriceText\s*!==\s*null/.test(lib)) {
    fail("the typed module's price rows are not filtered to paths with a decoded challenge");
  }
  if (!/challengePriceText:\s*path\.challengePriceText/.test(lib)) fail("the typed module does not take the figure from the challenge field");
  if (!/hostsWithoutChallenge/.test(lib)) fail("the typed module cannot name a host with no readable challenge");
}

/** 6. The capture reads the 402 from the response the path already returned — one fetch per path. */
const capture = read(FILES.capture, "the provider-path capture");
if (capture) {
  const probeBody = /async function probePath\(path\)\s*\{([\s\S]*?)\n\}/.exec(capture)?.[1] ?? "";
  /** #788: the one fetch per path goes through the shared recorder; #777 reuses it for page and path. */
  const pathFetches = (probeBody.match(/fetchRecordedUrl\(path\.url/g) ?? []).length;
  if (pathFetches !== 1) fail(`the capture calls a listed path ${pathFetches} time(s) — the row asks for one fetch per path`);
  if (!/JSON\.parse\(result\.body\)/.test(capture) && !/response\.json\(\)/.test(capture)) {
    fail("the capture does not read the challenge from the 402 body");
  }
  if (!/payment-required/.test(capture)) fail("the capture does not decode the PAYMENT-REQUIRED header");
  if (!/readOn/.test(probeBody)) fail("the capture does not date the probe it reads the price from");
}

if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(`challenge-price: ${problem}`);
  console.error(`challenge-price: ${problems.length} problem(s) — a price is not the 402's, or a disagreement is hidden`);
  process.exit(1);
}
console.log(
  `challenge-price: ${pricedPaths} paths priced from their 402 (${committed.population.challengeFromHeader} from the header, ` +
    `${committed.population.challengeFromBody} from the body), ${disagreements} disagreement(s) flagged beside the price, ` +
    `${unreadableHosts} host(s) named as unreadable; the page figure is aid-only`,
);
