/**
 * #1178: the shape curve is derived from the stored capture, excludes the named outlier, and the
 * series refuses to rewrite a date it already published.
 *
 * Fixtures only: every snapshot and market-series row is written to a temp directory, so the tests
 * never touch the real committed series or the ops tree.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { SCHEMA, THRESHOLDS, deriveShapeRow, rowProblems } from "./lib/market-shape.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GEN = join(ROOT, "scripts/gen-market-shape.mjs");
const COMMITTED = join(ROOT, "apps/console/src/lib/market-shape.generated.jsonl");

function providerRows() {
  return [
    { host: "outlier.example", income7dUsd: "999999" },
    { host: "at-014.example", income7dUsd: "0.14" },
    { host: "below-014.example", income7dUsd: "0.139999" },
    { host: "at-1.example", income7dUsd: "1" },
    { host: "at-10.example", income7dUsd: "10" },
    { host: "at-100.example", income7dUsd: "100" },
    { host: "at-1000.example", income7dUsd: "1000" },
    { host: "zero.example", income7dUsd: "0" },
  ];
}

function marketLine(at, rows, snapshotName, hash, extra = {}) {
  return {
    at,
    window: "7 days",
    source: "https://example.test/observatory/providers",
    providers: rows.length,
    withTransfer: rows.length,
    income7dCounted: 4321,
    excludedProviders: [{ host: "outlier.example", income7dUsd: 999999 }],
    snapshot: `docs/state/market-snapshots/${snapshotName}`,
    snapshotSha256: hash,
    snapshotRows: rows.length,
    ...extra,
  };
}

function writeState(dir, captures) {
  const snapshotsDir = join(dir, "market-snapshots");
  mkdirSync(snapshotsDir, { recursive: true });
  const lines = [];
  for (const capture of captures) {
    const raw = JSON.stringify(capture.rows);
    const hash = createHash("sha256").update(raw).digest("hex").slice(0, 16);
    const name = `${capture.at}-${hash}.json.gz`;
    writeFileSync(join(snapshotsDir, name), gzipSync(Buffer.from(raw)));
    lines.push(JSON.stringify(marketLine(capture.at, capture.rows, name, hash, capture.extra)));
  }
  writeFileSync(join(dir, "market-series.jsonl"), `${lines.join("\n")}\n`);
  return { seriesPath: join(dir, "market-series.jsonl"), snapshotsDir };
}

function withFixture(run) {
  const dir = mkdtempSync(join(tmpdir(), "market-shape-"));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the derivation counts at or above each threshold and excludes the named outlier", () => {
  const rows = providerRows();
  const row = deriveShapeRow({
    capture: rows,
    marketRow: marketLine("2026-12-10", rows, "snapshot.json.gz", "0".repeat(16)),
    captureMeta: { at: "2026-12-10", file: "docs/state/market-snapshots/snapshot.json.gz", sha256: "0".repeat(16), rows: rows.length },
  });
  assert.equal(row.schema, SCHEMA);
  assert.equal(row.at, "2026-12-10");
  assert.equal(row.population.sellers, 7);
  assert.equal(row.population.providers, 8);
  assert.deepEqual(row.population.excluded.map((provider) => provider.host), ["outlier.example"]);
  assert.deepEqual(row.thresholds.map((entry) => entry.sellers), [5, 4, 3, 2, 1]);
  assert.deepEqual(row.thresholds.map((entry) => entry.thresholdUsd), THRESHOLDS);
  assert.deepEqual(rowProblems(row), []);
});

test("an unstated outlier cut or a missing provider is refused, never counted as a clean population", () => {
  const rows = providerRows();
  assert.throws(
    () =>
      deriveShapeRow({
        capture: rows,
        marketRow: { ...marketLine("2026-12-10", rows, "snapshot.json.gz", "0".repeat(16)), excludedProviders: [] },
        captureMeta: { at: "2026-12-10", file: "docs/state/market-snapshots/snapshot.json.gz", sha256: "0".repeat(16), rows: rows.length },
      }),
    /names no excluded outlier/,
  );
  assert.throws(
    () =>
      deriveShapeRow({
        capture: rows,
        marketRow: {
          ...marketLine("2026-12-10", rows, "snapshot.json.gz", "0".repeat(16)),
          excludedProviders: [{ host: "not-in-capture.example", income7dUsd: 5 }],
        },
        captureMeta: { at: "2026-12-10", file: "docs/state/market-snapshots/snapshot.json.gz", sha256: "0".repeat(16), rows: rows.length },
      }),
    /not in the capture/,
  );
});

test("the generator appends a new capture date and keeps the existing row byte-identical", () =>
  withFixture((dir) => {
    const stateA = join(dir, "state-a");
    const stateB = join(dir, "state-b");
    writeState(stateA, [{ at: "2026-12-09", rows: providerRows() }]);
    writeState(stateB, [
      { at: "2026-12-09", rows: providerRows() },
      { at: "2026-12-10", rows: providerRows() },
    ]);
    const source = join(dir, "series.jsonl");
    const projection = join(dir, "series.json");
    const args = ["--source", source, "--projection", projection];

    const first = spawnSync(process.execPath, [GEN, ...args, "--state-dir", stateA], { encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    const afterFirst = readFileSync(source, "utf8");
    assert.equal(afterFirst.trim().split("\n").length, 1);

    const second = spawnSync(process.execPath, [GEN, ...args, "--state-dir", stateB], { encoding: "utf8" });
    assert.equal(second.status, 0, second.stderr);
    const lines = readFileSync(source, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((row) => row.at), ["2026-12-09", "2026-12-10"]);
    // The already-published 12-09 row must not move when a later capture says otherwise.
    assert.equal(lines[0].thresholds[2].sellers, 3);
    assert.equal(lines[1].thresholds[2].sellers, 3);
    assert.equal(JSON.parse(readFileSync(projection, "utf8")).latest.at, "2026-12-10");

    const beforeThird = readFileSync(source, "utf8");
    const third = spawnSync(process.execPath, [GEN, ...args, "--state-dir", stateA], { encoding: "utf8" });
    assert.equal(third.status, 0, third.stderr);
    assert.equal(readFileSync(source, "utf8"), beforeThird);

    const check = spawnSync(process.execPath, [GEN, ...args, "--state-dir", stateB, "--check"], { encoding: "utf8" });
    assert.equal(check.status, 0, check.stderr);
  }));

test("the generator refuses to rewrite an existing date whose derivation changed", () =>
  withFixture((dir) => {
    const state = join(dir, "state");
    writeState(state, [{ at: "2026-12-09", rows: providerRows() }]);
    const source = join(dir, "series.jsonl");
    const projection = join(dir, "series.json");
    const args = ["--source", source, "--projection", projection, "--state-dir", state];
    const first = spawnSync(process.execPath, [GEN, ...args], { encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    const before = readFileSync(source, "utf8");

    // Same date, different population shape (the outlier is no longer excluded from the capture).
    const changedRows = providerRows().map((row) => (row.host === "zero.example" ? { ...row, income7dUsd: "1000" } : row));
    writeState(state, [{ at: "2026-12-09", rows: changedRows }]);
    const second = spawnSync(process.execPath, [GEN, ...args], { encoding: "utf8" });
    assert.equal(second.status, 10);
    assert.match(second.stderr, /append-only/);
    assert.equal(readFileSync(source, "utf8"), before);

    // --check also sees the divergence instead of passing on stale committed bytes.
    const check = spawnSync(process.execPath, [GEN, ...args, "--check"], { encoding: "utf8" });
    assert.equal(check.status, 10);
    assert.match(check.stderr, /no longer re-derives/);
  }));

test("the generator refuses a snapshot whose bytes do not match the recorded hash", () =>
  withFixture((dir) => {
    const state = join(dir, "state");
    const { snapshotsDir } = writeState(state, [{ at: "2026-12-09", rows: providerRows() }]);
    const name = readFileSync(join(state, "market-series.jsonl"), "utf8").trim().split("\n")[0];
    const row = JSON.parse(name);
    // Corrupt the snapshot bytes while keeping the filename and recorded hash.
    const path = join(snapshotsDir, `${row.at}-${row.snapshotSha256}.json.gz`);
    const raw = JSON.stringify(providerRows().map((entry) => (entry.host === "zero.example" ? { ...entry, income7dUsd: "1000" } : entry)));
    writeFileSync(path, gzipSync(Buffer.from(raw)));
    const source = join(dir, "series.jsonl");
    const projection = join(dir, "series.json");
    const result = spawnSync(
      process.execPath,
      [GEN, "--state-dir", state, "--source", source, "--projection", projection],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 10);
    assert.match(result.stderr, /does not match/);
    assert.equal(existsSync(source), false);
  }));

test("a committed capture whose snapshot was pruned is kept and does not block a new append", () =>
  withFixture((dir) => {
    const state = join(dir, "state");
    writeState(state, [{ at: "2026-12-09", rows: providerRows() }]);
    const source = join(dir, "series.jsonl");
    const projection = join(dir, "series.json");
    const args = ["--source", source, "--projection", projection, "--state-dir", state];
    const first = spawnSync(process.execPath, [GEN, ...args], { encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    const before = readFileSync(source, "utf8");

    // Add a new capture, then prune the already-committed 12-09 snapshot from ops state.
    writeState(state, [
      { at: "2026-12-09", rows: providerRows() },
      { at: "2026-12-10", rows: providerRows() },
    ]);
    const seriesRows = readFileSync(join(state, "market-series.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    rmSync(join(state, "market-snapshots", `${seriesRows[0].at}-${seriesRows[0].snapshotSha256}.json.gz`));

    const second = spawnSync(process.execPath, [GEN, ...args], { encoding: "utf8" });
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /kept committed capture 2026-12-09/);
    const after = readFileSync(source, "utf8");
    assert.ok(after.startsWith(before), "the published 12-09 row must stay byte-identical");
    assert.deepEqual(
      after
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).at),
      ["2026-12-09", "2026-12-10"],
    );

    const check = spawnSync(process.execPath, [GEN, ...args, "--check"], { encoding: "utf8" });
    assert.equal(check.status, 0, check.stderr);
    assert.match(check.stdout, /snapshot pruned/);
  }));

test("the generator refuses a new capture whose snapshot is missing", () =>
  withFixture((dir) => {
    const state = join(dir, "state");
    writeState(state, [{ at: "2026-12-09", rows: providerRows() }]);
    const seriesRow = JSON.parse(readFileSync(join(state, "market-series.jsonl"), "utf8").trim());
    rmSync(join(state, "market-snapshots", `${seriesRow.at}-${seriesRow.snapshotSha256}.json.gz`));
    const source = join(dir, "series.jsonl");
    const projection = join(dir, "series.json");
    const result = spawnSync(
      process.execPath,
      [GEN, "--state-dir", state, "--source", source, "--projection", projection],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 10);
    assert.match(result.stderr, /missing/);
    assert.equal(existsSync(source), false);
  }));

test("the committed series parses, names its outlier and carries the five thresholds", () => {
  const lines = readFileSync(COMMITTED, "utf8").trim().split("\n");
  assert.ok(lines.length >= 7, "the committed series should cover the seven stored captures");
  const rows = lines.map((line) => JSON.parse(line));
  for (const row of rows) assert.deepEqual(rowProblems(row), [], `row ${row.at}`);
  const latest = rows[rows.length - 1];
  assert.equal(latest.capture.used.at, latest.at);
  assert.equal(latest.population.excluded[0].host, "api.cleave.fi");
  assert.deepEqual(latest.thresholds.map((entry) => entry.thresholdUsd), THRESHOLDS);
});
