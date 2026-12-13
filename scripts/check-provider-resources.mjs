#!/usr/bin/env node
/**
 * The guard for #774: every provider record carries a priced resource path, and the published
 * distribution is derived from those records rather than typed.
 *
 * Read-only, offline, and committed bytes only:
 *
 *   1. the record's schema and provenance are present — the observatory is named, with the capture date
 *      the prices belong to and a separate date for when its endpoint detail was read;
 *   2. every provider record has an `https:` URL, the URL's host **is** the provider host, the `path` is
 *      that URL's pathname, and `priceUsd` is `priceMicroUsd / 1e6` — the record cannot claim a path it
 *      does not price, or a path on someone else's origin;
 *   3. the population closes: priced + unresolved = providers in source, no duplicate hosts;
 *   4. the distribution re-derives from the records with the same nearest-rank rule the generator uses:
 *      denominator, p50, p90, min, max, the under-a-cent count and share;
 *   5. the page and the JSON route read this artefact through the typed module — a second copy, or a
 *      page that types its own price, is red here;
 *   6. when a committed verification block exists, its sample is a subset of the records and its counts
 *      are consistent with the entries it carries.
 *
 *   node scripts/check-provider-resources.mjs   # exit 0 · 1 a claim is unsupported · 2 unreadable
 *
 * The live re-fetch is a separate, explicit command (`scripts/verify-provider-resources.mjs --sample N`)
 * because CI must not go red on another party's endpoint.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { percentile, usdFromMicro, formatUsd, httpsHost } from "./lib/provider-resources.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  generated: join(ROOT, "apps/console/src/lib/provider-resources.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/provider-resources.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  route: join(ROOT, "apps/console/src/app/api/provider-resources/route.ts"),
  verify: join(ROOT, "apps/console/src/lib/provider-resources.verify.json"),
};

const failures = [];
const fail = (message) => failures.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

const raw = read(FILES.generated, "provider record");
let data = null;
if (raw) {
  try {
    data = JSON.parse(raw);
  } catch (error) {
    fail(`provider record is not JSON: ${error.message}`);
  }
}

if (data) {
  if (data.schema !== "paystage-provider-resources/v1") fail(`schema is "${data.schema}", expected paystage-provider-resources/v1`);
  const source = data.source ?? {};
  if (source.name !== "x402 Observatory") fail("the record does not name the x402 Observatory as its source");
  if (!isDate(source.capturedOn)) fail("the record has no readable capture date for its prices");
  if (!isDate(source.detailReadOn)) fail("the record has no readable detail-read date");
  if (!Array.isArray(data.providers) || data.providers.length === 0) fail("the record has no provider rows");
  if (!Array.isArray(data.unresolved)) fail("the record has no unresolved list");

  const providers = Array.isArray(data.providers) ? data.providers : [];
  const seen = new Set();
  for (const [index, provider] of providers.entries()) {
    const where = `provider ${index + 1} (${provider.host ?? "no host"})`;
    if (typeof provider.host !== "string" || provider.host.trim() === "") fail(`${where}: no host`);
    if (seen.has(provider.host)) fail(`${where}: duplicate host`);
    seen.add(provider.host);
    const urlHost = httpsHost(provider.url);
    if (urlHost === null) fail(`${where}: url is not an https URL`);
    if (urlHost !== null && urlHost !== provider.host.toLowerCase()) fail(`${where}: url belongs to ${urlHost}, not the provider`);
    let path = null;
    try {
      path = new URL(provider.url).pathname;
    } catch {
      fail(`${where}: url does not parse`);
    }
    if (path !== null && provider.path !== path) fail(`${where}: path is "${provider.path}", url's path is "${path}"`);
    if (!Number.isInteger(provider.priceMicroUsd) || provider.priceMicroUsd <= 0) fail(`${where}: no positive integer priceMicroUsd`);
    if (provider.priceUsd !== usdFromMicro(provider.priceMicroUsd)) fail(`${where}: priceUsd is not priceMicroUsd / 1e6`);
    if (provider.priceUsdText !== `$${formatUsd(provider.priceUsd)}`) fail(`${where}: priceUsdText does not match the recorded price`);
    if (typeof provider.method !== "string" || !["GET", "POST"].includes(provider.method)) fail(`${where}: method is not GET or POST`);
  }

  const population = data.population ?? {};
  const unresolved = Array.isArray(data.unresolved) ? data.unresolved : [];
  if (population.withPricedPath !== providers.length) fail("population.withPricedPath does not equal the provider rows");
  if (population.unresolved !== unresolved.length) fail("population.unresolved does not equal the unresolved list");
  if (population.providersInSource !== providers.length + unresolved.length) fail("the population does not close: priced + unresolved ≠ providers in source");
  for (const row of unresolved) {
    if (typeof row.host !== "string" || row.host.trim() === "") fail("an unresolved entry has no host");
    if (typeof row.reason !== "string" || row.reason.trim() === "") fail(`unresolved ${row.host}: no stated reason`);
  }

  const prices = providers.map((p) => p.priceUsd);
  const distribution = data.distribution ?? {};
  const expected = {
    pricedSellers: prices.length,
    p50Usd: percentile(prices, 0.5),
    p90Usd: percentile(prices, 0.9),
    minUsd: prices.length ? Math.min(...prices) : null,
    maxUsd: prices.length ? Math.max(...prices) : null,
    underCent: prices.filter((p) => p < 0.01).length,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (distribution[key] !== value) fail(`distribution.${key} is ${distribution[key]}, the record derives ${value}`);
  }
  if (distribution.underCentShare !== expected.underCent / prices.length) fail("distribution.underCentShare does not re-derive from the rows");
  if (typeof distribution.method !== "string" || !/nearest-rank/.test(distribution.method)) fail("the distribution does not state its percentile method");
}

/** The page and the route must read the one artefact through the typed module, not a second copy. */
const page = read(FILES.page, "price-index page");
const lib = read(FILES.lib, "provider-resources module");
const route = read(FILES.route, "provider-resources route");
if (page && !/provider-resources/.test(page)) fail("the price-index page does not read the provider-resource record");
if (page && /cheapestUsd\s*[:=]\s*["']?0\./.test(page)) fail("the page types a price instead of reading the record");
if (lib && !/provider-resources\.generated\.json/.test(lib)) fail("the typed module does not import the committed record");
if (route && !/provider-resources/.test(route)) fail("the JSON route does not serve the provider-resource record");

/**
 * #1116: a percentile without its population is a defect, not a style issue. Every `p50`/`p90` the price index can
 * render must be spelled by `percentileLabel`, which carries the population; a literal percentile token anywhere
 * else in the page or the panel fails the build. The payee distribution is also guarded separately: it may not
 * borrow the host-listing count, so the page's payee row must use the not-computable population and no figure.
 */
const panel = read(join(ROOT, "apps/console/src/components/PricePopulationsPanel.tsx"), "price-population panel");
const populationLib = read(join(ROOT, "apps/console/src/lib/price-population.ts"), "price-population module");

if (page && !/percentileLabel/.test(page)) fail("the price-index page does not label its percentiles with their population");
if (page && !/PricePopulationsPanel/.test(page)) fail("the price-index page does not publish the population panel");
if (panel && !/percentileLabel/.test(panel)) fail("the population panel does not label its percentiles with their population");
if (populationLib && !/export function percentileLabel/.test(populationLib)) fail("price-population does not define percentileLabel");
if (populationLib && !/PAYEE_POPULATION:\s*UncomputablePopulation/.test(populationLib)) fail("the payee population is not declared not computable");
if (page && !/population:\s*PAYEE_POPULATION/.test(page)) fail("the payee distribution does not use the payee population");
if (page && !/id:\s*"payee-groups"[\s\S]{0,400}?p50Usd:\s*null/.test(page)) fail("the payee distribution carries a percentile figure");

/** A percentile token is labelled only when it is the first argument of `percentileLabel(`. */
const barePercentile = (source) => {
  const found = [];
  for (const match of source.matchAll(/\bp(50|90)\b/g)) {
    const before = source.slice(Math.max(0, match.index - 24), match.index);
    if (!/percentileLabel\("$/.test(before)) found.push({ token: match[0], at: match.index });
  }
  return found;
};
for (const [source, label] of [
  [page, "price-index page"],
  [panel, "price-population panel"],
]) {
  for (const bare of barePercentile(source)) {
    fail(`${label}: ${bare.token} at offset ${bare.at} is not inside percentileLabel(...) — a percentile without its population is a defect`);
  }
}

/** The payee row may not publish a host-listing count as its own. */
const payeeStart = page.indexOf('id: "payee-groups"');
if (payeeStart === -1) {
  if (page) fail("the price-index page publishes no payee distribution row");
} else {
  const payeeBlock = page.slice(payeeStart, payeeStart + 400);
  if (/pricedSellers|distribution\.p50Usd|distribution\.p90Usd/.test(payeeBlock)) {
    fail("the payee distribution reuses a host-listing count or figure");
  }
}

/** A committed verification block, when present, must be about these records. */
if (existsSync(FILES.verify)) {
  let verify = null;
  try {
    verify = JSON.parse(readFileSync(FILES.verify, "utf8"));
  } catch (error) {
    fail(`verification block is not JSON: ${error.message}`);
  }
  if (verify) {
    if (!isDate(verify.checkedOn)) fail("the verification block has no checkedOn date");
    if (!Array.isArray(verify.results) || verify.results.length === 0) fail("the verification block has no results");
    const hosts = new Set((data?.providers ?? []).map((p) => p.host));
    const matched = (verify.results ?? []).filter((r) => r.verdict === "matched").length;
    if (verify.matched !== matched) fail("verification.matched does not equal its matched results");
    if (verify.checked !== (verify.results ?? []).length) fail("verification.checked does not equal its result rows");
    for (const result of verify.results ?? []) {
      if (!hosts.has(result.host)) fail(`verification names ${result.host}, which is not a provider record`);
    }
  }
}

if (failures.length > 0) {
  for (const message of failures.slice(0, 15)) console.error(`provider-resources: ${message}`);
  console.error(`provider-resources: ${failures.length} problem(s) — the record or a published figure is unsupported`);
  process.exit(1);
}
console.log(
  `provider-resources: ${data.providers.length} providers, every one with a priced https path, median $${data.distribution.p50Usd}, p90 $${data.distribution.p90Usd}, ${(data.distribution.underCentShare * 100).toFixed(0)}% under a cent`,
);
