import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  NOT_A_TARGET_SENTENCE,
  SCHEMA,
  SOURCE_SCHEMA,
  deriveSeries,
  missingWeeks,
  seriesProblems,
} from "./lib/loop-series.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SERIES_DIR = join(ROOT, "apps/console/src/lib");
const SOURCE_PATH = join(SERIES_DIR, "loop-series.source.json");
const CHECK_SCRIPT = join(ROOT, "scripts/check-loop-series.mjs");
const GEN_SCRIPT = join(ROOT, "scripts/gen-loop-series.mjs");

function runNode(script, args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: process.env });
}

function withTemp(run) {
  const dir = mkdtempSync(join(tmpdir(), "loop-series-"));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const realSource = JSON.parse(readFileSync(SOURCE_PATH, "utf8"));
const realRecord = deriveSeries(realSource);
const clone = (value) => JSON.parse(JSON.stringify(value));

function tinySource({ prior = 10, current = 25 } = {}) {
  return {
    schema: SOURCE_SCHEMA,
    queriedAt: "2026-12-15T00:00:00Z",
    seriesStart: "2026-12-02",
    measuredThrough: "2026-12-15",
    timezone: "UTC",
    basis: {},
    query: null,
    days: [
      ...Array.from({ length: 7 }, (_, i) => ({
        date: `2026-12-${String(2 + i).padStart(2, "0")}`,
        closures: prior,
        merges: prior,
        lanesPushed: prior,
      })),
      ...Array.from({ length: 7 }, (_, i) => ({
        date: `2026-12-${String(9 + i).padStart(2, "0")}`,
        closures: current,
        merges: current,
        lanesPushed: current,
      })),
    ],
    queue: [
      { date: "2026-12-08", openRows: 100, availableRows: 50 },
      { date: "2026-12-15", openRows: 90, availableRows: 40 },
    ],
  };
}

test("the committed series separates reliability from throughput and carries the queue and merge count", () => {
  assert.equal(realRecord.schema, SCHEMA);
  assert.equal(realRecord.weeks.length, 2);
  const [first, second] = realRecord.weeks;
  assert.equal(first.week, "2026-12-02");
  assert.equal(first.reliability.daysWithClosure, 6);
  assert.equal(first.throughput.closures, 121);
  assert.equal(first.throughput.closuresPerDay, 17.29);
  assert.equal(first.queue.openRows, 114);
  assert.equal(first.queue.availableRows, 60);
  assert.equal(first.merges, null, "merges before the loop store are null, never zero");
  assert.match(first.mergeNote, /before 2026-12-07/);
  assert.equal(first.comparison.doubled, null);

  assert.equal(second.week, "2026-12-09");
  assert.equal(second.window.observedDays, 6, "the in-progress week observes six complete days, not seven");
  assert.equal(second.reliability.daysWithClosure, 6);
  assert.equal(second.throughput.closures, 174);
  assert.equal(second.throughput.closuresPerDay, 29);
  assert.equal(second.merges, 172);
  assert.equal(second.lanesPushed, 176);
  assert.equal(second.queue.openRows, 281);
  assert.equal(second.queue.availableRows, 222);
  assert.equal(second.comparison.doubled, false);
  assert.equal(second.comparison.ratio, 1.677);
  assert.equal(second.comparison.changePct, 67.7);
  assert.match(second.comparison.statement, /throughput did not double so far/);
  assert.match(second.comparison.statement, /1\.68× the prior week \(\+67\.7%\)/);
  assert.equal(realRecord.notATarget, NOT_A_TARGET_SENTENCE);
  assert.deepEqual(seriesProblems(realRecord), []);
});

test("a week whose throughput at least doubles says so and by how much", () => {
  const record = deriveSeries(tinySource({ prior: 10, current: 25 }));
  const second = record.weeks[1];
  assert.equal(second.comparison.doubled, true);
  assert.equal(second.comparison.ratio, 2.5);
  assert.equal(second.comparison.changePct, 150);
  assert.match(second.comparison.statement, /throughput doubled — 2\.50× the prior week \(\+150\.0%\)/);
  assert.deepEqual(seriesProblems(record), []);
});

test("a missing week is named by missingWeeks", () => {
  const record = clone(realRecord);
  record.weeks = [record.weeks[0]];
  delete record.latest;
  const missing = missingWeeks(record, "2026-12-14");
  assert.equal(missing.length, 1);
  assert.equal(missing[0].weekStart, "2026-12-09");
  assert.equal(missing[0].weekEnd, "2026-12-15");
});

test("the check fails when a week has no entry", () => {
  withTemp((dir) => {
    for (const name of ["loop-series.generated.jsonl", "loop-series.generated.json", "loop-series.ts"]) {
      cpSync(join(SERIES_DIR, name), join(dir, name));
    }
    const record = JSON.parse(readFileSync(join(dir, "loop-series.generated.json"), "utf8"));
    record.weeks = [record.weeks[0]];
    record.measuredThrough = "2026-12-08";
    record.latest = record.weeks[0];
    writeFileSync(join(dir, "loop-series.generated.json"), `${JSON.stringify(record, null, 2)}\n`);
    writeFileSync(join(dir, "loop-series.generated.jsonl"), `${JSON.stringify(record.weeks[0])}\n`);
    const result = runNode(CHECK_SCRIPT, ["--series", dir, "--as-of", "2026-12-14"]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /2026-12-09\.\.2026-12-15 has no entry/);
  });
});

test("the check passes on the committed series", () => {
  const result = runNode(CHECK_SCRIPT, []);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /throughput did not double/);
  assert.match(result.stdout, /does not set a doubling target/);
});

