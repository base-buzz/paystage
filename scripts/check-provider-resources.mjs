#!/usr/bin/env node
/**
 * The guard for #774 and #1115: every provider record carries a priced resource path, the published
 * distribution is derived from those records rather than typed, and a shared-payee figure is never
 * summed across the host listings that repeat it.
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
 *      are consistent with the entries it carries;
 *   7. **#1115:** hosts that share a payee address in the committed payee sweep and repeat an identical
 *      `transfers7d` / `income7dUsd` pair are shared-payee figures. The price-index page must render them
 *      with the per-payee label, must not render a shared-payee figure as a bare per-host row, and no
 *      source may sum rows that share a payee. The population wording says "host listings", never
 *      "sellers". A two-host fixture proves the aggregate check fails and the label passes.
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
import { PAYEE_FIGURES_SCHEMA, PAYEE_GROUPS_SCHEMA, payeeGroupProblems } from "./lib/provider-payee-groups.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  generated: join(ROOT, "apps/console/src/lib/provider-resources.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/provider-resources.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  route: join(ROOT, "apps/console/src/app/api/provider-resources/route.ts"),
  verify: join(ROOT, "apps/console/src/lib/provider-resources.verify.json"),
  figures: join(ROOT, "apps/console/src/lib/provider-payee-figures.volume.json"),
  payeeGroups: join(ROOT, "apps/console/src/lib/provider-payee-groups.generated.json"),
  sweep: join(ROOT, "apps/console/src/lib/payee-sweep.generated.json"),
};

const ZERO_ADDRESS = /^0x0{40}$/;
const normalisePayee = (value) => {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  return address === "" || ZERO_ADDRESS.test(address) ? null : address;
};

/** The independent label function: the exact wording a per-payee figure must carry. */
const sharedPayeeFigureLabel = (group) =>
  `${Number(group.hostListings).toLocaleString("en-US")} host listings · 1 payee · ${Number(group.transfers7d).toLocaleString("en-US")} transfers (payee total)`;

/** Group identical `(transfers7d, income7dUsd)` rows that resolve to the same non-zero payee. */
function sharedPayeeGroups(providers, payeeByHost) {
  const groups = new Map();
  for (const provider of providers) {
    if (typeof provider.transfers7d !== "number" || typeof provider.income7dUsd !== "number") continue;
    const payee = payeeByHost.get(String(provider.host).trim().toLowerCase()) ?? null;
    if (payee === null) continue;
    const key = `${payee}|${provider.transfers7d}|${provider.income7dUsd}`;
    const existing = groups.get(key);
    if (existing) existing.hosts.push(provider.host);
    else groups.set(key, { payee, hosts: [provider.host], transfers7d: provider.transfers7d, income7dUsd: provider.income7dUsd });
  }
  return [...groups.values()]
    .filter((group) => group.hosts.length >= 2)
    .map((group) => ({
      ...group,
      hosts: [...group.hosts].sort((a, b) => a.localeCompare(b)),
      hostListings: group.hosts.length,
      label: sharedPayeeFigureLabel({ hostListings: group.hosts.length, transfers7d: group.transfers7d }),
    }))
    .sort((a, b) => b.hostListings - a.hostListings || b.transfers7d - a.transfers7d || a.payee.localeCompare(b.payee));
}

/** Every field on which at least two rows in a candidate aggregate share one payee. */
function sharedPayeeAggregateProblems(rows, payeeByHost, fields = ["transfers7d", "income7dUsd"]) {
  const problems = [];
  for (const field of fields) {
    const byPayee = new Map();
    for (const row of rows) {
      if (typeof row[field] !== "number") continue;
      const payee = payeeByHost.get(String(row.host).trim().toLowerCase()) ?? null;
      if (payee === null) continue;
      if (!byPayee.has(payee)) byPayee.set(payee, []);
      byPayee.get(payee).push(row.host);
    }
    for (const [payee, hosts] of byPayee) {
      if (hosts.length > 1) problems.push({ field, payee, hosts: [...hosts].sort((a, b) => a.localeCompare(b)) });
    }
  }
  return problems;
}

/**
 * #1115's falsifier, run on every check: two hosts sharing one payee's numbers must make an aggregate
 * fail and must pass the per-payee label.
 */
