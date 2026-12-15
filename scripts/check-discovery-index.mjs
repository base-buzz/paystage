#!/usr/bin/env node
/**
 * Verify the discovery-index snapshot, its generated board summary, its series line and the
 * market-series embed, all from committed bytes (no network, no ops volume).
 *
 * The failure this exists for: a paged capture can look complete while a page was short, and a
 * board can print three unit counts that are not re-derivable from the dated snapshot. This
 * check re-counts resources, hosts, payees and both census joins from the stored rows, verifies
 * the page ledger closes to the reported totals, and fails when any published copy disagrees.
 *
 *   node scripts/check-discovery-index.mjs
 *
 * Exit 0 every copy re-derives · 1 a snapshot/summary/series figure disagrees · 2 an input is unreadable.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  DISCOVERY_SCHEMA,
  INDEX_IDS,
  SUMMARY_SCHEMA,
  censusFromInputs,
  deriveSummaryFromSnapshot,
  seriesLineFromSummary,
  summarizeResources,
} from "./lib/discovery-index.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT_DIR = join(ROOT, "data/discovery-index");
const GENERATED = join(ROOT, "apps/console/src/lib/discovery-index.generated.json");
const SERIES = join(ROOT, "apps/console/src/lib/discovery-index.series.jsonl");
const MARKET_SERIES = join(ROOT, "apps/console/src/lib/market-observatory.source.json");
const MARKET_GENERATED = join(ROOT, "apps/console/src/lib/market-observatory.generated.json");
function newestDated(dir, pattern) {
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => pattern.test(name))
        .sort()
    : [];
  return files.length > 0 ? join(dir, files[files.length - 1]) : null;
}
const CENSUS_HOSTS = newestDated(SNAPSHOT_DIR, /^census-hosts-\d{4}-\d{2}-\d{2}\.json$/);
const CENSUS_PAYEES = newestDated(SNAPSHOT_DIR, /^census-payees-\d{4}-\d{2}-\d{2}\.json$/);

const problems = [];
const fail = (message) => problems.push(message);

function readJson(path, label) {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`${label} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function newestSnapshot() {
  if (!existsSync(SNAPSHOT_DIR)) {
    fail(`no discovery-index snapshot directory at ${SNAPSHOT_DIR}`);
    return null;
  }
  const files = readdirSync(SNAPSHOT_DIR)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(name))
    .sort();
  if (files.length === 0) {
    fail(`no dated discovery-index snapshot in ${SNAPSHOT_DIR}`);
    return null;
  }
  return join(SNAPSHOT_DIR, files[files.length - 1]);
}

const snapshotPath = newestSnapshot();
if (!snapshotPath) {
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  process.exit(2);
}

let snapshot;
let snapshotText;
try {
  const gz = readFileSync(snapshotPath);
  snapshotText = gunzipSync(gz).toString("utf8");
  snapshot = JSON.parse(snapshotText);
} catch (error) {
  console.error(`check-discovery-index: unreadable snapshot ${snapshotPath}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const snapshotName = snapshotPath.split("/").pop().replace(/\.json\.gz$/, "");

const providers = CENSUS_HOSTS ? readJson(CENSUS_HOSTS, "host census") : (fail("no dated census-hosts file in data/discovery-index"), null);
const payees = CENSUS_PAYEES ? readJson(CENSUS_PAYEES, "payee census") : (fail("no dated census-payees file in data/discovery-index"), null);
if (!providers || !payees) {
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  process.exit(2);
}
const relPath = (absolute) => absolute.slice(ROOT.length + 1);
const census = censusFromInputs({
  providers,
  payees,
  hostSource: relPath(CENSUS_HOSTS),
  payeeSource: relPath(CENSUS_PAYEES),
});

// 1. The snapshot proves it closed.
if (snapshot.schema !== DISCOVERY_SCHEMA) fail(`snapshot schema is ${String(snapshot.schema)}, expected ${DISCOVERY_SCHEMA}`);
if (String(snapshot.at) !== snapshotName) fail(`snapshot at ${snapshot.at} does not match its dated file ${snapshotName}`);
if (snapshot.complete !== true) fail("snapshot complete is not true");
if (!Number.isInteger(snapshot.sourceTotal) || !Number.isInteger(snapshot.fetched) || snapshot.fetched !== snapshot.sourceTotal) {
  fail(`snapshot fetched ${snapshot.fetched} != sourceTotal ${snapshot.sourceTotal}`);
}
if (!Array.isArray(snapshot.rows)) fail("snapshot has no rows[]");
if (!Array.isArray(snapshot.rows) || !Number.isInteger(snapshot.fetched)) {
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  process.exit(1);
}

let reportedSum = 0;
let fetchedSum = 0;
let rowSum = 0;
const rowsByIndex = { cdp: [], circle: [] };
for (const row of snapshot.rows) {
  if (!rowsByIndex[row?.index]) {
    fail(`snapshot row has unknown index ${String(row?.index)}`);
    continue;
  }
  rowsByIndex[row.index].push(row);
}
for (const id of INDEX_IDS) {
  const info = snapshot.indexes?.[id];
  if (!info || typeof info !== "object") {
    fail(`snapshot.indexes.${id} is missing`);
    continue;
  }
  if (!Number.isInteger(info.reportedTotal) || info.reportedTotal < 0) fail(`${id}.reportedTotal is not a non-negative integer`);
  if (!Number.isInteger(info.fetchedRows) || info.fetchedRows < 0) fail(`${id}.fetchedRows is not a non-negative integer`);
  reportedSum += Number(info.reportedTotal ?? 0);
  fetchedSum += Number(info.fetchedRows ?? 0);
  if (!Array.isArray(info.pages) || info.pages.length === 0) {
    fail(`${id} has no page ledger`);
  } else {
    let pageRows = 0;
    let offset = 0;
    for (const [index, page] of info.pages.entries()) {
      if (page.offset !== offset) fail(`${id} page ${index} offset ${page.offset}, expected ${offset}`);
      if (page.limit !== info.pageSize) fail(`${id} page ${index} limit ${page.limit}, expected ${info.pageSize}`);
      if (page.total !== info.reportedTotal) fail(`${id} page ${index} total ${page.total}, expected ${info.reportedTotal}`);
      const expected = Math.min(info.pageSize, Math.max(0, info.reportedTotal - page.offset));
      if (page.rows !== expected) fail(`${id} page ${index} recorded ${page.rows} rows, expected ${expected} (partial page)`);
      pageRows += Number(page.rows ?? 0);
      offset += page.limit;
    }
    if (pageRows !== info.fetchedRows) fail(`${id} page ledger sums to ${pageRows}, fetchedRows is ${info.fetchedRows}`);
    if (info.pages.at(-1).offset + info.pageSize < info.reportedTotal) fail(`${id} page ledger stops before reportedTotal`);
  }
  const rows = rowsByIndex[id];
  const duplicates = Number(info.duplicatesDropped ?? 0);
  if (rows.length + duplicates !== info.fetchedRows) {
    fail(`${id} rows ${rows.length} + duplicates ${duplicates} != fetchedRows ${info.fetchedRows}`);
  }
  if (info.resources !== rows.length) fail(`${id}.resources ${info.resources} != snapshot rows ${rows.length}`);
  const counts = summarizeResources(rows);
  for (const key of ["resources", "hosts", "payees", "accepts", "payeeResourcePairs"]) {
    if (info[key] !== counts[key]) fail(`${id}.${key} ${String(info[key])} != re-derived ${counts[key]}`);
  }
  rowSum += rows.length;
}
if (reportedSum !== snapshot.sourceTotal) fail(`indexes reportedTotal sum ${reportedSum} != snapshot.sourceTotal ${snapshot.sourceTotal}`);
if (fetchedSum !== snapshot.fetched) fail(`indexes fetchedRows sum ${fetchedSum} != snapshot.fetched ${snapshot.fetched}`);
if (rowSum > snapshot.fetched) fail(`snapshot rows ${rowSum} exceed fetched ${snapshot.fetched}`);
if (snapshot.census?.hosts !== census.hosts.size) fail(`snapshot census hosts ${snapshot.census?.hosts} != census file ${census.hosts.size}`);
if (snapshot.census?.payees !== census.payees.size) fail(`snapshot census payees ${snapshot.census?.payees} != census file ${census.payees.size}`);

// 2. The generated board summary re-derives from the snapshot and the census.
let derived;
try {
  derived = deriveSummaryFromSnapshot(snapshot, census);
} catch (error) {
  fail(`summary cannot be re-derived: ${error instanceof Error ? error.message : String(error)}`);
}
const generated = readJson(GENERATED, "generated discovery-index summary");
if (derived && generated) {
  if (generated.schema !== SUMMARY_SCHEMA) fail(`generated schema is ${String(generated.schema)}`);
  if (generated.at !== snapshot.at) fail(`generated at ${generated.at} != snapshot at ${snapshot.at}`);
  if (generated.sourceTotal !== snapshot.sourceTotal || generated.fetched !== snapshot.fetched || generated.complete !== true) {
    fail(`generated proof (${generated.fetched}/${generated.sourceTotal}/${generated.complete}) != snapshot`);
  }
  for (const id of INDEX_IDS) {
    const expected = derived.indexes[id];
    const actual = generated.indexes?.[id] ?? {};
    for (const key of [
      "reportedTotal",
      "fetchedRows",
      "pages",
      "requests",
      "duplicatesDropped",
      "resources",
      "hosts",
      "payees",
      "accepts",
      "payeeResourcePairs",
      "networks",
    ]) {
      if (actual[key] !== expected[key]) fail(`generated ${id}.${key} ${String(actual[key])} != derived ${String(expected[key])}`);
    }
    for (const [key, value] of Object.entries(expected.overlap)) {
      if (JSON.stringify(actual.overlap?.[key]) !== JSON.stringify(value)) {
        fail(`generated ${id}.overlap.${key} != derived ${JSON.stringify(value)}`);
      }
    }
  }
  if (JSON.stringify(generated.between) !== JSON.stringify(derived.between)) fail("generated between-index overlap != derived");
  for (const key of [
    "at",
    "hosts",
    "payees",
    "hostSource",
    "payeeSource",
    "hostsWithPayeeSet",
    "hostsWithoutPayeeSet",
    "hostsWithMultiplePayees",
    "hostPayees",
    "sharedPayees",
  ]) {
    if (generated.census?.[key] !== derived.census[key]) fail(`generated census.${key} != derived ${derived.census[key]}`);
  }
  if (generated.census?.hostPayees !== undefined && generated.census?.hostsWithPayeeSet === undefined) {
    fail("generated census.hostPayees exists without hostsWithPayeeSet");
  }
  if (generated.snapshot?.sha256) {
    const actualSha = createHash("sha256").update(snapshotText).digest("hex");
    if (generated.snapshot.sha256 !== actualSha) fail(`generated snapshot.sha256 ${generated.snapshot.sha256} != snapshot ${actualSha}`);
  }
}

// 3. The discovery series line carries the same two index counts.
if (derived) {
  if (!existsSync(SERIES)) {
    fail("discovery-index series file is missing");
  } else {
    const lines = readFileSync(SERIES, "utf8")
      .split("\n")
      .filter((entry) => entry.trim() !== "")
      .map((entry) => JSON.parse(entry));
    const line = lines.find((entry) => entry.at === snapshot.at) ?? lines.at(-1);
    if (!line) fail("discovery-index series is empty");
    else {
      const expected = seriesLineFromSummary(derived);
      for (const id of INDEX_IDS) {
        for (const key of ["resources", "hosts", "payees", "reportedTotal"]) {
          if (line[id]?.[key] !== expected[id][key]) fail(`series ${id}.${key} ${String(line[id]?.[key])} != derived ${expected[id][key]}`);
        }
      }
      for (const key of ["hosts", "payees", "hostPayees", "sharedPayees", "hostsWithPayeeSet"]) {
        if (line.census?.[key] !== expected.census?.[key]) {
          fail(`series census.${key} ${String(line.census?.[key])} != derived ${String(expected.census?.[key])}`);
        }
      }
    }
  }

  // 4. The market series carries the two index counts on its own dated row.
  const marketRows = existsSync(MARKET_SERIES)
    ? readFileSync(MARKET_SERIES, "utf8")
        .split("\n")
        .filter((entry) => entry.trim() !== "")
        .map((entry) => JSON.parse(entry))
    : null;
  if (!marketRows) fail("market series source is missing");
  else {
    const row =
      marketRows.find((entry) => entry.at === snapshot.at) ??
      marketRows.find((entry) => entry.discoveryIndex?.at === snapshot.at) ??
      marketRows.at(-1);
    if (!row) fail(`market series has no row to carry the ${snapshot.at} index counts`);
    else if (!row.discoveryIndex) fail(`market series row ${row.at} has no discoveryIndex block`);
    else if (row.discoveryIndex.at !== snapshot.at) fail(`market series discoveryIndex.at ${row.discoveryIndex.at} != ${snapshot.at}`);
    else {
      for (const id of INDEX_IDS) {
        for (const key of ["resources", "hosts", "payees", "reportedTotal"]) {
          if (row.discoveryIndex[id]?.[key] !== derived.indexes[id][key]) {
            fail(`market series discoveryIndex.${id}.${key} != derived ${derived.indexes[id][key]}`);
          }
        }
      }
      for (const key of ["hosts", "payees", "hostPayees", "sharedPayees", "hostsWithPayeeSet"]) {
        if (row.discoveryIndex.census?.[key] !== derived.census?.[key]) {
          fail(`market series discoveryIndex.census.${key} != derived ${String(derived.census?.[key])}`);
        }
      }
    }
  }

  const marketGenerated = readJson(MARKET_GENERATED, "generated market observatory");
  if (marketGenerated) {
    const carried = marketGenerated.discoveryIndex ?? null;
    if (!carried) fail("market-observatory.generated.json does not carry discoveryIndex");
    else {
      for (const id of INDEX_IDS) {
        for (const key of ["resources", "hosts", "payees"]) {
          if (carried[id]?.[key] !== derived.indexes[id][key]) {
            fail(`market-observatory.generated discoveryIndex.${id}.${key} != derived ${derived.indexes[id][key]}`);
          }
        }
      }
      for (const key of ["hosts", "payees", "hostPayees", "sharedPayees", "hostsWithPayeeSet"]) {
        if (carried.census?.[key] !== derived.census?.[key]) {
          fail(`market-observatory.generated discoveryIndex.census.${key} != derived ${String(derived.census?.[key])}`);
        }
      }
    }
  }
}

// 5. The capture is polite: budgeted, paced, page-only.
const captureSource = readFileSync(join(ROOT, "scripts/capture-discovery-index.mjs"), "utf8");
for (const required of ["--max-requests", "--delay-ms", "walkDiscoveryIndex", "budget"]) {
  if (!captureSource.includes(required)) fail(`capture-discovery-index.mjs does not wire ${required}`);
}
const walkerSource = readFileSync(join(ROOT, "scripts/lib/discovery-index.mjs"), "utf8");
if (!walkerSource.includes("RequestBudgetError")) fail("discovery-index walker has no request budget error");
const walkerCalls = (walkerSource.match(/fetchJson\(/g) ?? []).length;
if (walkerCalls !== 1) fail(`discovery-index walker has ${walkerCalls} fetchJson call(s) — expected one page request in the loop`);

if (problems.length > 0) {
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  console.error(`check-discovery-index: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(
  `check-discovery-index: ok — ${snapshot.at}: CDP ${snapshot.indexes.cdp.resources.toLocaleString("en-US")} resources / ${snapshot.indexes.cdp.hosts.toLocaleString("en-US")} hosts / ${snapshot.indexes.cdp.payees.toLocaleString("en-US")} payees; ` +
    `Circle ${snapshot.indexes.circle.resources.toLocaleString("en-US")} / ${snapshot.indexes.circle.hosts.toLocaleString("en-US")} / ${snapshot.indexes.circle.payees.toLocaleString("en-US")}; ` +
    `census ${snapshot.census.hosts.toLocaleString("en-US")} hosts / ${snapshot.census.payees.toLocaleString("en-US")} payees; every copy re-derives`,
);
