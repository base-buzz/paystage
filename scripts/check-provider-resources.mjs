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
import { percentile, usdFromMicro, formatUsd, httpsHost, percentileSourceProblems } from "./lib/provider-resources.mjs";
import {
  PAYEE_FIGURES_SCHEMA,
  PAYEE_GROUPS_SCHEMA,
  deriveSharedPayeeActivityGroups,
  payeeGroupProblems,
  sharedPayeeAggregateProblems,
  sharedPayeeAggregateSourceProblems,
} from "./lib/provider-payee-groups.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  generated: join(ROOT, "apps/console/src/lib/provider-resources.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/provider-resources.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  route: join(ROOT, "apps/console/src/app/api/provider-resources/route.ts"),
  verify: join(ROOT, "apps/console/src/lib/provider-resources.verify.json"),
  figures: join(ROOT, "apps/console/src/lib/provider-payee-figures.volume.json"),
  payeeGroups: join(ROOT, "apps/console/src/lib/provider-payee-groups.generated.json"),
  sharedLabelTest: join(ROOT, "apps/console/tests/shared-payee-labels.test.ts"),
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
let payeeSummary = null;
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
    p95Usd: percentile(prices, 0.95),
    minUsd: prices.length ? Math.min(...prices) : null,
    maxUsd: prices.length ? Math.max(...prices) : null,
    underCent: prices.filter((p) => p < 0.01).length,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (distribution[key] !== value) fail(`distribution.${key} is ${distribution[key]}, the record derives ${value}`);
  }
  if (distribution.underCentShare !== expected.underCent / prices.length) fail("distribution.underCentShare does not re-derive from the rows");
  if (typeof distribution.method !== "string" || !/nearest-rank/.test(distribution.method)) fail("the distribution does not state its percentile method");

  /**
   * #1116: the payee-de-duplicated distribution must re-derive from the committed capture and provider
   * rows. Two hosts sharing their three figures are one group in the payee set and two rows in the
   * host-listing set; a duplicate count, a dropped unmatched host or a stale percentile is red here.
   */
  const figuresRaw = read(FILES.figures, "provider-payee figures capture");
  const payeeGroupsRaw = read(FILES.payeeGroups, "provider-payee-groups record");
  let figures = null;
  let payeeGroups = null;
  try {
    figures = figuresRaw ? JSON.parse(figuresRaw) : null;
  } catch (error) {
    fail(`provider-payee figures capture is not JSON: ${error.message}`);
  }
  try {
    payeeGroups = payeeGroupsRaw ? JSON.parse(payeeGroupsRaw) : null;
  } catch (error) {
    fail(`provider-payee-groups record is not JSON: ${error.message}`);
  }
  if (figures) {
    if (figures.schema !== PAYEE_FIGURES_SCHEMA) fail(`figures capture schema is "${figures.schema}", expected ${PAYEE_FIGURES_SCHEMA}`);
    if (!isDate(figures.capture?.at)) fail("figures capture has no readable capture date");
    if (!Number.isInteger(figures.capture?.rows) || figures.capture.rows <= 0) fail("figures capture does not state how many snapshot records it read");
  }
  if (payeeGroups) {
    if (payeeGroups.schema !== PAYEE_GROUPS_SCHEMA) fail(`payee-groups schema is "${payeeGroups.schema}", expected ${PAYEE_GROUPS_SCHEMA}`);
    if (figures) {
      for (const problem of payeeGroupProblems(data, figures, payeeGroups)) fail(`payee groups: ${problem}`);
    }
    const host = payeeGroups.hostListings ?? {};
    for (const [key, value] of Object.entries({
      population: distribution.pricedSellers,
      p50Usd: distribution.p50Usd,
      p90Usd: distribution.p90Usd,
      p95Usd: distribution.p95Usd,
    })) {
      if (host[key] !== value) fail(`payee-groups hostListings.${key} is ${host[key]}, the provider distribution is ${value}`);
    }
    const payee = payeeGroups.payeeGroups ?? {};
    if (!(payee.population > 0)) fail("payee groups have no positive population");
    if (payee.proxy !== true) fail("payee groups do not label the identical-figures grouping as a proxy");
    if (!/proxy/i.test(String(payeeGroups.grouping?.label ?? ""))) fail("payee groups do not name the identical-figures grouping as a proxy");
    for (const key of ["p50Usd", "p90Usd", "p95Usd"]) {
      if (typeof payee[key] !== "number") fail(`payee groups do not publish ${key}`);
    }
    payeeSummary = { population: payee.population, p50Usd: payee.p50Usd, p90Usd: payee.p90Usd, p95Usd: payee.p95Usd };

    /**
     * #1115: a shared-figure activity row carries a payee-total label, and a naive aggregate over the
     * committed shared group must fail the aggregate guard — the guard is tested against real rows on
     * every run, not only against a fixture.
     */
    const activityGroups = deriveSharedPayeeActivityGroups(data, payeeGroups);
    const sharedGroups = activityGroups.filter((group) => group.hostListings > 1);
    if (sharedGroups.length === 0) {
      fail("no shared-figure activity group exists — the shared-payee label guard is untested by this data");
    }
    for (const group of sharedGroups) {
      if (!/host listings/.test(group.label)) fail(`shared group ${group.key}: label does not name host listings`);
      if (!/(?:1 payee|possibly one payee)/.test(group.label)) fail(`shared group ${group.key}: label does not name a payee or possibly one payee`);
      if (!/\(payee total\)/.test(group.label)) fail(`shared group ${group.key}: label does not mark the figure as a payee total`);
      if (group.payoutAddressShared && !/· 1 payee ·/.test(group.label)) {
        fail(`shared group ${group.key}: grounded group does not say "1 payee"`);
      }
      if (!group.payoutAddressShared && /· 1 payee ·/.test(group.label)) {
        fail(`shared group ${group.key}: ungrounded group says "1 payee" instead of "possibly one payee"`);
      }
      if (sharedPayeeAggregateProblems(group.rows).length === 0) {
        fail(
          `shared group ${group.key}: a naive aggregate over ${group.hostListings} host listings did not fail the aggregate guard`,
        );
      }
    }
  }
}

