#!/usr/bin/env node
/**
 * Guard for #1823 — the payer-cadence class is published beside every payer count and in the
 * market definitions, and a scheduled fleet is counted as calls, not independent customers.
 *
 *   node scripts/check-payer-cadence.mjs
 *
 * Offline: the committed artifact re-derives from its own rows and the payee-cohort window;
 * the 59 cohort payees each carry one class; the two scheduled-fleet payees carry 192 wallets /
 * 26,352 calls / one price each; the definitions contain the machine-cadence rule; and the
 * 402board market/payee surface + /method render the cadence class beside the payer counts.
 *
 * Exit 0 clean · 1 problem · 2 unreadable input.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = join(ROOT, "apps/console/src/lib/payer-cadence.generated.json");
const COHORT = join(ROOT, "apps/console/src/lib/payee-cohorts.generated.json");
const CLASSES = ["scheduled-fleet", "scheduled", "bursty", "not-measured"];
const AX1 = "0x7284d41b5b852f2bd4c99bdf95043d84452d299c";
const CLASH = "0x8b29dabd6fbb5a09dacbc7978eaed66a8540721d";

function readJson(path, label) {
  if (!existsSync(path)) {
    console.error(`check-payer-cadence: cannot read ${label} at ${path}`);
    process.exit(2);
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`check-payer-cadence: cannot parse ${label} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

const artifact = readJson(ARTIFACT, "cadence artifact");
const cohort = readJson(COHORT, "payee cohort");

export function evaluate({ artifact, cohort, sources = {} }) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (artifact.schema !== "payer-cadence/v1") fail(`schema is ${JSON.stringify(artifact.schema)}, expected payer-cadence/v1`);
  if (!artifact.measuredAt || Number.isNaN(Date.parse(artifact.measuredAt))) fail("measuredAt is not a readable date");
  if (artifact.window?.label !== cohort.window?.label) fail("window label differs from the payee cohort");
  if (artifact.window?.fromIso !== cohort.window?.fromIso || artifact.window?.toIso !== cohort.window?.toIso) {
    fail("window dates differ from the payee cohort");
  }
  if (artifact.window?.fromBlock !== cohort.window?.fromBlock || artifact.window?.toBlock !== cohort.window?.toBlock) {
    fail("window block range differs from the payee cohort");
  }
  if (artifact.window?.chain !== "base" || artifact.window?.asset !== "USDC") fail("window is not Base USDC");

  const definitions = Object.values(artifact.definitions ?? {}).join(" ").toLowerCase();
  for (const token of ["fixed hourly interval", "equal per-payee counts", "one price per payee", "calls", "not as independent customers"]) {
    if (!definitions.includes(token)) fail(`definitions are missing the token "${token}"`);
  }
  if (!/18000|18,000/.test(definitions) || !/hourly/i.test(definitions)) fail("definitions do not state the 18,000-block hourly interval");

  const rows = Array.isArray(artifact.payees) ? artifact.payees : [];
  if (rows.length !== cohort.payees?.length) fail(`${rows.length} cadence rows for ${cohort.payees?.length} cohort payees`);
  if (rows.length !== artifact.summary?.payeesInCohort) fail("summary.payeesInCohort does not match rows");
  const counts = Object.fromEntries(CLASSES.map((cls) => [cls, 0]));
  let scheduledCalls = 0;
  let burstyCalls = 0;
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.payee)) fail(`${row.payee}: duplicate payee row`);
    seen.add(row.payee);
    if (!/^0x[0-9a-f]{40}$/.test(String(row.payee))) fail(`${row.payee}: payee is not lower-cased EVM`);
    if (!CLASSES.includes(row.cadenceClass)) fail(`${row.payee}: unknown cadence class ${JSON.stringify(row.cadenceClass)}`);
    for (const field of ["scheduledPayers", "scheduledCalls", "burstyPayers", "burstyCalls"]) {
      if (!Number.isInteger(row[field]) || row[field] < 0) fail(`${row.payee}: ${field} is not a non-negative integer`);
    }
    if (row.scheduledCalls < row.scheduledPayers) fail(`${row.payee}: scheduledCalls < scheduledPayers`);
    if (row.burstyCalls < row.burstyPayers) fail(`${row.payee}: burstyCalls < burstyPayers`);
    if (row.cadenceClass === "not-measured") {
      if (row.scheduledPayers || row.scheduledCalls || row.burstyPayers || row.burstyCalls) fail(`${row.payee}: not-measured row carries a count`);
      if (row.scheduledSinglePriceUsd !== null) fail(`${row.payee}: not-measured row carries a price`);
    }
    if (row.scheduledPayers === 0 && row.burstyPayers > 0 && row.cadenceClass !== "bursty") fail(`${row.payee}: bursty-only row is labelled ${row.cadenceClass}`);
    if (row.scheduledPayers > 0 && row.scheduledCalls > row.burstyCalls && !["scheduled", "scheduled-fleet"].includes(row.cadenceClass)) {
      fail(`${row.payee}: scheduled-majority row is labelled ${row.cadenceClass}`);
    }
    if (row.cadenceClass === "scheduled-fleet") {
      if (row.scheduledPayers < 2 || row.scheduledCalls < 10 || row.scheduledCalls <= row.burstyCalls) {
        fail(`${row.payee}: scheduled-fleet row does not satisfy the stated rule`);
      }
    }
    counts[row.cadenceClass] += 1;
    scheduledCalls += row.scheduledCalls;
    burstyCalls += row.burstyCalls;
  }
  for (const payee of cohort.payees ?? []) {
    if (!seen.has(String(payee.payee).toLowerCase())) fail(`${payee.payee}: cohort payee is missing from the cadence rows`);
  }
  for (const [key, value] of Object.entries({
    payeesScheduledFleet: counts["scheduled-fleet"],
    payeesScheduled: counts.scheduled,
    payeesBursty: counts.bursty,
    payeesNotMeasured: counts["not-measured"],
    scheduledCallsToCohort: scheduledCalls,
    burstyCallsToCohort: burstyCalls,
  })) {
    if (artifact.summary?.[key] !== value) fail(`summary.${key} is ${artifact.summary?.[key]}, rows say ${value}`);
  }
  const s = artifact.summary ?? {};
  if (s.scheduledSenders + s.burstySenders !== s.sendersRead) fail("summary senders do not close (scheduled + bursty != sendersRead)");
  if (s.sendersRead !== artifact.source?.senders) fail("source.senders differs from summary.sendersRead");
  if (!Array.isArray(artifact.wallets) || artifact.wallets.length !== s.sendersRead) fail("wallet rows do not match sendersRead");
  if (s.sendersRead !== 266 || s.scheduledSenders !== 197 || s.burstySenders !== 69) {
    fail(`sender totals are ${s.sendersRead}/${s.scheduledSenders}/${s.burstySenders}, expected 266/197/69`);
  }
  if (s.scheduledTransfers !== 53066 || s.burstyTransfers !== 701) {
    fail(`transfer totals are ${s.scheduledTransfers}/${s.burstyTransfers}, expected 53066/701`);
  }
  const ax1 = rows.find((row) => row.payee === AX1);
  const clash = rows.find((row) => row.payee === CLASH);
  for (const [name, row, price] of [["ax1", ax1, 0.01], ["clashofcoins", clash, 0.02]]) {
    if (!row) fail(`${name} payee row is missing`);
    else {
      if (row.cadenceClass !== "scheduled-fleet") fail(`${name} is ${row.cadenceClass}, expected scheduled-fleet`);
      if (row.scheduledPayers !== 192) fail(`${name} scheduledPayers is ${row.scheduledPayers}, expected 192`);
      if (row.scheduledCalls !== 26352) fail(`${name} scheduledCalls is ${row.scheduledCalls}, expected 26352`);
      if (row.scheduledSinglePriceUsd !== price) fail(`${name} single price is ${row.scheduledSinglePriceUsd}, expected ${price}`);
    }
  }

  const requiredSurfaceTokens = {
    "PayeeCohortPanel.tsx": ["data-payee-cadence-class", "payeeCadenceCell", "payerCadenceDefinitionsSentence", "not as independent customers"],
    "PayeeCadencePanel.tsx": ["data-payee-cadence", "data-payer-cadence-class", "calls, not as independent customers", "payeeCadenceSentence"],
    "PayeeProfileView.tsx": ["PayeeCadencePanel"],
    "[payee]/page.tsx": ["PayeeCadencePanel"],
    "method/page.tsx": ["data-method-payer-cadence", "payerCadenceDefinitionsSentence", "not as independent customers", "payeeCadenceSentence"],
    "MarketSections.tsx": ["data-payer-cadence-class", "payerCadenceSummarySentence", "not as independent customers"],
    "DirectoryIncomeTable.tsx": ["data-directory-income-payer-cadence-definition", "payerCadenceDefinitionsSentence", "not as independent customers"],
  };
  for (const [label, tokens] of Object.entries(requiredSurfaceTokens)) {
    const source = (sources[label] ?? "").replace(/\s+/g, " ");
    if (!source) {
      fail(`surface ${label} is missing from the scan`);
      continue;
    }
    for (const token of tokens) {
      if (!source.includes(token)) fail(`${label} is missing the cadence token ${JSON.stringify(token)}`);
    }
  }
  return problems;
}

function readSurface(rel) {
  const full = join(ROOT, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

function main() {
  const sources = {
    "PayeeCohortPanel.tsx": readSurface("apps/console/src/components/PayeeCohortPanel.tsx"),
    "PayeeCadencePanel.tsx": readSurface("apps/console/src/components/board-site/PayeeCadencePanel.tsx"),
    "PayeeProfileView.tsx": readSurface("apps/console/src/components/board-site/PayeePageView.tsx"),
    "[payee]/page.tsx": readSurface("apps/console/src/app/board-site/p/[payee]/page.tsx"),
    "method/page.tsx": readSurface("apps/console/src/app/board-site/method/page.tsx"),
    "MarketSections.tsx": readSurface("apps/console/src/components/board-site/MarketSections.tsx"),
    "DirectoryIncomeTable.tsx": readSurface("apps/console/src/components/board-site/DirectoryIncomeTable.tsx"),
  };
  const problems = evaluate({ artifact, cohort, sources });
  if (problems.length > 0) {
    console.error(`check-payer-cadence: FAIL (${problems.length})`);
    for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  const ax1 = artifact.payees.find((row) => row.payee === AX1);
  console.log(
    `check-payer-cadence: ok — ${artifact.summary.scheduledSenders} scheduled / ${artifact.summary.burstySenders} bursty of ${artifact.summary.sendersRead} senders; ` +
      `${artifact.summary.scheduledTransfers} scheduled calls; ${artifact.summary.payeesScheduledFleet} scheduled-fleet payees ` +
      `(${ax1.scheduledPayers} wallets / ${ax1.scheduledCalls} calls to ax1); class + calls beside every payee wallet count and in the market definitions`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
