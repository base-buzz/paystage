#!/usr/bin/env node
/**
 * **The facilitator split is a 20-address pool, and no facilitator figure is one address's share (#1961 / R870).**
 *
 * Reads `apps/console/src/lib/facilitator-split.record.json` (or `--record <file>` for a fixture)
 * and fails when:
 *
 *   1. the record no longer describes the 20-address pool split: 99.5% of transfers / 67.2% of value,
 *      the residual 74 addresses carrying 32.8% of value, 67 self-settled transfers carrying 31.6%,
 *      101 of 407 payees with more than one settler;
 *   2. the arithmetic does not re-derive (addresses, transfers, USDC, recorded shares);
 *   3. any facilitator metric fails to name **count** or **value**;
 *   4. any facilitator figure is **one address's share** — an address-scoped metric, an address
 *      count of 1, or a pool share at or below one pool address's maximum (5.1%);
 *   5. the board's facilitator panel does not render the committed split (checked on the committed
 *      path only).
 *
 *   node scripts/check-facilitator-split.mjs
 *   node scripts/check-facilitator-split.mjs --record <file>   # check a fixture (used by the test)
 *
 * Exit 0 clean · 1 violation · 2 the record is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const recordFlag = process.argv.indexOf("--record");
const customRecord = recordFlag >= 0 && process.argv[recordFlag + 1];
const RECORD = customRecord
  ? resolve(process.argv[recordFlag + 1])
  : join(ROOT, "apps/console/src/lib/facilitator-split.record.json");

if (!existsSync(RECORD)) {
  console.error(`facilitator-split: the record is missing at ${RECORD}`);
  process.exit(2);
}

let record;
try {
  record = JSON.parse(readFileSync(RECORD, "utf8"));
} catch (error) {
  console.error(`facilitator-split: the record is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const problems = [];
const fail = (message) => problems.push(message);

const isCount = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isUsd = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const approx = (a, b, tolerance = 0.011) => Math.abs(a - b) <= tolerance;
const pct = (value) => `${Number(value).toFixed(1)}%`;

/** One facilitator figure: it must name count or value and be a pool figure, never one address's share. */
export function facilitatorFigureProblems(metric, committed = record) {
  const issues = [];
  const id = metric?.id ?? "(unnamed)";
  if (!metric || typeof metric !== "object") return [`metric ${id} is not an object`];
  if (metric.dimension !== "count" && metric.dimension !== "value") {
    issues.push(`metric ${id} does not name count or value`);
  } else if (typeof metric.label !== "string" || !metric.label.toLowerCase().includes(`by ${metric.dimension}`)) {
    issues.push(`metric ${id} label must name its basis as "by ${metric.dimension}"`);
  }
  const addressScoped =
    (typeof metric.address === "string" && metric.address.trim() !== "") ||
    metric.scope === "address" ||
    metric.addresses === 1;
  if (addressScoped) {
    issues.push(`metric ${id} is one address's share, not the facilitator pool`);
  }
  if (metric.group === "pool") {
    if (typeof metric.addresses === "number" && metric.addresses !== committed.pool.addresses) {
      issues.push(
        `metric ${id} carries ${metric.addresses} address(es), not the ${committed.pool.addresses}-address pool`,
      );
    }
    if (typeof metric.sharePct === "number" && metric.sharePct <= committed.pool.maxSingleAddressSharePct) {
      issues.push(
        `metric ${id} is ${pct(metric.sharePct)}, at or below one pool address's maximum ` +
          `${pct(committed.pool.maxSingleAddressSharePct)} — one address's share, not the pool's`,
      );
    }
  }
  return issues;
}

// 1. Shape, dates and source provenance.
if (record?.schema !== "paystage-facilitator-split/v1") fail("schema is not paystage-facilitator-split/v1");
if (typeof record?.recordedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(record.recordedOn)) {
  fail("recordedOn is not a YYYY-MM-DD date");
}
if (typeof record?.measuredAt !== "string" || Number.isNaN(Date.parse(record.measuredAt))) {
  fail("measuredAt is not an ISO timestamp");
}
const logs = record?.sources?.logs;
if (!logs || typeof logs.path !== "string" || !logs.path) fail("sources.logs.path is missing");
else if (typeof logs.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(logs.sha256)) fail("sources.logs.sha256 is not a sha256");
if (typeof record?.sources?.research !== "string" || !/r870/.test(record.sources.research)) {
  fail("sources.research does not name the R870 finding");
}

