#!/usr/bin/env node
/**
 * #1202's guard: the weekly loop series separates reliability from throughput and never leaves a week blank.
 *
 *   node scripts/check-loop-series.mjs [--as-of YYYY-MM-DD] [--series <dir>]
 *
 * Static, committed bytes only, no network or database. It fails when:
 *  - a week has no entry (a hole between seriesStart and the as-of date, or a gap between two weeks);
 *  - a weekly record is missing days-with-a-closure, closures/day, open/available rows, merges beside
 *    closures, or the comparison that states whether throughput doubled and by how much;
 *  - a figure does not re-derive from the week's counts (closures/day, reliability %, ratio, change %);
 *  - the JSONL series of record and the JSON projection disagree;
 *  - the series gets a target it does not have: a target/doubling quota in the not-a-target sentence.
 *
 * `--as-of` defaults to the series' own `measuredThrough`, so this check is deterministic; pass a date to
 * assert that every week through that date has an entry (the generator's `--check` does the same).
 *
 * Exit 0 pass · 1 a defect · 2 unreadable input.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DATE_RE,
  NOT_A_TARGET_SENTENCE,
  SCHEMA,
  dateMs,
  missingWeeks,
  parseJsonl,
  seriesProblems,
} from "./lib/loop-series.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : null;
};
const asOfFlag = value("--as-of");
const dirFlag = value("--series");
const SERIES_DIR = resolve(dirFlag ?? join(ROOT, "apps/console/src/lib"));
const JSONL_PATH = join(SERIES_DIR, "loop-series.generated.jsonl");
const JSON_PATH = join(SERIES_DIR, "loop-series.generated.json");
const LIB_PATH = join(SERIES_DIR, "loop-series.ts");
const PAGE_PATH = resolve(ROOT, "apps/console/src/app/loop/page.tsx");
const PANEL_PATH = resolve(ROOT, "apps/console/src/components/LoopSeriesPanel.tsx");

const failures = [];
const fail = (message) => failures.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};

if (asOfFlag !== null && dateMs(asOfFlag) === null) {
  console.error(`check-loop-series: --as-of ${JSON.stringify(asOfFlag)} is not a YYYY-MM-DD date`);
  process.exit(2);
}

const jsonlText = read(JSONL_PATH, "the committed JSONL series");
const jsonText = read(JSON_PATH, "the committed JSON projection");
let record = null;
let rows = [];
if (jsonText) {
  try {
    record = JSON.parse(jsonText);
  } catch (error) {
    fail(`the JSON projection is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}
if (jsonlText) {
  try {
    rows = parseJsonl(jsonlText);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

if (record) {
  for (const problem of seriesProblems(record)) fail(problem);
  if (record.schema !== SCHEMA) fail(`projection schema is ${JSON.stringify(record.schema)}, expected ${SCHEMA}`);
  if (JSON.stringify(rows) !== JSON.stringify(record.weeks)) {
    fail("the JSONL series of record and the JSON projection's weeks disagree");
  }
  const missing = missingWeeks(record, asOfFlag || record.measuredThrough);
  for (const gap of missing) fail(`week ${gap.weekStart}..${gap.weekEnd} has no entry — ${gap.reason}`);
  if (record.notATarget !== NOT_A_TARGET_SENTENCE) {
    fail("the series does not carry the sentence saying it reports rather than sets a target");
  }
  if (/\b(target|quota)\b/i.test(String(record.notATarget ?? "")) && !/does not set a doubling target/i.test(String(record.notATarget ?? ""))) {
    fail("the not-a-target sentence reads like a target/quota");
  }
  const latest = Array.isArray(record.weeks) ? record.weeks[record.weeks.length - 1] : null;
  if (!latest) fail("the series has no weeks");
  else {
    for (const field of ["daysWithClosure", "closuresPerDay", "openRows", "availableRows", "merges"]) {
      const present =
        field === "daysWithClosure"
          ? typeof latest.reliability?.daysWithClosure === "number"
          : field === "closuresPerDay"
            ? typeof latest.throughput?.closuresPerDay === "number"
            : field === "openRows" || field === "availableRows"
              ? typeof latest.queue?.[field] === "number"
              : latest.merges === undefined
                ? false
                : true;
      if (!present) fail(`the latest weekly record does not carry ${field}`);
    }
    if (typeof latest.reliability?.daysWithClosure !== "number") fail("the latest weekly record carries no days-with-a-closure (reliability)");
    if (typeof latest.throughput?.closuresPerDay !== "number") fail("the latest weekly record carries no closures/day (throughput)");
    if (typeof latest.queue?.openRows !== "number" || typeof latest.queue?.availableRows !== "number") {
      fail("the latest weekly record does not carry the open and available row counts");
    }
    if (!("merges" in latest)) fail("the latest weekly record does not carry the merge count beside closures");
    if (latest.comparison?.doubled !== true && latest.comparison?.doubled !== false && latest.comparison?.doubled !== null) {
      fail("the latest weekly record does not state whether throughput doubled");
    }
    if (typeof latest.comparison?.statement !== "string" || latest.comparison.statement.length === 0) {
      fail("the latest weekly record carries no statement of whether throughput doubled and by how much");
    }
  }
}

// The read-side surface must exist and use the committed series rather than retyping numbers.
const lib = read(LIB_PATH, "the read-side model");
if (lib) {
  if (!/loop-series\.generated\.json/.test(lib)) fail("the read-side model does not import the committed series");
  if (!/NOT_A_TARGET_SENTENCE/.test(lib)) fail("the read-side model does not export the not-a-target sentence");
}
const panel = read(PANEL_PATH, "the loop series panel");
if (panel) {
  if (!/loop-series/.test(panel)) fail("the loop series panel does not import the read-side model");
  if (!/did not double|doubled/i.test(panel)) fail("the panel does not render the doubling statement");
  if (!/merges|Merged/i.test(panel)) fail("the panel does not render the merge count beside closures");
  if (!/available/i.test(panel) || !/open/i.test(panel)) fail("the panel does not render open and available rows");
}
const page = read(PAGE_PATH, "the loop series page");
if (page) {
  if (!/LoopSeriesPanel/.test(page)) fail("the /loop page does not render LoopSeriesPanel");
  if (!/paystage\.xyz\/loop/.test(page)) fail("the /loop page does not declare its canonical paystage.xyz URL");
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`check-loop-series: ${failure}`);
  console.error(`\ncheck-loop-series: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log(
  `check-loop-series: ${record.weeks.length} week(s) through ${record.measuredThrough}; latest ${record.latest.week}: ` +
    `${record.latest.reliability.daysWithClosure}/${record.latest.window.observedDays} days with a closure, ` +
    `${record.latest.throughput.closuresPerDay} closures/day, ` +
    `${record.latest.comparison.statement} — ${NOT_A_TARGET_SENTENCE}`,
);
process.exit(0);