function fixtureFailures() {
  const out = [];
  const payees = new Map([
    ["a.example", "0xabc0000000000000000000000000000000000001"],
    ["b.example", "0xabc0000000000000000000000000000000000001"],
  ]);
  const rows = [
    { host: "a.example", transfers7d: 388, income7dUsd: 0.75 },
    { host: "b.example", transfers7d: 388, income7dUsd: 0.75 },
  ];
  const groups = sharedPayeeGroups(rows, payees);
  if (groups.length !== 1) out.push("shared-payee fixture: two hosts with one payee's identical numbers did not form one group");
  const label = groups[0]?.label ?? "";
  if (label !== "2 host listings · 1 payee · 388 transfers (payee total)") {
    out.push(`shared-payee fixture: label is "${label}", expected "2 host listings · 1 payee · 388 transfers (payee total)"`);
  }
  const problems = sharedPayeeAggregateProblems(rows, payees, ["transfers7d"]);
  if (problems.length === 0) out.push("shared-payee fixture: an aggregate summing two rows that share a payee was accepted");
  if (rows.reduce((sum, row) => sum + row.transfers7d, 0) === 388) {
    out.push("shared-payee fixture: summing the two hosts gave the payee total — the fixture no longer distinguishes a sum from a payee total");
  }
  return out;
}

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
  }
  /** #1115: the committed payee sweep supplies the payee address; identical figures on one payee are one figure. */
  const sweepRaw = read(FILES.sweep, "payee sweep");
  const payeeByHost = new Map();
  if (sweepRaw) {
    let sweep = null;
    try {
      sweep = JSON.parse(sweepRaw);
    } catch (error) {
      fail(`payee sweep is not JSON: ${error.message}`);
    }
    for (const row of sweep?.rows ?? []) {
      if (typeof row?.host !== "string") continue;
      payeeByHost.set(row.host.trim().toLowerCase(), normalisePayee(row.payTo ?? row.payees?.[0] ?? null));
    }
    if (payeeByHost.size === 0) fail("the payee sweep has no host rows");
  }
  if (payeeByHost.size > 0) {
    const sharedGroups = sharedPayeeGroups(providers, payeeByHost);
    if (sharedGroups.length === 0) fail("no shared-payee figure group exists — the #1115 premise is gone or the payee join broke");
    for (const group of sharedGroups) {
      if (group.hosts.length < 2) fail(`shared-payee group ${group.payee} carries fewer than two host listings`);
      if (!/^\d[\d,]* host listings · 1 payee · [\d,]+ transfers \(payee total\)$/.test(group.label)) {
        fail(`shared-payee group ${group.payee} has a label without the per-payee wording: "${group.label}"`);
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
if (route && !/sharedPayeeFigures\s*:/.test(route)) fail("the JSON route does not carry the shared-payee figure groups");
if (route && !/groups\s*:\s*sharedPayeeFigureGroups\(\)/.test(route)) fail("the JSON route does not serve every shared-payee group");

/** #1115: the price-index page renders shared-payee figures once with the per-payee label, and says host listings. */
if (page) {
  if (!/sharedPayeeFigureGroups/.test(page)) fail("the price-index page does not load the shared-payee figure groups");
  if (!/group\.label/.test(page)) fail("the price-index page does not render the shared-payee per-payee label");
  if (!/data-shared-payee/.test(page)) fail("the price-index page has no shared-payee figure block");
  if (!/\bhost listings\b/.test(page)) fail("the price-index page does not name its population as host listings");
  if (/\bsellers?\b/i.test(page)) fail("the price-index page says seller(s); the population is host listings");
  for (const [index, line] of page.split("\n").entries()) {
    if (/\bkey\s*=/.test(line)) continue;
    if (
      /\.(?:transfers7d|income7dUsd)\b/.test(line) &&
      !/sharedPayee|payee total|payee label|provenance/i.test(line)
    ) {
      fail(`price-index page line ${index + 1} renders a per-host figure without the per-payee label: ${line.trim()}`);
    }
  }
}

/** #1115: no aggregate may sum rows that share a payee. */
const aggregatePatterns = [
  /\.reduce\([^;]{0,240}(?:transfers7d|income7dUsd)/s,
  /(?:transfers7d|income7dUsd)[^;\n]{0,80}\.reduce\(/,
  /\+\s*[A-Za-z0-9_.]*\.(?:transfers7d|income7dUsd)\b/,
];
for (const [label, text] of [
  ["price-index page", page],
  ["provider-resources module", lib],
  ["provider-resources route", route],
]) {
  if (!text) continue;
  for (const pattern of aggregatePatterns) {
    if (pattern.test(text)) fail(`${label} sums provider transfers/income rows directly — an aggregate must count a shared payee once`);
  }
}

/** The two-host fixture must make an aggregate fail and pass the per-payee label. */
for (const message of fixtureFailures()) fail(message);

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
  `provider-resources: ${data.providers.length} host listings, every one with a priced https path, p50 $${data.distribution.p50Usd}, p90 $${data.distribution.p90Usd}, p95 $${data.distribution.p95Usd}, ${(data.distribution.underCentShare * 100).toFixed(0)}% under a cent; payee groups ${payeeSummary.population} (proxy) p50 $${payeeSummary.p50Usd}, p90 $${payeeSummary.p90Usd}, p95 $${payeeSummary.p95Usd}; shared-payee figures labelled and the two-host aggregate fixture fails`,
);