const totals = record?.totals ?? {};
const pool = record?.pool ?? {};
const residual = record?.residual ?? {};
const self = record?.selfSettled ?? {};
const payees = record?.payees ?? {};

// 2. The committed measurement: a 20-address pool, not one address.
if (pool.addresses !== 20) fail(`the committed split names ${pool.addresses} pool addresses, not 20`);
if (typeof pool.label !== "string" || !/pool/i.test(pool.label)) fail("pool.label does not call the settler a pool");
if (!isCount(residual.addresses) || residual.addresses < 1) fail("residual.addresses is not a positive count");
if (isCount(totals.settlementAddresses) && isCount(pool.addresses) && isCount(residual.addresses)) {
  if (pool.addresses + residual.addresses !== totals.settlementAddresses) {
    fail(`pool ${pool.addresses} + residual ${residual.addresses} addresses ≠ ${totals.settlementAddresses}`);
  }
}
if (isCount(totals.transfers) && isCount(pool.transfers) && isCount(residual.transfers)) {
  if (pool.transfers + residual.transfers !== totals.transfers) {
    fail(`pool ${pool.transfers} + residual ${residual.transfers} transfers ≠ ${totals.transfers}`);
  }
}
if (isUsd(totals.usdc) && isUsd(pool.usdc) && isUsd(residual.usdc)) {
  if (!approx(pool.usdc + residual.usdc, totals.usdc)) {
    fail(`pool ${pool.usdc} + residual ${residual.usdc} USDC ≠ ${totals.usdc}`);
  }
} else fail("totals.usdc, pool.usdc or residual.usdc is not a number");
if (!isCount(self.transfers) || !isUsd(self.usdc)) fail("selfSettled is missing a count or value");
else if (isCount(residual.transfers) && isUsd(residual.usdc)) {
  if (self.transfers > residual.transfers) fail("self-settled transfers exceed the residual transfers");
  if (self.usdc > residual.usdc + 0.011) fail("self-settled value exceeds the residual value");
}
if (record?.poolSettlerEqualsPayer !== 0) fail("poolSettlerEqualsPayer must be 0");
if (pool.transfers !== 53514 || pool.shareOfTransfersPct !== 99.5) {
  fail(`the pool is ${pool.transfers} transfers / ${pool.shareOfTransfersPct}% by count, not 53,514 / 99.5%`);
}
if (pool.usdc !== 811.51 || pool.shareOfUsdcPct !== 67.2) {
  fail(`the pool is $${pool.usdc} / ${pool.shareOfUsdcPct}% by value, not $811.51 / 67.2%`);
}
if (residual.transfers !== 253 || residual.shareOfUsdcPct !== 32.8) {
  fail(`the residual is ${residual.transfers} transfers / ${residual.shareOfUsdcPct}% by value, not 253 / 32.8%`);
}
if (self.transfers !== 67 || self.shareOfUsdcPct !== 31.6) {
  fail(`self-settled is ${self.transfers} transfers / ${self.shareOfUsdcPct}% by value, not 67 / 31.6%`);
}
if (payees.total !== 407 || payees.withMoreThanOneSettler !== 101) {
  fail(`payees are ${payees.withMoreThanOneSettler} of ${payees.total} multi-settler, not 101 of 407`);
}
if (typeof payees.rule !== "string" || !/sums?.*settlers?/i.test(payees.rule) || !/never one/i.test(payees.rule)) {
  fail("payees.rule does not state that per-payee attribution sums across settlers and is never one settler's share");
}
if (typeof record?.attributionRule !== "string" || !/never one address/i.test(record.attributionRule)) {
  fail("attributionRule does not say a facilitator share is never one address's share");
}
if (!Array.isArray(payees.largest) || payees.largest.length < 2) fail("payees.largest is missing the two biggest payees");
else {
  for (const row of payees.largest) {
    if (!/^0x[0-9a-f]{40}$/i.test(row?.payee ?? "")) fail(`a largest payee has no full address: ${row?.label ?? "?"}`);
    if (!isCount(row?.transfers) || !isCount(row?.settlers) || row.settlers < 1) {
      fail(`largest payee ${row?.label ?? "?"} has no transfer/settler count`);
    } else if (row.settlers > pool.addresses) {
      fail(`largest payee ${row.label} names ${row.settlers} settlers, more than the ${pool.addresses}-address pool`);
    }
  }
}

