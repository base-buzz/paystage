/**
 * Fixtures for #1861 / R820 — the 30-day sum guard.
 *
 * The held series is 14 daily rows over 20 days (11 consecutive-day pairs), each a 7-day
 * window: refused, with the R820 reason. Thirty consecutive daily counts are allowed; 30
 * consecutive 7-day windows are refused as overlapping; a scaled distinct-payer number is
 * refused. Copy that says "the series has 30 days", an unnegated 30-day sum, ×30/7 or a
 * scaled 52,629 is red.
 *
 *   node --test scripts/check-market-thirty-day.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  R820_SOURCE,
  R820_THIRTY_DAY_REFUSAL,
  THIRTY_DAY_REFUSAL_CODES,
  consecutiveDailyDates,
  evaluateThirtyDayClaim,
  scanThirtyDayCopy,
} from "./lib/market-thirty-day.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixture = JSON.parse(
  readFileSync(join(ROOT, "apps/console/tests/fixtures/market-thirty-day.json"), "utf8"),
);

function datedClaim(spec) {
  return {
    metric: spec.metric,
    rows: consecutiveDailyDates(spec.dates.first, spec.dates.count).map((date) => ({
      date,
      windowDays: spec.windowDays,
    })),
  };
}

test("the R820 fixture names its source and read date", () => {
  assert.equal(fixture.source.id, "R820");
  assert.equal(fixture.source.readDate, "2026-12-22");
  assert.equal(R820_SOURCE.id, "R820");
  assert.equal(R820_SOURCE.readDate, "2026-12-22");
  assert.equal(R820_SOURCE.file, "docs/research/r820-thirty-day-sum-not-computable.md");
});

test("14 daily rows over 20 days with 11 consecutive-day pairs are refused with the R820 reason", () => {
  const { claim, expect } = fixture.heldSeries;
  const verdict = evaluateThirtyDayClaim(claim);
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.reason, R820_THIRTY_DAY_REFUSAL);
  assert.equal(verdict.reason, expect.reason);
  assert.deepEqual(
    verdict.problems.map((problem) => problem.code),
    [THIRTY_DAY_REFUSAL_CODES.fewerThan30DailyCounts, THIRTY_DAY_REFUSAL_CODES.overlappingWindows],
  );
  assert.equal(verdict.facts.dailyRows, 14);
  assert.equal(verdict.facts.firstDate, "2026-11-30");
  assert.equal(verdict.facts.lastDate, "2026-12-20");
  assert.equal(verdict.facts.spanDays, 20);
  assert.equal(verdict.facts.consecutiveDayPairs, 11);
  assert.equal(verdict.facts.longestConsecutiveRun, 7);
  assert.match(verdict.reason, /needs 30 consecutive daily counts/);
  assert.match(verdict.reason, /14 daily rows, 7-day windows, 11 consecutive-day pairs/);
  assert.match(verdict.reason, /\$1\.92M–\$4\.28M income and 12\.19M–22\.21M transfers/);
});

test("30 consecutive daily counts are allowed", () => {
  const verdict = evaluateThirtyDayClaim(datedClaim(fixture.allowedThirtyDailyCounts));
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.reason, null);
  assert.deepEqual(verdict.problems, []);
  assert.equal(verdict.facts.dailyRows, 30);
  assert.equal(verdict.facts.consecutiveDayPairs, 29);
  assert.equal(verdict.facts.longestConsecutiveRun, 30);
});

test("30 consecutive 7-day windows are refused as overlapping windows", () => {
  const verdict = evaluateThirtyDayClaim(datedClaim(fixture.overlappingThirtySevenDayWindows));
  assert.equal(verdict.allowed, false);
  assert.deepEqual(
    verdict.problems.map((problem) => problem.code),
    [THIRTY_DAY_REFUSAL_CODES.overlappingWindows],
  );
  assert.match(verdict.reason, /consecutive windows overlap/);
});

test("a scaled distinct-payer number is refused", () => {
  const { claim, expect } = fixture.scaledDistinctPayers;
  const verdict = evaluateThirtyDayClaim(claim);
  assert.equal(verdict.allowed, false);
  assert.deepEqual(
    verdict.problems.map((problem) => problem.code),
    [THIRTY_DAY_REFUSAL_CODES.scaledDistinctPayers],
  );
  assert.equal(verdict.reason, expect.reason);
  assert.match(verdict.reason, /52,629 distinct in 7 days × 30\/7 is not a 30-day distinct count \(overlap unknown\)/);
});

test("fewer than 30 consecutive days with a gap is refused even with 30 rows", () => {
  const dates = consecutiveDailyDates("2026-12-01", 20).concat(consecutiveDailyDates("2026-12-22", 10));
  const verdict = evaluateThirtyDayClaim({
    metric: "income",
    rows: dates.map((date) => ({ date, windowDays: 1 })),
  });
  assert.equal(verdict.facts.dailyRows, 30);
  assert.equal(verdict.facts.longestConsecutiveRun, 20);
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.problems[0].code, THIRTY_DAY_REFUSAL_CODES.fewerThan30DailyCounts);
});

test("copy that publishes a 30-day sum, the ×30/7 proxy or a scaled distinct count is red", () => {
  const bad = "The series has 30 days, so the 30-day sum is $4.28M. Take the 7-day figure ×30/7. 52,629 distinct in 7 days scales to 30 days.";
  const rules = scanThirtyDayCopy(bad).map((problem) => problem.rule);
  assert.ok(rules.includes("series-claimed-to-have-30-days"));
  assert.ok(rules.includes("thirty-day-sum-without-refusal"));
  assert.ok(rules.includes("x30-over-7-proxy-in-copy"));
  assert.ok(rules.includes("scaled-distinct-payers-in-copy"));
});

test("copy that negates the sum or states the 30-day requirement is allowed", () => {
  const good =
    "The 7-day figure with its capture date (2026-12-14) is what the data supports. " +
    "A 30-day headline needs 30 consecutive daily snapshots or the observatory's own 30-day stat; " +
    "no 30-day sum is published (R820, read 2026-12-22 NZDT).";
  assert.deepEqual(scanThirtyDayCopy(good), []);
});