test("the check refuses a hand-edited arithmetic or doubling claim", () => {
  withTemp((dir) => {
    for (const name of ["loop-series.generated.jsonl", "loop-series.generated.json", "loop-series.ts"]) {
      cpSync(join(SERIES_DIR, name), join(dir, name));
    }
    const record = JSON.parse(readFileSync(join(dir, "loop-series.generated.json"), "utf8"));
    record.weeks[1].comparison.doubled = true;
    record.latest = record.weeks[1];
    writeFileSync(join(dir, "loop-series.generated.json"), `${JSON.stringify(record, null, 2)}\n`);
    writeFileSync(join(dir, "loop-series.generated.jsonl"), `${record.weeks.map((w) => JSON.stringify(w)).join("\n")}\n`);
    const result = runNode(CHECK_SCRIPT, ["--series", dir]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /doubled=true disagrees/);

    const arithmetic = JSON.parse(readFileSync(join(dir, "loop-series.generated.json"), "utf8"));
    arithmetic.weeks[1].comparison.doubled = false;
    arithmetic.weeks[1].throughput.closuresPerDay = 99;
    arithmetic.latest = arithmetic.weeks[1];
    writeFileSync(join(dir, "loop-series.generated.json"), `${JSON.stringify(arithmetic, null, 2)}\n`);
    writeFileSync(join(dir, "loop-series.generated.jsonl"), `${arithmetic.weeks.map((w) => JSON.stringify(w)).join("\n")}\n`);
    const arith = runNode(CHECK_SCRIPT, ["--series", dir]);
    assert.equal(arith.status, 1, arith.stderr);
    assert.match(arith.stderr, /closuresPerDay 99 does not re-derive/);
  });
});

test("the generator re-derives the committed files and refuses drift", () => {
  withTemp((dir) => {
    const generated = runNode(GEN_SCRIPT, ["--source", SOURCE_PATH, "--out-dir", dir]);
    assert.equal(generated.status, 0, generated.stderr);
    const checked = runNode(GEN_SCRIPT, ["--check", "--source", SOURCE_PATH, "--out-dir", dir]);
    assert.equal(checked.status, 0, checked.stderr);
    const record = JSON.parse(readFileSync(join(dir, "loop-series.generated.json"), "utf8"));
    record.weeks[1].throughput.closures = 1;
    writeFileSync(join(dir, "loop-series.generated.json"), `${JSON.stringify(record, null, 2)}\n`);
    const stale = runNode(GEN_SCRIPT, ["--check", "--source", SOURCE_PATH, "--out-dir", dir]);
    assert.equal(stale.status, 1, stale.stderr);
    assert.match(stale.stderr, /does not re-derive|invalid/);
  });
});

test("the source refuses a missing day instead of counting it as zero", () => {
  const source = clone(realSource);
  source.days = source.days.filter((day) => day.date !== "2026-12-10");
  assert.throws(() => deriveSeries(source), /missing day\(s\) 2026-12-10/);
  withTemp((dir) => {
    const path = join(dir, "source.json");
    writeFileSync(path, JSON.stringify(source));
    const result = runNode(GEN_SCRIPT, ["--source", path, "--out-dir", dir]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /missing day\(s\) 2026-12-10/);
  });
});
