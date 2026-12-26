#!/usr/bin/env node
/**
 * Guard for #1289: the board shows each host's own published route count beside the census endpoint count,
 * and the method page states what `endpoints` counts.
 *
 * Offline, committed bytes only:
 *   1. `published-routes.generated.json` is dated, sourced and consistent; every record is one of
 *      openapi / x402-manifest / none, a truncated count is flagged as a floor with its full content length,
 *      and a host with no list records what was checked;
 *   2. x402helper.xyz and nginx402.com carry the R402 count (11,500 routes in the first 62.5 MB, a floor)
 *      and their census endpoint counts are 4 and 5 from provider-resources.generated.json;
 *   3. the board row renders the sentence from the artifact and the method page renders the definition
 *      of `endpoints` — neither re-types a count.
 *
 *   node scripts/check-published-routes.mjs   # exit 0 clean · 1 unsupported · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  generated: join(ROOT, "apps/console/src/lib/published-routes.generated.json"),
  providers: join(ROOT, "apps/console/src/lib/provider-resources.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/published-routes.ts"),
  component: join(ROOT, "apps/console/src/components/board-site/MarketSections.tsx"),
  method: join(ROOT, "apps/console/src/app/board-site/method/page.tsx"),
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
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

const generatedRaw = read(FILES.generated, "published-routes snapshot");
let generated = null;
try {
  generated = JSON.parse(generatedRaw);
} catch (error) {
  if (generatedRaw) fail(`published-routes snapshot is not JSON: ${error.message}`);
}

if (generated) {
  if (generated.schema !== "paystage-published-routes/v1") fail(`schema is "${generated.schema}", expected paystage-published-routes/v1`);
  if (!isDate(generated.capturedOn)) fail("the snapshot has no capturedOn date");
  if (!Number.isInteger(generated.source?.byteBudget) || generated.source.byteBudget < 1024) fail("source.byteBudget is not a positive byte budget");
  if (!Array.isArray(generated.source?.specs) || generated.source.specs.length === 0) fail("source.specs is missing");
  if (!Array.isArray(generated.hosts) || generated.hosts.length === 0) fail("the snapshot has no host records");

  const seen = new Set();
  const hosts = Array.isArray(generated.hosts) ? generated.hosts : [];
  for (const [index, record] of hosts.entries()) {
    const where = `host ${index + 1} (${record?.host ?? "no host"})`;
    if (typeof record?.host !== "string" || record.host.trim() === "") fail(`${where}: no host`);
    if (typeof record?.host === "string" && record.host !== record.host.toLowerCase()) fail(`${where}: host is not lower-cased`);
    if (seen.has(record?.host)) fail(`${where}: duplicate host`);
    seen.add(record?.host);
    if (!["openapi", "x402-manifest", "none"].includes(record?.kind)) fail(`${where}: kind is "${record?.kind}"`);
    if (!isDate(record?.readOn)) fail(`${where}: no read date`);
    if (record?.kind === "none") {
      if (typeof record.reason !== "string" || record.reason.trim() === "") fail(`${where}: no reason for recording no list`);
      if (!Array.isArray(record.checked) || record.checked.length === 0) fail(`${where}: no checked URLs`);
      for (const checked of record.checked ?? []) {
        if (typeof checked?.url !== "string" || !/^https:\/\//.test(checked.url)) fail(`${where}: a checked URL is not https`);
        if (typeof checked?.reason !== "string" || checked.reason.trim() === "") fail(`${where}: a checked URL has no reason`);
      }
      continue;
    }
    let urlHost = null;
    try {
      const url = new URL(record.sourceUrl);
      if (url.protocol !== "https:") fail(`${where}: sourceUrl is not https`);
      urlHost = url.host.toLowerCase();
    } catch {
      fail(`${where}: sourceUrl does not parse`);
    }
    if (urlHost !== null && urlHost !== record.host) fail(`${where}: sourceUrl host ${urlHost} is not the record host`);
    if (!Number.isInteger(record.routesPublished) || record.routesPublished < 0) fail(`${where}: routesPublished is not a non-negative integer`);
    if (!Number.isInteger(record.bytesRead) || record.bytesRead <= 0) fail(`${where}: bytesRead is not positive`);
    if (record.contentLength !== null && (!Number.isInteger(record.contentLength) || record.contentLength <= 0)) fail(`${where}: contentLength is not null or positive`);
    if (typeof record.truncated !== "boolean") fail(`${where}: truncated is not a boolean`);
    if (record.countIsFloor !== record.truncated) fail(`${where}: countIsFloor must equal truncated`);
    if (record.truncated) {
      if (!record.contentLength || record.bytesRead >= record.contentLength) fail(`${where}: a truncated read must name the larger full contentLength`);
      if (record.bytesRead !== generated.source.byteBudget) fail(`${where}: a truncated read must stop at source.byteBudget`);
    } else if (record.contentLength !== null && record.bytesRead > record.contentLength) fail(`${where}: bytesRead exceeds contentLength`);
  }

  /** The row's own worked example: the host's own OpenAPI count beside the census endpoint count. */
  const byHost = new Map(hosts.map((record) => [String(record.host).toLowerCase(), record]));
  const x402 = byHost.get("x402helper.xyz");
  if (!x402 || x402.kind !== "openapi" || x402.routesPublished !== 11500 || x402.countIsFloor !== true) {
    fail("x402helper.xyz must record 11,500 published routes from its OpenAPI as a floor (R402)");
  }
  const nginx = byHost.get("nginx402.com");
  if (!nginx || nginx.kind !== "openapi" || nginx.routesPublished !== 11500) {
    fail("nginx402.com must record its published OpenAPI route count (R402)");
  }
  if (!hosts.some((record) => record.kind === "none" && /no published route list|HTTP 404/.test(record.reason ?? ""))) {
    fail("the snapshot must include a host with no published route list, so the board can say so");
  }
}

