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
  deriveObservatory,
  rowProblems,
} from "./lib/market-observatory.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "apps/console/src/lib/market-observatory.source.json");
const SCRIPT = join(ROOT, "scripts/gen-market-observatory.mjs");

const row = JSON.parse(readFileSync(SOURCE, "utf8"));
const snapshot = deriveObservatory(row);

test("the excluded total is real: counted is not the naive sum", () => {
  assert.notEqual(row.income7dCounted, row.income7dNaive);
  assert.equal(row.income7dCounted, 504496);
  assert.equal(row.income7dNaive, 861345086);
});

test("counted + excluded + residual = naive, and the residual is published, not rounded away", () => {
  const residual = row.income7dNaive - row.income7dCounted - row.excludedProviders[0].income7dUsd;
  assert.equal(residual, 1);
  assert.equal(snapshot.income.unattributedUsd, 1);
  assert.equal(
    snapshot.income.countedUsd + snapshot.income.excludedUsd + snapshot.income.unattributedUsd,
    snapshot.income.naiveUsd,
  );
  assert.ok(Math.abs(residual) <= MAX_RESIDUAL_USD, `residual ${residual} exceeds the stated $${MAX_RESIDUAL_USD} tolerance`);
  assert.match(String(snapshot.income.residualReason), /unknown/);
});

test("the percentage is derived from the counts the row carries (74.7%)", () => {
  assert.equal(snapshot.withTransfer, 3791);
  assert.equal(snapshot.providers, 5073);
  assert.equal((snapshot.withTransferShare * 100).toFixed(1), "74.7");
  assert.equal((snapshot.top10Share * 100).toFixed(1), "68.0");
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
