#!/usr/bin/env node
/**
 * #1305 — the census host payee guard.
 *
 * Fails when:
 *   1. `host-census.generated.json` does not re-derive from the committed discovery snapshot and
 *      census host list, or violates the per-row payee rules (lower-cased payee_set, count ==
 *      set length, top_payee in set, shared_payees exactly the payees on >1 host, unknown rows
 *      null rather than zero);
 *   2. no host row shows distinct payees or no payee shared across hosts is visible;
 *   3. the coverage snapshot loses the `payees` unit beside the hosts for CDP/Circle, or the board
 *      copy stops naming payees as the unit;
 *   4. the market series loses the census payee count carried on its discoveryIndex block;
 *   5. the observatory's `payoutAddressShared` boolean is stored or presented as a payee set.
 *
 *   node scripts/check-host-census.mjs
 *
 * Exit 0 publishable · 1 a problem · 2 unreadable input.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { deriveHostCensus, validateHostCensus } from "./lib/host-census.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  generated: join(ROOT, "apps/console/src/lib/host-census.generated.json"),
  model: join(ROOT, "apps/console/src/lib/host-census.ts"),
  component: join(ROOT, "apps/console/src/components/board-site/HostPayeeCensusPanel.tsx"),
  coverage: join(ROOT, "apps/console/src/lib/host-coverage.generated.json"),
  coverageModel: join(ROOT, "apps/console/src/lib/host-coverage.ts"),
  coveragePanel: join(ROOT, "apps/console/src/components/board-site/HostCoveragePanel.tsx"),
  discovery: join(ROOT, "apps/console/src/lib/discovery-index.generated.json"),
  marketSeries: join(ROOT, "apps/console/src/lib/market-observatory.source.json"),
  marketGenerated: join(ROOT, "apps/console/src/lib/market-observatory.generated.json"),
};
const SNAPSHOT_DIR = join(ROOT, "data/discovery-index");
const failures = [];
const fail = (message) => failures.push(message);

function readText(path, label) {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return null;
  }
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    console.error(`host-census: unreadable ${label} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

function readJson(path, label) {
  const text = readText(path, label);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

const generated = readJson(FILES.generated, "host-census.generated.json");
if (!generated) {
  for (const failure of failures) console.error(`  FAIL ${failure}`);
  process.exit(2);
}
for (const problem of validateHostCensus(generated)) fail(problem);

function newest(dir, pattern) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((name) => pattern.test(name)).sort();
  return files.length > 0 ? join(dir, files.at(-1)) : null;
}

const snapshotPath = newest(SNAPSHOT_DIR, /^\d{4}-\d{2}-\d{2}\.json\.gz$/);
const hostsPath = newest(SNAPSHOT_DIR, /^census-hosts-\d{4}-\d{2}-\d{2}\.json$/);
if (!snapshotPath || !hostsPath) {
  console.error("host-census: no dated discovery snapshot or census-hosts file");
  process.exit(2);
}

let expected;
try {
  const snapshot = JSON.parse(gunzipSync(readFileSync(snapshotPath)).toString("utf8"));
  const censusHosts = JSON.parse(readFileSync(hostsPath, "utf8"));
  expected = deriveHostCensus({
    snapshot,
    censusHosts,
    at: snapshot.at,
    hostSource: relative(ROOT, hostsPath),
    snapshotPath: relative(ROOT, snapshotPath),
  });
} catch (error) {
  console.error(`host-census: cannot re-derive from committed bytes — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
if (JSON.stringify(expected) !== JSON.stringify(generated)) {
  fail("host-census.generated.json does not re-derive from the committed discovery snapshot and census hosts — run `node scripts/gen-host-census.mjs`");
}

// 1. A host row shows its distinct payees and a shared payee is visible.
const multiRow = generated.rows.find((row) => Array.isArray(row.payee_set) && row.payee_set.length > 1);
if (!multiRow) fail("no host row in the census shows more than one distinct payee");
else if (!multiRow.payee_set.every((payee) => payee === payee.toLowerCase())) fail(`${multiRow.host}: payee_set is not lower-cased`);
const sharedPayee = generated.shared_payees.find((entry) => entry.host_count > 1);
if (!sharedPayee) fail("no payee shared across hosts is visible");
if (generated.summary.shared_payees !== generated.shared_payees.length) fail("summary.shared_payees != shared_payees[] length");

// 2. The coverage line reports payees beside hosts for the sources that publish them.
const coverage = readJson(FILES.coverage, "host-coverage snapshot");
if (coverage) {
  for (const id of ["cdp", "circle"]) {
    const source = coverage.sources?.find((entry) => entry.id === id);
    const payees = source?.counts?.find((entry) => entry.unit === "payees");
    if (!payees || !Number.isInteger(payees.value) || payees.value <= 0) {
      fail(`host-coverage: ${id} has no positive count with unit "payees" beside its hosts`);
    }
  }
  if (!Number.isInteger(coverage.census?.payees) || coverage.census.payees <= 0) {
    fail("host-coverage: the census block has no payees count with its hosts");
  }
}
const coveragePanel = readText(FILES.coveragePanel, "HostCoveragePanel.tsx");
if (coveragePanel && !/payees/.test(coveragePanel)) fail("HostCoveragePanel.tsx does not name payees beside the source hosts");
const coverageModel = readText(FILES.coverageModel, "host-coverage.ts");
if (coverageModel && !/census\.payees|payees\?: number/.test(coverageModel)) fail("host-coverage.ts does not carry the census payee count");

// 3. The market series carries a payee count derived from the census host rows + the two indexes.
const discovery = readJson(FILES.discovery, "discovery-index summary");
if (discovery && generated) {
  const cdpPayees = discovery.indexes?.cdp?.payees;
  const circlePayees = discovery.indexes?.circle?.payees;
  const cdpSource = coverage?.sources?.find((entry) => entry.id === "cdp");
  const circleSource = coverage?.sources?.find((entry) => entry.id === "circle");
  if (cdpSource && cdpSource.counts?.find((entry) => entry.unit === "payees")?.value !== cdpPayees) {
    fail("host-coverage cdp payees count != discovery-index cdp payees");
  }
  if (circleSource && circleSource.counts?.find((entry) => entry.unit === "payees")?.value !== circlePayees) {
    fail("host-coverage circle payees count != discovery-index circle payees");
  }
  if (discovery.census?.hostPayees !== generated.summary.distinct_payees) {
    fail(`discovery-index census.hostPayees ${discovery.census?.hostPayees} != host census distinct payees ${generated.summary.distinct_payees}`);
  }
  if (discovery.census?.sharedPayees !== generated.summary.shared_payees) {
    fail(`discovery-index census.sharedPayees ${discovery.census?.sharedPayees} != host census shared payees ${generated.summary.shared_payees}`);
  }
}
const marketSeries = readText(FILES.marketSeries, "market series source");
if (marketSeries) {
  const rows = marketSeries.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const row = rows.find((entry) => entry.discoveryIndex?.at === generated?.at) ?? rows.find((entry) => entry.discoveryIndex) ?? rows.at(-1);
  const discoveryBlock = row?.discoveryIndex;
  if (!discoveryBlock) fail("market series has no discoveryIndex block carrying a payee count");
  else {
    if (discoveryBlock.census?.hostPayees !== generated?.summary?.distinct_payees) {
      fail(`market series census.hostPayees ${discoveryBlock.census?.hostPayees} != ${generated?.summary?.distinct_payees}`);
    }
    if (discoveryBlock.census?.sharedPayees !== generated?.summary?.shared_payees) {
      fail(`market series census.sharedPayees ${discoveryBlock.census?.sharedPayees} != ${generated?.summary?.shared_payees}`);
    }
    if (discoveryBlock.cdp?.payees !== discovery?.indexes?.cdp?.payees) fail("market series cdp.payees != discovery-index summary");
    if (discoveryBlock.circle?.payees !== discovery?.indexes?.circle?.payees) fail("market series circle.payees != discovery-index summary");
  }
}
const marketGenerated = readJson(FILES.marketGenerated, "market-observatory.generated.json");
if (marketGenerated) {
  const carried = marketGenerated.discoveryIndex;
  if (!carried?.census || carried.census.hostPayees !== generated?.summary?.distinct_payees) {
    fail("market-observatory.generated.json does not carry the census host payee count");
  }
  const history = Array.isArray(marketGenerated.history) ? marketGenerated.history : [];
  const lastDiscovery = [...history].reverse().find((entry) => entry.discoveryIndex);
  if (!lastDiscovery?.discoveryIndex?.census?.hostPayees && carried?.at !== generated?.at) {
    fail("market-observatory history does not carry the census host payee count");
  }
}

// 4. The observatory's payoutAddressShared boolean is not presented as a payee set.
const model = readText(FILES.model, "host-census.ts");
const component = readText(FILES.component, "HostPayeeCensusPanel.tsx");
if (!component) {
  // missing already recorded
} else {
  if (!/payee/i.test(component) || !/payees/i.test(component)) fail("HostPayeeCensusPanel.tsx does not name payees as a unit");
  if (!/payoutAddressShared/.test(component) || !/payoutAddressSharedBoundarySentence/.test(component)) {
    fail("HostPayeeCensusPanel.tsx does not render the payoutAddressShared boundary sentence");
  }
  if (!/sharedPayeeCaveatSentence/.test(component) || !/shared settlement address/i.test(component)) {
    fail("HostPayeeCensusPanel.tsx does not render the shared-payee caveat");
  }
  if (!/not proof of (?:the same company|one operator|one company)/i.test(component)) {
    fail("HostPayeeCensusPanel.tsx does not say a shared payee is not proof of one company");
  }
}
if (model) {
  if (!/payee_count/.test(model) || !/payee_set/.test(model) || !/top_payee/.test(model)) {
    fail("host-census.ts does not type payee_count, payee_set and top_payee");
  }
  if (!/not a payee_set/i.test(model)) fail("host-census.ts does not say payoutAddressShared is not a payee_set");
  if (/row\.payoutAddressShared/.test(model)) fail("host-census.ts reads payoutAddressShared from a row");
}
for (const row of generated.rows ?? []) {
  if (row && "payoutAddressShared" in row) fail(`${row.host}: a census host row stores payoutAddressShared as a payee set`);
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`  FAIL ${failure}`);
  console.error(`host-census: ${failures.length} problem(s)`);
  process.exit(1);
}
console.log(
  `host-census: ok — ${generated.summary.hosts.toLocaleString("en-US")} census hostnames; ${generated.summary.hosts_with_payee_set.toLocaleString("en-US")} with a payee set; ` +
    `${generated.summary.distinct_payees.toLocaleString("en-US")} distinct payees; ${generated.summary.shared_payees.toLocaleString("en-US")} shared across hosts; ` +
    `a host row shows its payees, the coverage line names payees beside hosts, and payoutAddressShared is not a payee set`,
);
