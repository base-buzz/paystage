/**
 * #726: the capture refuses a row its own stored input cannot re-derive.
 *
 * The fixtures are synthetic provider snapshots written to a temp directory. No real series is read or written:
 * the whole point is that a diverging fixture must be rejected without touching history, so `--source` points at
 * a temp file and every snapshot is local.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REDERIVE_TOLERANCE,
  REDERIVE_TOLERANCE_REASON,
  compareDerivedLine,
  deriveFromSnapshot,
  formatDivergence,
} from "./lib/market-from-snapshot.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts/gen-market-series.mjs");

/** A small provider population with a stable, non-integer distribution of transfers and income. */
function providerRows(count = 40) {
  return Array.from({ length: count }, (_, index) => ({
    host: `provider-${index}.example`,
    transfers7d: index * 3 + 1,
    payers7d: index + 2,
    income7dUsd: 250 + index * 17,
  }));
}

/** The line the capture would have written from those rows. */
function lineFrom(rows, at = "2026-12-06") {
  const derived = deriveFromSnapshot(rows);
  return {
    at,
    window: "7 days",
    source: "https://logicnodes.io/v1/observatory/providers",
    providers: derived.providers,
    withTransfer: derived.withTransfer,
    transfers7d: derived.transfers7d,
    income7dCounted: derived.income7dCounted,
    income7dNaive: derived.income7dNaive,
    excludedProviders: derived.excludedProviders,
    outlierCutUsd: derived.outlierCutUsd,
    snapshot: "snapshot.json",
  };
}

function withFixture(run) {
  const dir = mkdtempSync(join(tmpdir(), "market-series-"));
  try {
    const rows = providerRows();
    writeFileSync(join(dir, "snapshot.json"), JSON.stringify(rows));
    return run(dir, rows);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the stated tolerance is a number below R77's measured 1.7% refresh variance", () => {
  assert.equal(REDERIVE_TOLERANCE, 0.001);
  assert.ok(REDERIVE_TOLERANCE < 0.017, "a tolerance at or above 1.7% would admit the 12-01 refresh as an input");
  assert.match(REDERIVE_TOLERANCE_REASON, /0\.1%/);
  assert.match(REDERIVE_TOLERANCE_REASON, /1\.7%/);
});

test("a line re-derived from the same input matches exactly", () => {
  const rows = providerRows();
  const line = lineFrom(rows);
  const result = compareDerivedLine(line, deriveFromSnapshot(rows));
  assert.equal(result.ok, true, result.divergences.map(formatDivergence).join("; "));
  assert.deepEqual(result.divergences, []);
});

test("the generator appends a reproducible row to the source copy", () => {
  withFixture((dir, rows) => {
    const source = join(dir, "series.jsonl");
    const candidate = join(dir, "candidate.json");
    writeFileSync(source, "");
    writeFileSync(candidate, JSON.stringify(lineFrom(rows)));

    const result = spawnSync(process.execPath, [SCRIPT, "--append", candidate, "--source", source], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
    assert.match(result.stdout, /appended 2026-12-06/);
    const written = readFileSync(source, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(written.length, 1);
    assert.equal(written[0].at, "2026-12-06");
  });
});

test("negative: the generator refuses a row whose re-derivation differs beyond tolerance, naming the field", () => {
  withFixture((dir, rows) => {
    const source = join(dir, "series.jsonl");
    const candidate = join(dir, "candidate.json");
    const line = lineFrom(rows);
    line.income7dCounted = Math.round(line.income7dCounted * 1.05); // +5%, well past 0.1%
    writeFileSync(source, "");
    writeFileSync(candidate, JSON.stringify(line));

    const result = spawnSync(process.execPath, [SCRIPT, "--append", candidate, "--source", source], {
      encoding: "utf8",
    });
    assert.equal(result.status, 1, `expected refusal exit 1, got ${result.status}: ${result.stderr}`);
    assert.match(result.stderr, /refusing to append 2026-12-06/);
    assert.match(result.stderr, /income7dCounted: recorded /);
    assert.match(result.stderr, /re-derived /);
    assert.match(result.stderr, /tolerance 0\.10%/);
    // The refusal must leave the real (temp) series untouched.
    assert.equal(readFileSync(source, "utf8"), "");
  });
});

test("negative: the generator refuses a row with no stored input at all", () => {
  withFixture((dir) => {
    const source = join(dir, "series.jsonl");
    const candidate = join(dir, "candidate.json");
    const line = lineFrom(providerRows());
    delete line.snapshot;
    writeFileSync(source, "");
    writeFileSync(candidate, JSON.stringify(line));

    const result = spawnSync(process.execPath, [SCRIPT, "--append", candidate, "--source", source], {
      encoding: "utf8",
    });
    assert.equal(result.status, 1, `expected refusal exit 1, got ${result.status}: ${result.stderr}`);
    assert.match(result.stderr, /carries no `snapshot`/);
    assert.equal(readFileSync(source, "utf8"), "");
  });
});

test("negative: the generator refuses a row whose snapshot file is missing", () => {
  withFixture((dir, rows) => {
    const source = join(dir, "series.jsonl");
    const candidate = join(dir, "candidate.json");
    const line = lineFrom(rows);
    line.snapshot = "absent.json.gz";
    writeFileSync(source, "");
    writeFileSync(candidate, JSON.stringify(line));

    const result = spawnSync(process.execPath, [SCRIPT, "--append", candidate, "--source", source], {
      encoding: "utf8",
    });
    assert.equal(result.status, 1, `expected refusal exit 1, got ${result.status}: ${result.stderr}`);
    assert.match(result.stderr, /does not re-derive the line/);
    assert.match(result.stderr, /no stored input/);
    assert.equal(readFileSync(source, "utf8"), "");
  });
});

test("a re-capture replaces that UTC day instead of appending a duplicate", () => {
  withFixture((dir, rows) => {
    const source = join(dir, "series.jsonl");
    const candidate = join(dir, "candidate.json");
    const first = lineFrom(rows);
    writeFileSync(source, `${JSON.stringify(first)}\n`);

    const updated = { ...lineFrom(rows), audit: { checkedAt: "2026-12-06T12:00Z" } };
    writeFileSync(candidate, JSON.stringify(updated));
    const result = spawnSync(process.execPath, [SCRIPT, "--append", candidate, "--source", source], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
    const written = readFileSync(source, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(written.length, 1);
    assert.equal(written[0].audit.checkedAt, "2026-12-06T12:00Z");
  });
});
