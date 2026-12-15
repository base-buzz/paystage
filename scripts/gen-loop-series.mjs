#!/usr/bin/env node
/**
 * Generate the weekly loop series (#1202) from its dated daily source.
 *
 *   node scripts/gen-loop-series.mjs                 # write the JSONL + JSON projection
 *   node scripts/gen-loop-series.mjs --check         # re-derive and fail when the committed files drift
 *   node scripts/gen-loop-series.mjs --source <file> --out-dir <dir>
 *
 * The source (`apps/console/src/lib/loop-series.source.json`) is a dated extract from the store: daily
 * closures, merges and pushed lanes, plus open/available queue snapshots at each window end. Every figure
 * in the published series re-derives from it, so a hand edit to either generated file is red.
 *
 * The output is two committed files, mirroring the per-chain split series:
 *
 *   apps/console/src/lib/loop-series.generated.jsonl  append-only, one line per 7-day UTC window
 *   apps/console/src/lib/loop-series.generated.json   the same weeks + the page/API projection
 *
 * `--check` mirrors the #1202 rule: it exits 1 when the committed series is stale, structurally invalid,
 * or has no entry for a week that should be there. It also fails when the source has a missing day or the
 * published week list leaves a hole.
 *
 * Exit 0 written/verified · 1 drift/invalid · 2 unreadable input.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  SOURCE_SCHEMA,
  deriveSeries,
  missingWeeks,
  parseJsonl,
  serialiseJsonl,
  serialiseProjection,
  seriesProblems,
} from "./lib/loop-series.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : null;
};
const SOURCE_PATH = resolve(value("--source") ?? join(ROOT, "apps/console/src/lib/loop-series.source.json"));
const OUT_DIR = resolve(value("--out-dir") ?? join(ROOT, "apps/console/src/lib"));
const JSONL_PATH = join(OUT_DIR, "loop-series.generated.jsonl");
const JSON_PATH = join(OUT_DIR, "loop-series.generated.json");
const CHECK = args.includes("--check");
const AS_OF = value("--as-of");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

if (!existsSync(SOURCE_PATH)) fail(2, `gen-loop-series: the source ${SOURCE_PATH} is missing`);
let source;
try {
  source = JSON.parse(readFileSync(SOURCE_PATH, "utf8"));
} catch (error) {
  fail(2, `gen-loop-series: the source is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
}
if (source?.schema !== SOURCE_SCHEMA) {
  fail(2, `gen-loop-series: source schema ${JSON.stringify(source?.schema)} is not ${SOURCE_SCHEMA}`);
}

let record;
try {
  record = deriveSeries(source);
} catch (error) {
  fail(2, `gen-loop-series: ${error instanceof Error ? error.message : String(error)}`);
}
const problems = seriesProblems(record);
if (problems.length > 0) fail(1, `gen-loop-series: derived series is invalid:\n  ${problems.join("\n  ")}`);

const jsonlText = serialiseJsonl(record.weeks);
const jsonText = serialiseProjection(record);

if (CHECK) {
  for (const [label, path] of [
    ["JSONL series", JSONL_PATH],
    ["JSON projection", JSON_PATH],
  ]) {
    if (!existsSync(path)) fail(1, `gen-loop-series: the committed ${label} ${path} is missing — run \`node scripts/gen-loop-series.mjs\``);
  }
  const committedJsonl = readFileSync(JSONL_PATH, "utf8");
  const committedJson = readFileSync(JSON_PATH, "utf8");
  let committedRecord;
  try {
    committedRecord = JSON.parse(committedJson);
  } catch (error) {
    fail(1, `gen-loop-series: the committed projection is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
  let committedRows;
  try {
    committedRows = parseJsonl(committedJsonl);
  } catch (error) {
    fail(1, `gen-loop-series: ${error instanceof Error ? error.message : String(error)}`);
  }

  const committedProblems = seriesProblems(committedRecord);
  if (committedProblems.length > 0) {
    console.error("gen-loop-series: the committed series is invalid:");
    for (const problem of committedProblems) console.error(`  ${problem}`);
    process.exit(1);
  }
  if (JSON.stringify(committedRows) !== JSON.stringify(committedRecord.weeks)) {
    console.error("gen-loop-series: the committed JSONL rows are not the projection's weeks");
    process.exit(1);
  }
  if (committedJsonl !== jsonlText) {
    console.error("gen-loop-series: the committed JSONL does not re-derive from the source");
    const committedByWeek = new Map(committedRows.map((row) => [row.window?.start ?? row.week, row]));
    for (const week of record.weeks) {
      const have = committedByWeek.get(week.week);
      if (!have) {
        console.error(`  missing week ${week.window.start}..${week.window.end}`);
        continue;
      }
      if (JSON.stringify(have) !== JSON.stringify(week)) {
        console.error(`  week ${week.week} differs from the source derivation`);
      }
    }
    const extra = committedRows.filter((row) => !record.weeks.some((week) => week.week === (row.window?.start ?? row.week)));
    for (const row of extra) console.error(`  week ${row.week} is in the committed series and not in the source`);
    process.exit(1);
  }
  if (committedJson !== jsonText) {
    console.error("gen-loop-series: the committed projection does not re-derive from the source");
    process.exit(1);
  }
  const missing = missingWeeks(committedRecord, AS_OF || committedRecord.measuredThrough);
  if (missing.length > 0) {
    console.error("gen-loop-series: a week has no entry:");
    for (const gap of missing) console.error(`  ${gap.weekStart}..${gap.weekEnd} — ${gap.reason}`);
    process.exit(1);
  }
  console.log(
    `gen-loop-series: ok — ${committedRecord.weeks.length} week(s) through ${committedRecord.measuredThrough}; ` +
      `latest ${committedRecord.latest.week}: ${committedRecord.latest.throughput.closuresPerDay} closures/day, ` +
      `${committedRecord.latest.reliability.daysWithClosure}/${committedRecord.latest.window.observedDays} days with a closure; ` +
      `${committedRecord.latest.comparison.statement}`,
  );
  process.exit(0);
}

if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(JSONL_PATH, jsonlText);
writeFileSync(JSON_PATH, jsonText);
console.log(
  `gen-loop-series: wrote ${record.weeks.length} week(s) — latest ${record.latest.week}: ` +
    `${record.latest.throughput.closuresPerDay} closures/day, ` +
    `${record.latest.reliability.daysWithClosure}/${record.latest.window.observedDays} days with a closure; ` +
    `${record.latest.comparison.statement}`,
);
