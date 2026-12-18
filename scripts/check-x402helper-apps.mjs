#!/usr/bin/env node
/**
 * Guard for #1336 — x402helper's manifest read as app-scoped prefixes, never as hosts.
 *
 *   node scripts/check-x402helper-apps.mjs
 *
 * Checks, offline:
 *   1. the committed summary/routes artefacts satisfy every count and duplicate invariant;
 *   2. every app route's `source` is `x402helper app <prefix>` and every route is `origin unverified`
 *      (the manifest names proxy servers only and has no per-app host);
 *   3. two prefixes with the same route set are flagged as duplicates, not treated as distinct;
 *   4. no x402helper prefix is counted as a host in the census rows or the listing snapshot;
 *   5. the manifest's `generatedAt` sits beside the published count on the page/artefact.
 *
 * Exit 0 clean · 1 a problem · 2 a source is unreadable.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  APP_SOURCE_PREFIX,
  ORIGIN_UNVERIFIED,
  routeRow,
  validateX402helperArtifacts,
  prefixHostViolations,
} from "./lib/x402helper-apps.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SUMMARY = join(ROOT, "apps/console/data/x402helper-apps.generated.json");
const ROUTES = join(ROOT, "apps/console/data/x402helper-app-routes.generated.json");
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.generated.json");
const SUPPLY_DIR = join(ROOT, "scripts/fixtures/supply");
const PAGE = join(ROOT, "apps/console/src/app/board-site/x402helper/page.tsx");
const LIB = join(ROOT, "apps/console/src/lib/x402helper-apps.ts");

const fmt = (value) => value.toLocaleString("en-US");

export function evaluateX402helper({
  summary,
  routes,
  listingHosts = [],
  censusHosts = [],
  pageSource = "",
  libSource = "",
  manifest = null,
}) {
  const problems = validateX402helperArtifacts({ summary, routes, manifest });

  // Every route row the page can render carries the app source and the literal origin status.
  for (const entry of summary.prefixes ?? []) {
    const rows = routes.routesByPrefix?.[entry.prefix] ?? [];
    for (const tuple of rows) {
      const row = routeRow(entry.prefix, tuple, entry);
      if (row.source !== `${APP_SOURCE_PREFIX}${entry.prefix}`) {
        problems.push(`route ${entry.prefix}/${tuple[0]} source is ${JSON.stringify(row.source)}`);
        break;
      }
      if (row.originStatus !== ORIGIN_UNVERIFIED) {
        problems.push(`route ${entry.prefix}/${tuple[0]} origin is ${JSON.stringify(row.originStatus)}`);
        break;
      }
    }
  }

  // The manifest has no per-app host, so a prefix in the census/listing host sets is the failure.
  problems.push(
    ...prefixHostViolations(
      (summary.prefixes ?? []).map((entry) => entry.prefix),
      { listingHosts, censusHosts },
    ),
  );
  if (!listingHosts.includes("x402helper.xyz")) {
    /* The listing still carries the proxy host; a missing listing is a different failure, not this guard's. */
  }

  const generatedAt = summary.source?.generatedAt ?? "";
  if (!libSource.includes(`ORIGIN_UNVERIFIED = "${ORIGIN_UNVERIFIED}"`)) {
    problems.push(`x402helper-apps.ts does not define ORIGIN_UNVERIFIED as "${ORIGIN_UNVERIFIED}"`);
  }
  if (!libSource.includes(`APP_SOURCE_PREFIX = "x402helper app "`)) {
    problems.push('x402helper-apps.ts does not define APP_SOURCE_PREFIX as "x402helper app "');
  }
  if (!pageSource.includes("manifest") || !pageSource.includes("generatedAt")) {
    problems.push("the page does not print the manifest generatedAt beside the count");
  }
  if (!pageSource.includes("{source.generatedAt}")) {
    problems.push("the page does not render source.generatedAt from the committed artefact");
  }
  if (!pageSource.includes("row.source") || !pageSource.includes("row.originStatus")) {
    problems.push("the route rows do not render the source and originStatus fields");
  }
  if (!pageSource.includes("duplicate route set")) {
    problems.push("the page does not label duplicate route sets");
  }
  if (!generatedAt) problems.push("the manifest generatedAt is missing from the artefact");
  return problems;
}

function readListingHosts() {
  try {
    const snapshot = JSON.parse(readFileSync(LISTINGS, "utf8"));
    return (snapshot.listings ?? []).map((row) => row.host).filter((host) => typeof host === "string");
  } catch {
    return null;
  }
}

function readCensusHosts() {
  if (!existsSync(SUPPLY_DIR)) return [];
  const files = readdirSync(SUPPLY_DIR)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(name))
    .sort();
  if (files.length === 0) return [];
  const raw = gunzipSync(readFileSync(join(SUPPLY_DIR, files[files.length - 1]))).toString("utf8");
  const doc = JSON.parse(raw);
  const items = Array.isArray(doc) ? doc : doc.items ?? [];
  const hosts = new Set();
  for (const item of items) {
    const resource = typeof item === "string" ? item : item?.resource;
    if (typeof resource !== "string") continue;
    try {
      const host = new URL(resource).hostname.toLowerCase();
      if (host) hosts.add(host);
    } catch {
      /* an unparseable resource contributes no host */
    }
  }
  return [...hosts];
}

function main() {
  let summary;
  let routes;
  try {
    summary = JSON.parse(readFileSync(SUMMARY, "utf8"));
    routes = JSON.parse(readFileSync(ROUTES, "utf8"));
  } catch (error) {
    console.error(`check-x402helper-apps: cannot read the committed artefacts — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const listingHosts = readListingHosts();
  if (listingHosts === null) {
    console.error(`check-x402helper-apps: cannot read ${LISTINGS}`);
    process.exit(2);
  }
  let censusHosts;
  try {
    censusHosts = readCensusHosts();
  } catch (error) {
    console.error(`check-x402helper-apps: cannot read the census fixture — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const pageSource = existsSync(PAGE) ? readFileSync(PAGE, "utf8") : "";
  const libSource = existsSync(LIB) ? readFileSync(LIB, "utf8") : "";
  const problems = evaluateX402helper({ summary, routes, listingHosts, censusHosts, pageSource, libSource });
  if (problems.length > 0) {
    console.error(`check-x402helper-apps: FAIL (${problems.length})`);
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const totals = summary.totals;
  console.log(
    `check-x402helper-apps: ok — ${fmt(totals.prefixedRoutes)} app-prefixed routes under ${fmt(totals.appPrefixes)} ` +
      `app prefixes (manifest generatedAt ${summary.source.generatedAt}); ${fmt(totals.sharedRouteSets)} duplicate ` +
      `route sets over ${fmt(totals.duplicatePrefixes)} prefixes flagged; 0 prefixes counted as hosts in census ` +
      `(${fmt(censusHosts.length)} hostnames) or listing (${fmt(listingHosts.length)} hosts)`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
