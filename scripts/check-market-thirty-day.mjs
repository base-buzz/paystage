#!/usr/bin/env node
/**
 * #1861 / R820 — no 30-day sum from fewer than 30 consecutive daily counts, from overlapping
 * 7-day windows, or from a scaled distinct-payer number.
 *
 * The guard runs the R820 fixture through the pure decision (`scripts/lib/market-thirty-day.mjs`)
 * and fails unless:
 *
 *   1. the held series — 14 daily rows over 20 days (2026-11-30..2026-12-20), 11 consecutive-day
 *      pairs, each a 7-day window — is refused with the R820 reason naming the ×30/7 range
 *      ($1.92M–$4.28M income and 12.19M–22.21M transfers);
 *   2. 30 consecutive daily counts are allowed;
 *   3. 30 consecutive rows that are each a 7-day window are refused as overlapping windows;
 *   4. a scaled distinct-payer number (52,629 distinct in 7 days × 30/7) is refused;
 *   5. the market tab's copy names R820 and its read date, states the 7-day figure with its
 *      capture date is what the data supports, and says no 30-day sum is published.
 *
 * Static, committed bytes only, no network.
 *
 *   node scripts/check-market-thirty-day.mjs        # 0 pass · 1 fail · 2 unreadable
 *   node scripts/check-market-thirty-day.mjs --self-test  # only the fixture cases
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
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
const FILES = {
  fixture: join(ROOT, "apps/console/tests/fixtures/market-thirty-day.json"),
  lib: join(ROOT, "scripts/lib/market-thirty-day.mjs"),
  tsLib: join(ROOT, "apps/console/src/lib/market-thirty-day.ts"),
  panel: join(ROOT, "apps/console/src/components/board-site/MarketTrendPanel.tsx"),
  scriptTest: join(ROOT, "scripts/check-market-thirty-day.test.mjs"),
  consoleTest: join(ROOT, "apps/console/tests/market-thirty-day.test.ts"),
  marketDir: join(ROOT, "apps/console/src/app/market"),
  boardComponents: join(ROOT, "apps/console/src/components/board-site"),
};
const SELF_TEST = process.argv.includes("--self-test");

const failures = [];
const fail = (message) => failures.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const readJson = (path, label) => {
  const text = read(path, label);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
};

const fixture = readJson(FILES.fixture, "the R820 thirty-day fixture");

function datedClaim(spec) {
  return {
    metric: spec.metric,
    rows: consecutiveDailyDates(spec.dates.first, spec.dates.count).map((date) => ({
      date,
      windowDays: spec.windowDays,
    })),
  };
}

function runCase(label, claim, expect, facts = null) {
  const verdict = evaluateThirtyDayClaim(claim);
  const actualCodes = verdict.problems.map((problem) => problem.code).sort().join(",");
  const expectedCodes = [...(expect.reasonCodes ?? [])].sort().join(",");
  if (verdict.allowed !== expect.allowed) {
    fail(`${label}: allowed is ${verdict.allowed}, expected ${expect.allowed}`);
  }
  if (actualCodes !== expectedCodes) {
    fail(`${label}: reason codes are [${actualCodes}], expected [${expectedCodes}]`);
  }
  if (expect.reason !== undefined && verdict.reason !== expect.reason) {
    fail(`${label}: reason is ${JSON.stringify(verdict.reason)}, expected ${JSON.stringify(expect.reason)}`);
  }
  if (expect.allowed === true && verdict.reason !== null) {
    fail(`${label}: allowed claim carries a reason: ${verdict.reason}`);
  }
  if (facts !== null) {
    for (const [key, value] of Object.entries(facts)) {
      if (verdict.facts[key] !== value) {
        fail(`${label}: fact ${key} is ${JSON.stringify(verdict.facts[key])}, expected ${value}`);
      }
    }
  }
  return verdict;
}

if (fixture) {
  if (fixture.source?.id !== R820_SOURCE.id) {
    fail(`fixture source id is ${JSON.stringify(fixture.source?.id)}, expected ${R820_SOURCE.id}`);
  }
  if (fixture.source?.readDate !== R820_SOURCE.readDate) {
    fail(`fixture read date is ${JSON.stringify(fixture.source?.readDate)}, expected ${R820_SOURCE.readDate}`);
  }
  if (fixture.source?.file !== R820_SOURCE.file) {
    fail(`fixture source file is ${JSON.stringify(fixture.source?.file)}, expected ${R820_SOURCE.file}`);
  }

  const held = runCase(
    "the held R820 series",
    fixture.heldSeries.claim,
    fixture.heldSeries.expect,
    fixture.heldSeries.expect.facts,
  );
  if (held.reason !== R820_THIRTY_DAY_REFUSAL) {
    fail(`the held-series refusal does not match R820_THIRTY_DAY_REFUSAL (${JSON.stringify(held.reason)})`);
  }
  if (!held.problems.some((problem) => problem.code === THIRTY_DAY_REFUSAL_CODES.fewerThan30DailyCounts)) {
    fail("the held series is not refused for fewer than 30 consecutive daily counts");
  }
  if (!held.problems.some((problem) => problem.code === THIRTY_DAY_REFUSAL_CODES.overlappingWindows)) {
    fail("the held series is not refused for overlapping 7-day windows");
  }

  runCase(
    "30 consecutive daily counts",
    datedClaim(fixture.allowedThirtyDailyCounts),
    fixture.allowedThirtyDailyCounts.expect,
  );
  runCase(
    "30 consecutive 7-day windows",
    datedClaim(fixture.overlappingThirtySevenDayWindows),
    fixture.overlappingThirtySevenDayWindows.expect,
  );
  runCase(
    "a scaled distinct-payer number",
    fixture.scaledDistinctPayers.claim,
    fixture.scaledDistinctPayers.expect,
  );
}

if (!SELF_TEST) {
  const lib = read(FILES.lib, "the pure thirty-day decision");
  if (lib) {
    if (!/R820/.test(lib)) fail("the pure decision does not name R820");
    if (!/2026-12-22/.test(lib)) fail("the pure decision does not name R820's read date");
    for (const code of Object.values(THIRTY_DAY_REFUSAL_CODES)) {
      if (!new RegExp(`["']${code}["']`).test(lib) && !new RegExp(`\\b${code}\\b`).test(lib)) {
        fail(`the pure decision does not carry the refusal code ${code}`);
      }
    }
  }

  const tsLib = read(FILES.tsLib, "the market 30-day copy helper");
  if (tsLib) {
    if (!/R820/.test(tsLib)) fail("the market copy helper does not name R820");
    if (!/2026-12-22/.test(tsLib)) fail("the market copy helper does not name the read date");
    if (!/export function thirtyDaySupportSentence/.test(tsLib)) {
      fail("the market copy helper has no thirtyDaySupportSentence");
    }
    for (const phrase of [
      "7-day figure with its capture date",
      "30 consecutive daily snapshots",
      "observatory's own 30-day stat",
      "no 30-day sum is published",
    ]) {
      if (!tsLib.includes(phrase)) fail(`the market copy helper does not state: ${phrase}`);
    }
  }

  const panel = read(FILES.panel, "the market trend panel");
  if (panel) {
    if (!/from\s+["']@\/lib\/market-thirty-day["']/.test(panel)) {
      fail("MarketTrendPanel does not import the 30-day copy helper");
    }
    if (!/thirtyDaySupportSentence\(TREND\.asOf\)/.test(panel)) {
      fail("MarketTrendPanel does not render thirtyDaySupportSentence(TREND.asOf)");
    }
    if (!/data-market-window-support/.test(panel)) {
      fail("MarketTrendPanel does not mark the window-support note");
    }
  }

  for (const [path, label] of [
    [FILES.scriptTest, "the offline thirty-day test"],
    [FILES.consoleTest, "the console thirty-day test"],
  ]) {
    if (!existsSync(path)) fail(`${label} is missing at ${path}`);
  }

  // A published 30-day sum, a "30 days" claim, the ×30/7 proxy or a scaled distinct-payer
  // number would turn the refusal back into the figure R820 says is not computable.
  const surfaces = [FILES.tsLib, FILES.panel];
  for (const directory of [FILES.marketDir, FILES.boardComponents]) {
    if (!existsSync(directory)) continue;
    for (const entry of readdirSync(directory, { recursive: true })) {
      const path = join(directory, String(entry));
      if (!existsSync(path) || !statSync(path).isFile()) continue;
      if (![".ts", ".tsx"].includes(extname(path))) continue;
      surfaces.push(path);
    }
  }
  for (const path of surfaces) {
    const text = existsSync(path) ? readFileSync(path, "utf8") : "";
    for (const problem of scanThirtyDayCopy(text)) {
      fail(`${path.slice(ROOT.length + 1)}: ${problem.rule} — ${problem.phrase}`);
    }
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`check-market-thirty-day: ${failure}`);
  console.error(`\ncheck-market-thirty-day: ${failures.length} failure(s)`);
  process.exit(1);
}

console.log(
  `check-market-thirty-day: ok — R820 (read ${R820_SOURCE.readDate}) respected: ` +
    `14 rows / 11 pairs refused, 30 daily counts allowed, overlapping 7-day windows refused, ` +
    `scaled distinct payers refused; market copy states the dated 7-day figure`,
);
