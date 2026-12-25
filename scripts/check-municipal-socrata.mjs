#!/usr/bin/env node
/**
 * #723's guard: the committed municipal Socrata scan fixture must stay evidence, and a foreign
 * hit must stay foreign. The full scan is private per MOAT.md (loop.documents); this fixture
 * preserves its public classification facts and portal skeleton.
 *
 * Offline only — it never queries Socrata; the fetcher is `scripts/scan-municipal-socrata.mjs
 * --scan`. It re-derives every portal count from the hits, checks that the scanned portal set
 * is the committed 100, requires a query string and date on every query record, and mutates a
 * copy to prove the federation rule still bites: an Austin hit cannot be counted as Chicago's.
 *
 * Exit 0 valid · 1 invalid · 2 an input is missing or unreadable.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  classifyHit,
  countPortal,
  normalizeDomain,
  ownDomains,
  summarize,
  validateScan,
} from "./lib/municipal-socrata.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTEFACT = join(ROOT, "scripts/fixtures/municipal-socrata-scan.json");
const PORTALS = join(ROOT, "data/municipal-socrata/portals.json");
const failures = [];

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`check-municipal-socrata: cannot read ${label} at ${path}: ${String(error).slice(0, 200)}`);
    process.exit(2);
  }
}

const scan = readJson(ARTEFACT, "scripts/fixtures/municipal-socrata-scan.json");
const source = readJson(PORTALS, "data/municipal-socrata/portals.json");

failures.push(...validateScan(scan));

/* The scan must cover the committed list exactly — a dropped portal is a coverage claim
   the artefact cannot support, and an extra portal is an undisclosed change of universe. */
const committed = new Map((source.portals ?? []).map((portal) => [normalizeDomain(portal.domain), portal]));
const scanned = new Map((scan.portals ?? []).map((portal) => [normalizeDomain(portal.domain), portal]));
if (committed.size !== 100) failures.push(`the committed portal list holds ${committed.size}, expected 100`);
if (scanned.size !== committed.size) failures.push(`the scan covers ${scanned.size} portals, the committed list holds ${committed.size}`);
for (const domain of committed.keys()) if (!scanned.has(domain)) failures.push(`${domain}: committed portal is missing from the scan`);

for (const portal of scan.portals ?? []) {
  const expected = committed.get(normalizeDomain(portal.domain));
  if (!expected) {
    failures.push(`${portal.domain}: scanned portal is not in the committed list`);
    continue;
  }
  if (portal.population !== expected.population) failures.push(`${portal.domain}: population ${portal.population} differs from the committed ${expected.population}`);
  if (!portal.queries?.length) failures.push(`${portal.domain}: no query record`);
  for (const record of portal.queries ?? []) {
    if (!record.query) failures.push(`${portal.domain}: empty query string`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date ?? "")) failures.push(`${portal.domain}: query "${record.query}" has no date`);
    if (!/search_context=/.test(record.url ?? "")) failures.push(`${portal.domain}: query URL is not pinned with search_context`);
  }
  /* Every own hit must name the portal's own domain; the rule is checked here as well as in validateScan. */
  for (const hit of portal.hits ?? []) {
    if (hit.classification === "own" && !ownDomains(portal).has(normalizeDomain(hit.domain))) {
      failures.push(`${portal.domain}/${hit.resourceId}: own hit from ${hit.domain}`);
    }
  }
}

/* The federation control must exist and must show more than one jurisdiction: that is the
   trap the row names, recorded rather than counted. */
if (!scan.federation) failures.push("no unpinned federation control");
else {
  if (scan.federation.searchContext !== null) failures.push("the federation control is pinned; it cannot show the trap");
  if ((scan.federation.domains?.length ?? 0) < 2) failures.push("the federation control returned one domain, so it does not demonstrate federation");
  if (!/not part of any portal/.test(scan.federation.note ?? "")) failures.push("the federation control does not say it is outside the portal counts");
}

/* ---- The rules, exercised by mutation. A guard that cannot fail is decoration. ---- */
const clone = () => structuredClone(scan);
const firstPortal = scan.portals?.[0];
const firstHit = firstPortal?.hits?.[0];

const missingDate = clone();
missingDate.portals[0].queries[0].date = "";
if (!validateScan(missingDate).some((problem) => /without a date/.test(problem))) failures.push("the query-date rule stopped biting");

const badCount = clone();
badCount.portals[0].counts.withAmounts += 1;
if (!validateScan(badCount).some((problem) => /stored counts do not re-derive/.test(problem))) failures.push("the re-derive rule stopped biting");

if (firstPortal && firstHit) {
  const foreign = clone();
  foreign.portals[0].hits.push({
    ...firstHit,
    resourceId: "foreign-fixture",
    classification: "foreign",
    domain: "data.texas.gov",
    usable: false,
    reason: "foreign jurisdiction",
  });
  foreign.portals[0].counts = countPortal(foreign.portals[0]);
  foreign.summary = summarize(foreign.portals);
  /* An unusable foreign observation is allowed … */
  if (validateScan(foreign).length) failures.push("a labelled, unusable foreign hit should be accepted");
  /* … but it may never be usable for this portal. */
  foreign.portals[0].hits.at(-1).usable = true;
  if (!validateScan(foreign).some((problem) => /foreign hit may not be usable/.test(problem))) failures.push("the foreign-usable rule stopped biting");
}

/* The classification itself, against a real catalog-result shape: Austin's dataset is foreign
   to Chicago, whatever the columns are. */
const austinResult = {
  resource: { id: "h3i4-5e5v", name: "Unclaimed Property", type: "dataset", lens_view_type: "tabular", columns_field_name: ["last"], columns_name: ["Last"], columns_datatype: ["Text"] },
  metadata: { domain: "datahub.austintexas.gov" },
  permalink: "https://datahub.austintexas.gov/d/h3i4-5e5v",
};
const chicago = { id: "data.cityofchicago.org", domain: "data.cityofchicago.org", aliases: [] };
if (classifyHit(chicago, austinResult).classification !== "foreign") failures.push("the Chicago-vs-Austin classification stopped returning foreign");
const austin = { id: "datahub.austintexas.gov", domain: "datahub.austintexas.gov", aliases: ["data.austintexas.gov"] };
if (classifyHit(austin, austinResult).classification !== "own") failures.push("the portal's own dataset stopped classifying as own");

if (failures.length) {
  console.error(`check-municipal-socrata: ${failures.length} failure(s)`);
  for (const failure of failures.slice(0, 25)) console.error(`  - ${failure}`);
  process.exit(1);
}

const summary = summarize(scan.portals);
const best = summary.bestCandidate;
console.log(
  `check-municipal-socrata: ${summary.portals} portals (${summary.reachable} reachable), ${summary.hits} hits ` +
    `(${summary.own} own, ${summary.foreign} foreign), ${summary.withAmounts} with amounts, ${summary.withoutAmounts} without, ` +
    `${summary.usable} usable, ${scan.federation?.domains?.length ?? 0} domains in the unpinned control` +
    (best ? `, best ${best.portal}/${best.resourceId}` : ", no usable candidate"),
);