const providersRaw = read(FILES.providers, "provider-resources snapshot");
let providers = null;
try {
  providers = JSON.parse(providersRaw);
} catch (error) {
  if (providersRaw) fail(`provider-resources snapshot is not JSON: ${error.message}`);
}
if (providers) {
  const byHost = new Map((providers.providers ?? []).map((provider) => [provider.host?.toLowerCase(), provider.endpointCount]));
  if (byHost.get("x402helper.xyz") !== 4) fail(`census endpoints for x402helper.xyz is ${byHost.get("x402helper.xyz")}, expected 4`);
  if (byHost.get("nginx402.com") !== 5) fail(`census endpoints for nginx402.com is ${byHost.get("nginx402.com")}, expected 5`);
}

const lib = read(FILES.lib, "published-routes module");
const component = read(FILES.component, "market table component");
const method = read(FILES.method, "method page");
if (lib) {
  if (!/published-routes\.generated\.json/.test(lib)) fail("the typed module does not import the committed snapshot");
  if (!/publishedRoutesSentence/.test(lib)) fail("the typed module has no row sentence");
  if (!/endpoints field/.test(lib) || !/probe count/.test(lib)) fail("the typed module has no definition of the census endpoints field");
  if (!/routes published/.test(lib) || !/endpoints probed/.test(lib)) fail("the row sentence does not name both units");
}
if (component) {
  if (!/publishedRoutesSentence/.test(component)) fail("the market row does not render the published-routes sentence");
  if (!/data-published-routes/.test(component)) fail("the market row has no data-published-routes marker");
  if (!/censusEndpointCountFor/.test(component)) fail("the market row does not read the census endpoint count");
}
if (method) {
  if (!/data-endpoints-definition/.test(method)) fail("the method page has no endpoints definition marker");
  if (!/ENDPOINTS_FIELD_DEFINITION/.test(method)) fail("the method page does not render the endpoints field definition");
  if (!/publishedRoutesMethodSentence/.test(method)) fail("the method page does not state how published routes are counted");
}

if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(`published-routes: ${problem}`);
  console.error(`published-routes: ${problems.length} problem(s) — the published-routes claim or its definition is unsupported`);
  process.exit(1);
}
console.log(
  `published-routes: ${generated.hosts.length} host record(s), x402helper.xyz 11,500 routes published (floor) · 4 endpoints probed; method page defines endpoints`,
);
