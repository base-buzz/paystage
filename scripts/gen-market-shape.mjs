#!/usr/bin/env node
/**
 * Publish the market's shape curve (#1178): the host count above $0.14, $1, $10, $100 and $1,000 per
 * week, one line per capture date, append-only.
 *
 * Reads the two ops artefacts and nothing else:
 *
 *   /work/ops/docs/state/market-series.jsonl         one row per capture day: counted income, the named outlier
 *   /work/ops/docs/state/market-snapshots/*.json.gz   the observatory capture: per provider `income7dUsd`
 *
 * Output, both committed:
 *
 *   apps/console/src/lib/market-shape.generated.jsonl  append-only, one line per capture date
 *   apps/console/src/lib/market-shape.generated.json   the same rows plus the board/API projection
 *
 * Every row carries the capture date, the named outlier, the population and the five threshold
 * counts. The JSONL is the series of record: a run appends a new capture date and refuses to rewrite
 * an existing one, so a published shape cannot move under a later reader. Captures that predate the
 * stored snapshots (2026-11-30..2026-12-02) are recorded as gaps, never filled with a guess. A
 * capture whose snapshot has since been pruned from ops keeps its committed row, so old captures
 * cannot block a new append; a new capture without its snapshot is refused.
 *
 *   node scripts/gen-market-shape.mjs                  # append new captures + refresh the JSON projection
 *   node scripts/gen-market-shape.mjs --check          # fail when committed bytes no longer re-derive
 *   node scripts/gen-market-shape.mjs --rebuild        # rewrite the whole series (pre-commit only)
 *   node scripts/gen-market-shape.mjs --state-dir <dir> # use another ops state directory
 *
 * Exit 0 in step · 10 out of step / append-only refused · 2 an input is unreadable.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { THRESHOLDS, deriveShapeRow, rowProblems, SCHEMA } from "./lib/market-shape.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const OPS_STATE = value("--state-dir") ? resolve(value("--state-dir")) : "/work/ops/docs/state";
const SERIES_JSONL = value("--source") ? resolve(value("--source")) : join(ROOT, "apps/console/src/lib/market-shape.generated.jsonl");
const SERIES_JSON = value("--projection") ? resolve(value("--projection")) : join(ROOT, "apps/console/src/lib/market-shape.generated.json");
const CHECK = flag("--check");
const REBUILD = flag("--rebuild");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};
const canonical = (value) => JSON.stringify(value);
const stripGeneratedAt = (value) => {
  const { generatedAt: _ignored, ...rest } = value;
  return rest;
};

function readMarketRows() {
  const path = join(OPS_STATE, "market-series.jsonl");
  if (!existsSync(path)) return null;
  const rows = [];
  for (const [index, line] of readFileSync(path, "utf8").split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      fail(2, `market-series: line ${index + 1} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return rows.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** Resolve a market-series `snapshot` reference against the ops state directory. */
function snapshotPathFor(reference) {
  if (typeof reference !== "string" || reference.trim() === "") return null;
  const clean = reference.trim();
  if (clean.startsWith("/")) return clean;
  const relative = clean.startsWith("docs/state/") ? clean.slice("docs/state/".length) : clean;
  return join(OPS_STATE, relative);
}

