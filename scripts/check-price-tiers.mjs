#!/usr/bin/env node
/**
 * The guard for #1120: the price-tier histogram publishes both populations and the activity definition, and a
 * rendered tier row cannot silently lose either one.
 *
 *   1. the committed artefact passes `auditPriceTiers` — every tier carries an integer host-listing count, a
 *      positive payee-group population and a re-derivable active share, the totals close, and the activity
 *      definition is exactly `active = ≥1 transfer in 7 days`;
 *   2. the page renders a tier row with host-listing, payee-group and active-share data attributes and both
 *      population labels separately, plus the activity-definition marker — the render-time version of this
 *      check lives in `apps/console/tests/price-tiers.test.ts` and fails a row that drops one;
 *   3. the typed module carries the tier record from the committed JSON rather than a second hand-typed copy.
 *
 *   node scripts/check-price-tiers.mjs   # exit 0 · 1 unsupported/missing · 2 unreadable
 *
 * Static and offline: no network, no ops volume.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ACTIVE_DEFINITION, auditPriceTiers } from "./lib/price-tiers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  generated: join(ROOT, "apps/console/src/lib/price-tiers.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/provider-resources.ts"),
  page: join(ROOT, "apps/console/src/app/price-index/page.tsx"),
  test: join(ROOT, "apps/console/tests/price-tiers.test.ts"),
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

const raw = read(FILES.generated, "price-tier record");
if (raw) {
  let record = null;
  try {
    record = JSON.parse(raw);
  } catch (error) {
    fail(`price-tier record is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (record) {
    for (const problem of auditPriceTiers(record)) fail(problem);
    if (record.source?.snapshot !== "docs/state/market-snapshots/2026-12-13-3cea1eb790a4337e.json.gz") {
      fail(`the record does not name the R327 capture (got ${String(record.source?.snapshot)})`);
    }
    const actual = record.activity?.definition;
    if (actual !== ACTIVE_DEFINITION) fail(`activity definition is "${String(actual)}", expected "${ACTIVE_DEFINITION}"`);
  }
}

const lib = read(FILES.lib, "provider-resources module");
if (lib) {
  if (!/price-tiers\.generated\.json/.test(lib)) fail("the typed module does not import the committed price-tier record");
  if (!/PRICE_TIER_ACTIVE_DEFINITION/.test(lib)) fail("the typed module does not export the activity definition");
  if (!/auditPriceTierMarkup/.test(lib)) fail("the typed module does not carry the rendered-tier-row guard");
}

const page = read(FILES.page, "price-index page");
if (page) {
  /** The tier row's required population cells — a row rendering without either is the defect the row names. */
  for (const marker of [
    "data-price-tier-histogram",
    "data-price-tier-row",
    "data-host-listings={",
    "data-payee-groups={",
    "data-active-payee-groups={",
    "data-active-share={",
    "data-active-definition",
  ]) {
    if (!page.includes(marker)) fail(`the price-index page does not render ${marker}`);
  }
  if (!page.includes("HOST_LISTINGS_LABEL") || !page.includes("PAYEE_GROUPS_LABEL")) {
    fail("the page does not render the host-listing and payee-group labels separately");
  }
  if (!/<strong[^>]*data-active-definition[^>]*>\{PRICE_TIER_ACTIVE_DEFINITION\}<\/strong>/.test(page)) {
    fail("the page does not render the activity definition from the record");
  }
  if (!/"active = ≥1 transfer in 7 days"/.test(lib)) fail("the activity definition literal is not pinned in the typed module");
}

const test = read(FILES.test, "price-tier test");
if (test) {
  if (!test.includes("zero active payees")) fail("the price-tier test does not cover a tier with zero active payees");
  if (!/renders without a host-listing count/.test(test)) fail("the price-tier test has no fixture for a row missing host listings");
  if (!/renders without a payee-group count/.test(test)) fail("the price-tier test has no fixture for a row missing payee groups");
  if (!/does not render the activity definition/.test(test)) fail("the price-tier test has no fixture for a missing activity definition");
}

if (failures.length > 0) {
  for (const message of failures.slice(0, 20)) console.error(`price-tiers: ${message}`);
  console.error(`price-tiers: ${failures.length} problem(s) — the tier histogram is unsupported or incomplete`);
  process.exit(1);
}

const tiers = JSON.parse(raw).tiers ?? [];
console.log(
  `price-tiers: ${tiers.length} tiers, both populations and the activity definition present, ${JSON.parse(raw).population?.payeeGroups} payee groups over ${JSON.parse(raw).population?.pricedHostListings} host listings`,
);