/** The page and the route must read the one artefact through the typed module, not a second copy. */
const page = read(FILES.page, "price-index page");
const lib = read(FILES.lib, "provider-resources module");
const route = read(FILES.route, "provider-resources route");
if (page && !/provider-resources/.test(page)) fail("the price-index page does not read the provider-resource record");
if (page && /cheapestUsd\s*[:=]\s*["']?0\./.test(page)) fail("the page types a price instead of reading the record");
if (lib && !/provider-resources\.generated\.json/.test(lib)) fail("the typed module does not import the committed record");
if (lib && !/provider-payee-groups\.generated\.json/.test(lib)) fail("the typed module does not import the payee-groups record");
if (route && !/provider-resources/.test(route)) fail("the JSON route does not serve the provider-resource record");
if (route && !/PROVIDER_PAYEE_GROUPS|payeeDistribution/.test(route)) fail("the JSON route does not serve the payee-de-duplicated distribution beside the host-listing one");

/** #1116: no percentile renders on the price index without the population it describes. */
if (page) {
  if (!/payee groups/i.test(page)) fail("the price-index page does not publish the payee-group distribution beside the host-listing one");
  if (!/identical-figures proxy/i.test(page)) fail("the price-index page does not label the identical-figures grouping as a proxy");
  for (const problem of percentileSourceProblems(page)) fail(`price-index percentile without a population — ${problem}`);
}

/**
 * #1115: a shared-payee row is rendered once with its label, the activity population line names host
 * listings rather than sellers, and no source sums transfers7d/income7dUsd over host rows.
 */
if (page) {
  for (const marker of [
    "linkedActivityGroups",
    "largestSharedActivityGroups",
    "data-activity-row",
    "data-activity-label",
    "data-shared-payee",
    "data-activity-population",
    "data-shared-activity-groups",
    "data-shared-activity-population",
    "group.label",
  ]) {
    if (!page.includes(marker)) fail(`the price-index page does not render ${marker}`);
  }
  if (/linkedProviders\(\)/.test(page)) {
    fail("the price-index page still ranks host listings with linkedProviders() — a shared payee would appear once per host listing");
  }
  const populationLine = /data-activity-population[^>]*>([\s\S]*?)<\/p>/.exec(page)?.[1] ?? "";
  if (populationLine === "") fail("the price-index page has no activity population line");
  if (!/HOST_LISTINGS_LABEL|host listings/.test(populationLine)) {
    fail("the activity population line does not name host listings");
  }
  if (/seller/i.test(populationLine)) fail("the activity population line names sellers instead of host listings");
  const sharedPopulationLine = /data-shared-activity-population[^>]*>([\s\S]*?)<\/p>/.exec(page)?.[1] ?? "";
  if (sharedPopulationLine === "") fail("the price-index page has no shared-activity population line");
  if (!/HOST_LISTINGS_LABEL|host listings/.test(sharedPopulationLine)) {
    fail("the shared-activity population line does not name host listings");
  }
  if (/seller/i.test(sharedPopulationLine)) {
    fail("the shared-activity population line names sellers instead of host listings");
  }
  for (const problem of sharedPayeeAggregateSourceProblems(page)) fail(`price-index page: ${problem}`);
}
if (lib) {
  for (const phrase of ["possibly one payee", "(payee total)", "host listings"]) {
    if (!lib.includes(phrase)) fail(`the typed module does not carry the shared-payee label phrase "${phrase}"`);
  }
  if (!/sharedPayeeActivityLabel/.test(lib)) fail("the typed module does not carry the one shared-payee label function");
  if (!/auditSharedPayeeMarkup/.test(lib)) fail("the typed module does not carry the rendered shared-payee row guard");
  for (const problem of sharedPayeeAggregateSourceProblems(lib)) fail(`provider-resources module: ${problem}`);
}
const sharedLabelTest = read(FILES.sharedLabelTest, "shared-payee label test");
if (sharedLabelTest) {
  for (const marker of [
    "data-shared-payee",
    "sharedPayeeAggregateProblems",
    "auditSharedPayeeMarkup",
    "possibly one payee",
    "(payee total)",
  ]) {
    if (!sharedLabelTest.includes(marker)) fail(`the shared-payee label test does not cover ${marker}`);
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
  `provider-resources: ${data.providers.length} host listings, every one with a priced https path, p50 $${data.distribution.p50Usd}, p90 $${data.distribution.p90Usd}, p95 $${data.distribution.p95Usd}, ${(data.distribution.underCentShare * 100).toFixed(0)}% under a cent; payee groups ${payeeSummary.population} (proxy) p50 $${payeeSummary.p50Usd}, p90 $${payeeSummary.p90Usd}, p95 $${payeeSummary.p95Usd}`,
);