/** Read one snapshot, verify its hash against the line and the filename, and return the parsed capture. */
function readSnapshot(marketRow) {
  const reference = marketRow.snapshot;
  const path = snapshotPathFor(reference);
  if (path === null) return { skipped: "the market-series row predates stored snapshots (no snapshot field)" };
  if (!existsSync(path)) {
    return { missing: `the snapshot named in the market-series row is missing (${reference})` };
  }
  let bytes;
  try {
    bytes = gunzipSync(readFileSync(path));
  } catch (error) {
    fail(2, `capture ${marketRow.at}: snapshot unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const sha = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const filenameMatch = /-([0-9a-f]{16})\.json\.gz$/.exec(reference);
  if (filenameMatch && filenameMatch[1] !== sha) {
    fail(10, `capture ${marketRow.at}: decompressed sha256 prefix ${sha} does not match the snapshot filename`);
  }
  if (typeof marketRow.snapshotSha256 === "string" && marketRow.snapshotSha256 !== sha) {
    fail(10, `capture ${marketRow.at}: decompressed sha256 prefix ${sha} does not match market-series snapshotSha256 ${marketRow.snapshotSha256}`);
  }
  if (Number.isFinite(Number(marketRow.snapshotRows)) && Number(marketRow.snapshotRows) !== JSON.parse(bytes.toString("utf8")).length) {
    fail(10, `capture ${marketRow.at}: snapshot row count does not match market-series snapshotRows`);
  }
  let capture;
  try {
    capture = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    fail(2, `capture ${marketRow.at}: snapshot is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  return {
    capture,
    captureMeta: { at: marketRow.at, file: reference, sha256: sha, rows: capture.length },
  };
}

function deriveRow(marketRow, snapshot) {
  let row;
  try {
    row = deriveShapeRow({ capture: snapshot.capture, marketRow, captureMeta: snapshot.captureMeta });
  } catch (error) {
    fail(10, `capture ${marketRow.at}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const problems = rowProblems(row);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`gen-market-shape: ${marketRow.at}: ${problem}`);
    process.exit(10);
  }
  return row;
}

function readCommittedSeries() {
  if (!existsSync(SERIES_JSONL)) return [];
  const rows = [];
  for (const [index, line] of readFileSync(SERIES_JSONL, "utf8").split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      fail(10, `committed series: line ${index + 1} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return rows;
}

function validateRows(rows) {
  for (const row of rows) {
    const problems = rowProblems(row);
    if (problems.length > 0) {
      for (const problem of problems) console.error(`gen-market-shape: ${row.at}: ${problem}`);
      process.exit(10);
    }
  }
}

function projection(rows, gaps) {
  const ordered = rows.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return {
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    source: {
      marketSeries: "docs/state/market-series.jsonl",
      observatory: "https://logicnodes.io/v1/observatory/providers",
      captureDir: "docs/state/market-snapshots",
      note:
        "One row per capture date; each row measures the trailing 7-day window named by its capture. " +
        "Threshold counts exclude the named outlier from both numerator and population. The series is append-only.",
    },
    thresholds: THRESHOLDS,
    seriesFile: "apps/console/src/lib/market-shape.generated.jsonl",
    series: ordered,
    latest: ordered.length > 0 ? ordered[ordered.length - 1] : null,
    gaps,
  };
}

const marketRows = readMarketRows();
const derived = [];
const gaps = [];
const missingSnapshots = [];
if (marketRows !== null) {
  for (const marketRow of marketRows) {
    const snapshot = readSnapshot(marketRow);
    if (snapshot.skipped) {
      gaps.push({ at: marketRow.at, reason: snapshot.skipped });
      continue;
    }
    if (snapshot.missing) {
      missingSnapshots.push({ at: marketRow.at, reason: snapshot.missing });
      continue;
    }
    derived.push(deriveRow(marketRow, snapshot));
  }
}
const derivedByAt = new Map(derived.map((row) => [row.at, row]));
const missingByAt = new Map(missingSnapshots.map((entry) => [entry.at, entry]));

if (CHECK) {
  const committed = readCommittedSeries();
  if (committed.length === 0) fail(10, "committed series is missing or empty — run `node scripts/gen-market-shape.mjs`");
  validateRows(committed);
  if (!existsSync(SERIES_JSON)) fail(10, "the generated JSON projection is missing — run the generator");
  let actual;
  try {
    actual = JSON.parse(readFileSync(SERIES_JSON, "utf8"));
  } catch (error) {
    fail(10, `the generated JSON projection is unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (actual.series !== undefined && !Array.isArray(actual.series)) fail(10, "the projection's series is not an array");
  const ordered = committed.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (canonical(actual.series) !== canonical(ordered)) {
    fail(10, "the projection's series does not equal the committed JSONL — run the generator");
  }
  if (canonical(actual.latest) !== canonical(ordered[ordered.length - 1])) {
    fail(10, "the projection's latest is not the last row of the series — run the generator");
  }
  if (marketRows === null || derived.length === 0) {
    console.log(`gen-market-shape: ${committed.length} capture(s) verified from committed bytes; ops captures not mounted, capture re-derivation skipped`);
    process.exit(0);
  }
  for (const row of committed) {
    if (missingByAt.has(row.at)) continue;
    const rederived = derivedByAt.get(row.at);
    if (!rederived) {
      fail(10, `capture ${row.at} is committed but has no derivable snapshot in the ops tree`);
    }
    if (canonical(rederived) !== canonical(row)) {
      fail(10, `capture ${row.at} no longer re-derives from its snapshot — the committed row and the derivation disagree`);
    }
  }
  const expectedProjection = projection(committed, gaps);
  if (canonical(stripGeneratedAt(actual)) !== canonical(stripGeneratedAt(expectedProjection))) {
    fail(10, "the generated JSON projection is out of step with the committed JSONL — run the generator");
  }
  console.log(
    `gen-market-shape: ${committed.length} capture(s) verified, ${derived.length} re-derived from snapshot(s)` +
      (missingSnapshots.length > 0 ? `; ${missingSnapshots.length} committed capture(s) kept from bytes (snapshot pruned)` : ""),
  );
  process.exit(0);
}

if (marketRows === null) fail(2, `market-series not found at ${join(OPS_STATE, "market-series.jsonl")}`);

const existing = REBUILD ? [] : readCommittedSeries();
validateRows(existing);
const existingByAt = new Map(existing.map((row) => [row.at, row]));
const byAt = new Map(existing.map((row) => [row.at, row]));

for (const missing of missingSnapshots) {
  if (!existingByAt.has(missing.at)) {
    fail(10, `capture ${missing.at}: ${missing.reason}`);
  }
  console.log(`gen-market-shape: kept committed capture ${missing.at} — ${missing.reason}`);
}
if (derived.length === 0) fail(2, `no derivable observatory captures under ${OPS_STATE}`);

for (const row of derived) {
  const current = existingByAt.get(row.at);
  if (!current) {
    byAt.set(row.at, row);
    console.log(`gen-market-shape: appended capture ${row.at} (${row.population.sellers} sellers, outlier ${row.population.excluded.map((p) => p.host).join(", ")})`);
    continue;
  }
  if (canonical(current) !== canonical(row)) {
    fail(
      10,
      `capture ${row.at} already exists and would change — the series is append-only; use a new capture date, or --rebuild before the series is committed`,
    );
  }
}

const ordered = [...byAt.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)));
validateRows(ordered);
mkdirSync(dirname(SERIES_JSONL), { recursive: true });
writeFileSync(SERIES_JSONL, `${ordered.map(canonical).join("\n")}\n`);
mkdirSync(dirname(SERIES_JSON), { recursive: true });
writeFileSync(SERIES_JSON, `${JSON.stringify(projection(ordered, gaps), null, 2)}\n`);
console.log(
  `gen-market-shape: wrote ${ordered.length} capture(s) to ${SERIES_JSONL.replace(`${ROOT}/`, "")}` +
    (gaps.length > 0 ? ` (${gaps.length} capture(s) before stored snapshots kept as gaps)` : ""),
);
