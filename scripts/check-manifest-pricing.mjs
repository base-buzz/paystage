#!/usr/bin/env node
/**
 * Guard for the manifest `pricing` reader (#1533, R508).
 *
 * The done-when is a reading rule, and this is the check that keeps it true:
 *
 *   - a host with a `pricing` string is read from the file and its route count shown with the read date;
 *   - an object/array `pricing` is parsed as a price map, not a route list;
 *   - a pricing-file variant absent from the manifest is listed as `variant-only` and not called a route;
 *   - 7-of-342 (2 URL) is published, re-derived from the committed capture and matching the committed view.
 *
 * A fixture pins one case per clause, the committed capture is re-read host by host, and the published line
 * and page are read back. Pure and offline: no network, no ops volume.
 *
 *   node scripts/check-manifest-pricing.mjs
 *
 * Exit 0 every clause holds · 1 a problem · 2 unreadable input.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MANIFEST_PRICING_CAPTURE_SCHEMA,
  PRICING_ENTRY_CLASSES,
  PRICING_SHAPES,
  buildManifestPricing,
  classifyPricingEntry,
  inlinePriceMap,
  parseRouteKey,
  readManifestPricing,
} from "./lib/manifest-pricing.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CAPTURE = "data/manifest-pricing/2026-12-25.json";
const FIXTURE = "scripts/fixtures/manifest-pricing.json";
const PAGE = "apps/console/src/app/board-site/liveness/page.tsx";
const INVENTORY = "apps/console/src/lib/board-site.json";

/** Load every input the guard reads; exported so the negative test can mutate one copy. */
export function loadManifestPricingSite(root = ROOT) {
  const read = (relative) => (existsSync(join(root, relative)) ? readFileSync(join(root, relative), "utf8") : null);
  const parse = (relative) => {
    const text = read(relative);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  return {
    capture: parse(CAPTURE),
    fixture: parse(FIXTURE),
    generated: parse("apps/console/src/lib/manifest-pricing.generated.json"),
    pageSource: read(PAGE),
    inventory: parse(INVENTORY),
  };
}

/** Failures, as sentences a reader can act on. Pure over one loaded site. */
export function evaluateManifestPricing(site) {
  const problems = [];
  const fail = (message) => problems.push(message);
  const { capture, fixture, generated, pageSource, inventory } = site;

  // 1. The fixture pins each done-when clause.
  if (!fixture || fixture.schema !== "paystage-manifest-pricing-fixture/v1" || !Array.isArray(fixture.cases)) {
    fail("the manifest-pricing fixture is missing or has no cases[]");
  } else {
    const names = new Set();
    for (const testCase of fixture.cases) {
      names.add(testCase.clause);
      const reading = readManifestPricing(testCase.input);
      for (const [key, expected] of Object.entries(testCase.expect ?? {})) {
        const actual = key === "entryClasses" ? reading.entries.map((entry) => entry.classification) : reading[key];
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          fail(`fixture case "${testCase.name}": expected ${key}=${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        }
      }
    }
    for (const clause of ["url", "object", "array", "variant-only"]) {
      if (!names.has(clause)) fail(`the fixture has no case pinning the ${clause} clause`);
    }
  }

  // 2. The committed capture re-derives, and every captured host has a shape the reader accepts.
  if (!capture) {
    fail(`the committed capture ${CAPTURE} is missing or unreadable`);
    return problems;
  }
  if (capture.schema !== MANIFEST_PRICING_CAPTURE_SCHEMA) {
    fail(`${CAPTURE} schema is ${JSON.stringify(capture.schema)}, expected ${MANIFEST_PRICING_CAPTURE_SCHEMA}`);
    return problems;
  }
  let view;
  try {
    view = buildManifestPricing(capture);
  } catch (error) {
    fail(`buildManifestPricing threw on ${CAPTURE}: ${error instanceof Error ? error.message : String(error)}`);
    return problems;
  }
  if (!Array.isArray(capture.cohort?.hosts) || capture.cohort.hosts.length === 0) {
    fail(`${CAPTURE} has no cohort hosts[]`);
  }
  for (const host of capture.hosts ?? []) {
    if (![PRICING_SHAPES.URL, PRICING_SHAPES.OBJECT, PRICING_SHAPES.ARRAY].includes(readManifestPricing(host).shape)) {
      fail(`${host.host}: pricing is not one of the three shapes a reader must accept`);
    }
    if (typeof host.readAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(host.readAt)) {
      fail(`${host.host}: no ISO readAt, so the route count cannot be shown with its read date`);
    }
    const reading = readManifestPricing(host);
    if (reading.shape === PRICING_SHAPES.URL) {
      if (!reading.pricingUrl || !reading.file?.url) fail(`${host.host}: a URL pricing field with no file URL recorded`);
      if (!reading.display.includes(reading.readAt.slice(0, 10))) fail(`${host.host}: the display does not show the read date`);
      if (reading.routeCount > 0 && !reading.display.includes(String(reading.routeCount))) {
        fail(`${host.host}: the display does not show the route count`);
      }
    }
    if (reading.shape === PRICING_SHAPES.OBJECT || reading.shape === PRICING_SHAPES.ARRAY) {
      if (reading.routeCount !== 0) fail(`${host.host}: an inline price map was counted as routes`);
      if (!reading.display.includes("price map")) fail(`${host.host}: an inline pricing field is not shown as a price map`);
    }
    for (const entry of reading.entries) {
      if (entry.classification === PRICING_ENTRY_CLASSES.VARIANT_ONLY && entry.countedAsRoute) {
        fail(`${host.host}: the variant-only entry ${entry.rawKey} was counted as a route`);
      }
    }
  }

  // 3. The published line is the capture's own summary, not a number recalled elsewhere.
  const s = view.summary;
  if (s.scanned !== capture.cohort.hosts.length) fail(`the summary scans ${s.scanned}, the cohort has ${capture.cohort.hosts.length}`);
  if (s.withPricing !== capture.hosts.length) fail(`the summary counts ${s.withPricing} pricing hosts, the capture holds ${capture.hosts.length}`);
  if (s.shapes.url + s.shapes.object + s.shapes.array !== s.withPricing) fail("the shape counts do not add up to the pricing hosts");
  if (s.withPricing !== 7) fail(`the published pricing count is ${s.withPricing}, the measured one is 7`);
  if (s.scanned !== 342) fail(`the published cohort is ${s.scanned}, the measured one is 342`);
  if (s.shapes.url !== 2) fail(`the published URL count is ${s.shapes.url}, the measured one is 2`);
  if (!s.cohortLine.startsWith(`${s.withPricing} of ${s.scanned} manifests carry a pricing field`)) {
    fail(`the cohort line does not publish the counts: ${s.cohortLine}`);
  }
  if (s.variantOnlyEntries < 1) fail("no variant-only pricing-file entry is recorded");

  // 4. The committed view is the capture's own derivation, not a hand-edited number.
  if (!generated) fail("apps/console/src/lib/manifest-pricing.generated.json is missing or unreadable");
  else {
    if (JSON.stringify(generated) !== JSON.stringify(view)) {
      fail("the committed view disagrees with the capture — run node scripts/gen-manifest-pricing.mjs");
    }
    for (const host of generated.hosts ?? []) {
      for (const entry of host.entries ?? []) {
        if (entry.classification === PRICING_ENTRY_CLASSES.VARIANT_ONLY && entry.countedAsRoute) {
          fail(`${host.host}: the committed view counts the variant-only entry ${entry.rawKey} as a route`);
        }
      }
    }
  }

  // 5. The page prints the line, and the route inventory is the same file the capture's cohort came from.
  if (typeof pageSource !== "string") fail(`the page ${PAGE} is missing`);
  else {
    if (!pageSource.includes("MANIFEST_PRICING")) fail(`the page does not read the manifest-pricing view`);
    if (!pageSource.includes("cohortLine")) fail(`the page does not print the cohort line`);
    if (!pageSource.includes("pricing-display")) fail(`the page does not show each host's pricing display`);
  }
  if (inventory && !inventory.pages?.some((page) => page.path === "/liveness")) fail("the board inventory has no /liveness page");

  return problems;
}

function main() {
  const site = loadManifestPricingSite();
  const problems = evaluateManifestPricing(site);
  if (problems.length > 0) {
    console.error(`manifest-pricing: ${problems.length} problem(s)`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
    return;
  }
  const view = buildManifestPricing(site.capture);
  console.log(`manifest-pricing: ok — ${view.summary.cohortLine}`);
  const urlHosts = view.hosts.filter((host) => host.shape === PRICING_SHAPES.URL);
  for (const host of urlHosts) console.log(`  ${host.host}: ${host.display}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  if (!existsSync(join(ROOT, CAPTURE))) {
    console.error(`manifest-pricing: no capture at ${CAPTURE}`);
    process.exit(2);
  }
  main();
}
