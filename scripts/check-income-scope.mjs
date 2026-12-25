#!/usr/bin/env node
/**
 * #1801 / R730 — an income count for a multi-chain payee set is never labelled Base.
 *
 * The x402 Observatory's 7-day income field is one count per payout address, summed over every chain
 * that address is published on. Its own field name (`incomeOnBase`) reads as the Base chain, and the
 * measurement says it is not: bitrefill's report is 1,644 transfers / $146,430.61 over 8 days against
 * 138 transfers / $16,988.42 measured on Base for the same payee set.
 *
 * This guard reads `apps/console/src/lib/market-income-scope.record.json` and fails when:
 *
 *   1. the record does not name the scope across the shared payee set with a chain count;
 *   2. the report count is below 10× the Base count, so the record no longer shows the case the row
 *      was filed for (or the Base count is missing);
 *   3. the `baseLabelProblem` rule does not refuse a 10× fixture, or refuses an honest 2× one;
 *   4. a chain the set spans has no row, or an unread chain carries a number instead of a reason;
 *   5. `incomeOnBase` appears anywhere as a label for a figure (the source's field name is quoted as a
 *      name in the record, never used as a label).
 *
 *   node scripts/check-income-scope.mjs
 *   node scripts/check-income-scope.mjs --record <file>   # check a fixture record (used by the test)
 *
 * Exit 0 clean · 1 violation · 2 the record is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const recordFlag = process.argv.indexOf("--record");
const RECORD =
  recordFlag >= 0 && process.argv[recordFlag + 1]
    ? resolve(process.argv[recordFlag + 1])
    : join(ROOT, "apps/console/src/lib/market-income-scope.record.json");
const MULTIPLE = 10;

if (!existsSync(RECORD)) {
  console.error(`income-scope: the record is missing at ${RECORD}`);
  process.exit(2);
}

let record;
try {
  record = JSON.parse(readFileSync(RECORD, "utf8"));
} catch (error) {
  console.error(`income-scope: the record is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const problems = [];
const fail = (message) => problems.push(message);

/** The same rule the page renders: a report count at 10× the Base count or more may not say Base. */
function baseLabelProblem(reported, base, multiple = MULTIPLE) {
  if (!Number.isFinite(reported) || !Number.isFinite(base)) return "non-finite count";
  if (base <= 0) return `Base count ${base} is not a denominator`;
  if (reported >= base * multiple) return `${reported} >= ${multiple}x ${base}`;
  return null;
}

const report = record?.providerReport ?? {};
const chains = Array.isArray(record?.perChain) ? record.perChain : [];
const base = chains.find((row) => row?.chain === "eip155:8453");

// 1. The scope label and its chain count.
const distinctChains = new Set(chains.map((row) => row?.chain));
if (record?.scope?.label !== "across the shared payee set") {
  fail(`the scope label is "${record?.scope?.label}", not "across the shared payee set"`);
}
if (distinctChains.size < 2) fail(`the record spans ${distinctChains.size} chain(s) — a single-chain set does not need this label`);

// 2. The committed case is the multi-chain one: the report count is 10× the Base count or more.
if (!base) fail("the record has no Base-chain row");
else if (typeof base.transfers7d !== "number") fail("the Base-chain row carries no measured transfer count");
else {
  const refusal = baseLabelProblem(report.transfers7d, base.transfers7d);
  if (refusal === null) {
    fail(
      `the report count ${report.transfers7d} is under ${MULTIPLE}x the Base count ${base.transfers7d} — ` +
        `the record no longer shows the case the row was filed for`,
    );
  }
  if (typeof base.income7dUsd !== "number") fail("the Base-chain row carries no measured income");
  if (!(report.income7dUsd > base.income7dUsd)) fail("the report income is not above the Base-chain income");
}

// 3. The rule's two sides: a 10× fixture is refused, an honest 2× one is not.
if (baseLabelProblem(1000, 100) === null) fail("a 10x fixture was not refused the Base label");
if (baseLabelProblem(200, 100) !== null) fail("a 2x fixture was refused the Base label, which is too strict");
if (baseLabelProblem(1000, 0) === null) fail("a zero Base count was accepted as a denominator");

// 4. Every chain row states its status, and unread is a reason, not a number.
for (const row of chains) {
  const name = row?.chainName ?? row?.chain ?? "?";
  if (!["measured", "measured-count-only", "partial", "unread"].includes(row?.status)) {
    fail(`${name}: status "${row?.status}" is not one of measured / measured-count-only / partial / unread`);
  }
  if (row?.status === "unread") {
    if (row.transfers7d !== null || row.income7dUsd !== null) fail(`${name}: unread but carries a number`);
    if (typeof row.note !== "string" || row.note.trim() === "") fail(`${name}: unread with no reason`);
  }
  if (row?.status === "measured" && typeof row.transfers7d !== "number") fail(`${name}: measured but has no transfer count`);
}

// 5. The source field name is quoted as a name, never used as a label.
const sourceName = report.reportedFieldName;
if (sourceName !== "incomeOnBase") fail(`the source field name is "${sourceName}", not incomeOnBase`);
const labelHits = JSON.stringify(record)
  .split("incomeOnBase")
  .length - 1;
if (labelHits > 1) fail(`incomeOnBase appears ${labelHits} times — it is only the quoted source field name`);

if (problems.length > 0) {
  console.error(`income-scope: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  · ${problem}`);
  process.exit(1);
}

console.log(
  `income-scope: the count is across the shared payee set (${distinctChains.size} chains); ` +
    `report ${report.transfers7d} vs Base ${base.transfers7d} (${(report.transfers7d / base.transfers7d).toFixed(1)}x) refuses the Base label.`,
);