// 3. Shares re-derive from the counts and values.
const shareChecks = [
  ["pool count", pool.shareOfTransfersPct, pool.transfers, totals.transfers],
  ["pool value", pool.shareOfUsdcPct, pool.usdc, totals.usdc],
  ["residual count", residual.shareOfTransfersPct, residual.transfers, totals.transfers],
  ["residual value", residual.shareOfUsdcPct, residual.usdc, totals.usdc],
  ["self-settled count", self.shareOfTransfersPct, self.transfers, totals.transfers],
  ["self-settled value", self.shareOfUsdcPct, self.usdc, totals.usdc],
];
for (const [name, stored, part, whole] of shareChecks) {
  if (typeof stored !== "number" || !Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) {
    fail(`${name} share is not a number with a positive denominator`);
    continue;
  }
  const expected = (part / whole) * 100;
  if (Math.abs(stored - expected) > 0.07) {
    fail(`${name} share ${stored}% does not re-derive from ${part}/${whole} (${expected.toFixed(2)}%)`);
  }
}

// 4. Every facilitator metric names count or value and is never one address's share.
if (!Array.isArray(record?.metrics) || record.metrics.length === 0) {
  fail("metrics is missing — every facilitator metric must name count or value");
} else {
  const seen = new Set();
  for (const metric of record.metrics) {
    for (const issue of facilitatorFigureProblems(metric, record)) fail(issue);
    if (metric?.group && metric?.dimension) seen.add(`${metric.group}.${metric.dimension}`);
  }
  for (const key of ["pool.count", "pool.value", "residual.count", "residual.value", "selfSettled.count", "selfSettled.value"]) {
    if (!seen.has(key)) fail(`the record has no ${key} metric`);
  }
}

// 5. The board panel must render the committed split and the shared metric formatter.
if (!customRecord) {
  const panelPath = join(ROOT, "apps/console/src/components/FacilitatorSettlingPanel.tsx");
  if (!existsSync(panelPath)) fail("the facilitator panel is missing");
  else {
    const panel = readFileSync(panelPath, "utf8");
    if (!panel.includes("@/lib/facilitator-split")) fail("FacilitatorSettlingPanel does not import the facilitator-split module");
    if (!panel.includes("data-facilitator-split")) fail("FacilitatorSettlingPanel does not render data-facilitator-split");
    if (!panel.includes("formatFacilitatorMetric")) fail("FacilitatorSettlingPanel does not use the metric formatter that names count or value");
  }
  const methodPath = join(ROOT, "apps/console/src/app/board/method/page.tsx");
  if (existsSync(methodPath)) {
    const method = readFileSync(methodPath, "utf8");
    if (!method.includes("facilitatorSplitHeadline")) fail("the board method page does not print the pool split statement");
  }
}

if (problems.length > 0) {
  console.error(`facilitator-split: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  · ${problem}`);
  process.exit(1);
}

console.log(
  `facilitator-split: a ${pool.addresses}-address pool settles ${pool.transfers} transfers ` +
    `(${pool.shareOfTransfersPct}% by count) and $${pool.usdc} (${pool.shareOfUsdcPct}% by value); ` +
    `residual ${residual.addresses} addresses carry ${residual.shareOfUsdcPct}% of value with ` +
    `${self.transfers} self-settled transfers (${self.shareOfUsdcPct}%); ${payees.withMoreThanOneSettler} of ` +
    `${payees.total} payees have >1 settler; every metric names count or value; no figure is one address's share.`,
);
