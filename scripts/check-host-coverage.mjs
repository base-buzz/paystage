#!/usr/bin/env node
/**
 * #1299 — the 402board coverage line guard.
 *
 * Fails when:
 *   1. the committed host-coverage snapshot is unreadable or internally inconsistent (a union that is
 *      not the census plus the outside-census hosts, a source without a date or https link, a
 *      per-source count above the union, a missing x402-list.com CC BY 4.0 attribution);
 *   2. one of the five sources the line names is missing from the snapshot;
 *   3. the board component stops rendering the line, the source links, each source's own date or the
 *      required CC BY attribution, or the copy calls the union a market total / "the market";
 *   4. the market tab stops rendering the panel, or the sentence loses "the union of the sources we
 *      fetch";
 *   5. when all source host sets are present in the tree, the snapshot has drifted from them.
 *
 *   node scripts/check-host-coverage.mjs
 *
 * Exit 0 publishable · 1 a problem · 2 unreadable input.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateHostCoverage } from "./lib/host-coverage.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  snapshot: join(ROOT, "apps/console/src/lib/host-coverage.generated.json"),
  model: join(ROOT, "apps/console/src/lib/host-coverage.ts"),
  component: join(ROOT, "apps/console/src/components/board-site/HostCoveragePanel.tsx"),
  marketSections: join(ROOT, "apps/console/src/components/board-site/MarketSections.tsx"),
};
const REQUIRED_SOURCE_IDS = ["cdp", "payai", "circle", "x402-list", "tools-atlas"];

const failures = [];
const fail = (message) => failures.push(message);

function read(path, label) {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return null;
  }
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    console.error(`host-coverage: unreadable ${label} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

let snapshot;
try {
  snapshot = JSON.parse(read(FILES.snapshot, "the host-coverage snapshot") ?? "");
} catch (error) {
  console.error(`host-coverage: the committed snapshot is not valid JSON — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

if (!snapshot) {
  for (const failure of failures) console.error(`  FAIL ${failure}`);
  process.exit(2);
}

for (const problem of validateHostCoverage(snapshot)) fail(problem);

if (Array.isArray(snapshot.sources)) {
  const ids = new Set(snapshot.sources.map((source) => source?.id));
  for (const id of REQUIRED_SOURCE_IDS) {
    if (!ids.has(id)) fail(`the snapshot lost the "${id}" source — the coverage line no longer names all five sources`);
  }
  for (const source of snapshot.sources) {
    if (source?.id === "x402-list" && typeof source.attribution !== "string") {
      fail("x402-list.com has no attribution line");
    }
  }
} else {
  fail("snapshot.sources is not a list");
}

const model = read(FILES.model, "the host-coverage model");
const component = read(FILES.component, "the host-coverage component");
const marketSections = read(FILES.marketSections, "MarketSections");

if (model) {
  for (const required of ["coverageHeadline", "coverageCaveat", "sourceSummary", "sourceUnitsSentence", "formatHostCoverageCount"]) {
    if (!model.includes(`export function ${required}`)) fail(`host-coverage.ts does not export ${required}`);
  }
  if (!/host-coverage\.generated\.json/.test(model)) fail("host-coverage.ts does not read the committed generated snapshot");
}
if (component) {
  for (const required of [
    "data-host-coverage",
    "coverageHeadline(snapshot)",
    "coverageCaveat(snapshot)",
    "sourceSummary(source)",
    "sourceUnitsSentence(source)",
    "source.url",
    "source.attribution",
    "the union of the sources we fetch",
  ]) {
    if (!component.includes(required)) fail(`HostCoveragePanel.tsx is missing "${required}"`);
  }
  if (/\bthe market\b/i.test(component)) {
    fail('HostCoveragePanel.tsx calls the union "the market" — it is the union of the sources we fetch');
  }
  if (!/href=\{source\.url\}/.test(component)) fail("HostCoveragePanel.tsx does not link each source to source.url");
}
if (marketSections && !/HostCoveragePanel/.test(marketSections)) {
  fail("MarketSections does not render HostCoveragePanel — the board shows no coverage line");
}
if (typeof snapshot?.note === "string") {
  if (!snapshot.note.includes("the union of the sources we fetch")) {
    fail('the coverage sentence does not say "the union of the sources we fetch"');
  }
  if (/\bthe market\b/i.test(snapshot.note)) {
    fail('the coverage sentence calls the union "the market"');
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`  FAIL ${failure}`);
  console.error(`host-coverage: ${failures.length} problem(s)`);
  process.exit(1);
}

const union = snapshot.union.hosts.toLocaleString("en-US");
const census = snapshot.census.hosts.toLocaleString("en-US");
const outside = snapshot.union.hostsOutsideCensus.toLocaleString("en-US");
console.log(
  `host-coverage: ok — ${union} hosts across ${snapshot.sources.length} sources on ${snapshot.at}; census ${census}; ${outside} outside; every source named, dated, linked and attributed`,
);
