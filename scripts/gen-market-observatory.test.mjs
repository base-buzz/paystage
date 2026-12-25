/**
 * #579/#581: the observatory snapshot's arithmetic and its guard.
 *
 * These fixtures use the committed row itself, not a paraphrase of it, so the numbers the page publishes are the
 * numbers in the bytes. The negative case is the defect the row was filed for — a counted total equal to the naive
 * one — and it must exit 10, not render.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_RESIDUAL_USD,
  MEDIAN_UNKNOWN_REASON,
  OBSERVATORY_WINDOW_SECONDS,
  deriveObservatory,
  latestRowLine,
  rowProblems,
} from "./lib/market-observatory.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "apps/console/src/lib/market-observatory.source.json");
const SCRIPT = join(ROOT, "scripts/gen-market-observatory.mjs");

/**
 * The committed copy is a JSONL **series** (#618), so the fixture reads its last line — the same row the generator treats as today. Parsing the whole file as one
 * JSON object was right when it held one row and is the sort of fixture that goes red for a reason unrelated to what it asserts.
 */
const lines = readFileSync(SOURCE, "utf8").trim().split("\n").filter(Boolean);
const row = JSON.parse(lines[lines.length - 1]);
const snapshot = deriveObservatory(row);

/**
 * These assertions are derived from the committed row, not hard-coded.
 *
 * The first version pinned yesterday's numbers (504,496 / 861,345,086 / 3,791) and went red the moment the daily collector advanced — a test that has to be
 * edited every time the data moves is a test that measures the calendar. The properties being asserted are structural: counted is never the naive sum, the
 * arithmetic closes, and the shares are the counts over the providers in the same row.
 */
test("the excluded total is real: counted is not the naive sum", () => {
  assert.notEqual(row.income7dCounted, row.income7dNaive);
  assert.ok(row.income7dCounted > 0 && row.income7dCounted < row.income7dNaive);
  assert.ok(Array.isArray(row.excludedProviders) && row.excludedProviders.length > 0, "the row must name what it excluded");
});

test("counted + excluded + residual = naive, and the residual is published, not rounded away", () => {
  const residual = row.income7dNaive - row.income7dCounted - row.excludedProviders[0].income7dUsd;
  /**
   * **The identity holds once the recorded rounding is counted (2026-12-04).** The capture publishes whole dollars and `income7dCounted` is a sum of
   * per-provider values each rounded on its own, so `naive - counted - excluded` can land a dollar off on a $944M total. That dollar is arithmetic, not
   * a gap in the market: it is carried in `roundingUsd` and the residual itself stays what the subtraction says. **Zeroing it without recording it
   * would be the rounding-away this test was written to forbid.**
   */
  assert.equal(snapshot.income7dUsd.unattributedUsd + snapshot.income7dUsd.roundingUsd, residual);
  assert.ok(Math.abs(snapshot.income7dUsd.roundingUsd) <= 1, "rounding may not exceed a dollar");
  assert.equal(
    snapshot.income7dUsd.countedUsd + snapshot.income7dUsd.excludedUsd + snapshot.income7dUsd.unattributedUsd + snapshot.income7dUsd.roundingUsd,
    snapshot.income7dUsd.naiveUsd,
  );
  assert.ok(Math.abs(residual) <= MAX_RESIDUAL_USD, `residual ${residual} exceeds the stated $${MAX_RESIDUAL_USD} tolerance`);
  /**
   * A zero residual needs no explanation; a non-zero one must be published with its cause. Yesterday's row left $1 unattributed and said "unknown";
   * today's row closes, so asserting "unknown" unconditionally tested yesterday's data rather than the rule.
   */
  if (residual !== 0) assert.match(String(snapshot.income7dUsd.residualReason), /unknown|rounding|excluded/i, "a residual must carry a reason");
  else assert.equal(snapshot.income7dUsd.residualReason, null);
});

test("the shares are derived from the counts the row carries", () => {
  assert.equal(snapshot.providers, row.providers);
  assert.equal(snapshot.withTransfer, row.withTransfer);
  const share = row.withTransfer / row.providers;
  assert.equal((snapshot.withTransferShare * 100).toFixed(1), (share * 100).toFixed(1));
  assert.equal((snapshot.top10Share * 100).toFixed(1), (row.concentration.top10Share * 100).toFixed(1));
});

test("the median is not in the data and is published as unknown with a reason", () => {
  assert.equal(snapshot.median.value, null);
  assert.equal(snapshot.median.reason, MEDIAN_UNKNOWN_REASON);
  assert.match(MEDIAN_UNKNOWN_REASON, /not a percentile/);
});

test("the row validates as committed", () => {
  assert.deepEqual(rowProblems(row), []);
});

test("negative: a counted total equal to the naive total fails the row guard", () => {
  const doctored = structuredClone(row);
  doctored.income7dCounted = doctored.income7dNaive;
  const problems = rowProblems(doctored);
  assert.ok(
    problems.some((problem) => /income7dCounted equals income7dNaive/.test(problem)),
    `expected the naive-total guard to fire, got: ${problems.join("; ")}`,
  );
});

test("negative: a residual wider than the stated tolerance fails the guard", () => {
  const doctored = structuredClone(row);
  doctored.income7dNaive += 10;
  const problems = rowProblems(doctored);
  assert.ok(
    problems.some((problem) => /away from naive/.test(problem)),
    `expected the widened-gap guard to fire, got: ${problems.join("; ")}`,
  );
});

test("negative: --check exits 10 on a row whose counted total equals the naive total", () => {
  const dir = mkdtempSync(join(tmpdir(), "market-observatory-"));
  try {
    const doctored = structuredClone(row);
    doctored.income7dCounted = doctored.income7dNaive;
    const bad = join(dir, "bad.jsonl");
    writeFileSync(bad, `${JSON.stringify(doctored)}\n`);

    const result = spawnSync(process.execPath, [SCRIPT, "--check"], {
      env: { ...process.env, PAYSTAGE_MARKET_SERIES: bad },
      encoding: "utf8",
    });
    assert.equal(result.status, 10, `expected exit 10, got ${result.status}: ${result.stderr}`);
    assert.match(result.stderr, /income7dCounted equals income7dNaive/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check passes on the committed source row", () => {
  const result = spawnSync(process.execPath, [SCRIPT, "--check"], {
    env: { ...process.env, PAYSTAGE_MARKET_SERIES: SOURCE },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
});

test("latestRowLine picks the newest row of an append-only series, not the whole file", () => {
  const first = JSON.stringify({ at: "2026-11-30" });
  const second = JSON.stringify({ at: "2026-12-01" });
  assert.equal(latestRowLine(`${first}\n${second}\n`), second);
  assert.equal(latestRowLine(`${first}\n${second}`), second);
  assert.equal(latestRowLine(first), first);
  assert.equal(latestRowLine(`${first}\n\n`), first);
  assert.equal(latestRowLine(""), "");
  assert.equal(latestRowLine(undefined), "");
});

test("#727: the population may move within the daily tolerance, nothing else may", async () => {
  const { populationStep } = await import("./lib/market-observatory.mjs");
  const base = { at: "2026-12-03", providers: 5048, income7dCounted: 664269, transfers7d: 4446600 };
  assert.equal(populationStep(base, { ...base, providers: 5110 }).ok, true, "a provider move inside 200 is the daily movement, not drift");
  assert.equal(populationStep(base, { ...base, providers: 5600 }).ok, false, "a move over 200 is drift");
  assert.equal(populationStep(base, { ...base, income7dCounted: 1 }).ok, false, "the counted figure may not differ at all");
  assert.equal(populationStep(base, { ...base, transfers7d: 1 }).ok, false, "transfers may not differ at all");
  assert.equal(populationStep(base, { ...base, at: "2026-12-02" }).ok, false, "a different day is not a population movement");
});

test("#726: every line without a stored input carries an unreproducible reason, and no verified line is labelled", () => {
  const rows = readFileSync(SOURCE, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  for (const candidate of rows) {
    if (candidate.snapshot) {
      assert.equal(candidate.unreproducible, undefined, `${candidate.at} re-derives, so it must not be labelled unreproducible`);
    } else {
      assert.match(
        String(candidate.unreproducible?.reason ?? ""),
        /no stored input/,
        `${candidate.at} has no snapshot and must say why it cannot be re-derived`,
      );
    }
  }
});

test("negative: a row with no snapshot and no marker fails the check", () => {
  const dir = mkdtempSync(join(tmpdir(), "market-observatory-nomarker-"));
  try {
    const bare = structuredClone(row);
    delete bare.snapshot;
    delete bare.unreproducible;
    const source = join(dir, "series.jsonl");
    writeFileSync(source, `${JSON.stringify(bare)}\n`);
    const result = spawnSync(process.execPath, [SCRIPT, "--check"], {
      env: { ...process.env, PAYSTAGE_MARKET_SERIES: source },
      encoding: "utf8",
    });
    assert.equal(result.status, 10, `expected exit 10, got ${result.status}: ${result.stderr}`);
    assert.match(result.stderr, /no stored input and no `unreproducible` reason/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1059: the snapshot carries window_seconds beside the display label", () => {
  assert.equal(snapshot.window, "7 days");
  assert.equal(snapshot.window_seconds, OBSERVATORY_WINDOW_SECONDS);
  assert.equal(snapshot.window_seconds, 7 * 24 * 60 * 60);
});

test("#1059: a label other than the constant's window without window_seconds fails rather than becoming seven days", () => {
  const doctored = structuredClone(row);
  delete doctored.window_seconds;
  doctored.window = "6 hours";
  assert.ok(
    rowProblems(doctored).some((problem) => /window_seconds/.test(problem)),
    "the generator must not silently emit its 7-day constant for a different label",
  );
});
