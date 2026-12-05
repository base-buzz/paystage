#!/usr/bin/env node
/**
 * Publish the weekly per-chain split of the top 50 sellers by income (#691).
 *
 * Reads the two ops artefacts and nothing else:
 *
 *   /work/ops/docs/state/market-series.jsonl        one row per capture day: counted income, the named outlier
 *   /work/ops/docs/state/market-snapshots/*.json.gz  the observatory capture: per seller `income7dUsd` and `networks`
 *
 * The capture has **no per-chain income**. `scripts/lib/market-chain-split.mjs` therefore counts a seller on
 * a chain only when the capture supports it — one advertised chain, not a shared payout address — and writes
 * `null` / `"not measured"` everywhere else. It does not divide income between chains.
 *
 * Output, both committed:
 *
 *   apps/console/src/lib/market-chain-split.generated.jsonl  append-only, one line per ISO week
 *   apps/console/src/lib/market-chain-split.generated.json   the same weeks plus the page/API projection
 *
 * The JSONL is the series of record. A run may append a week; it refuses to rewrite an existing one, so a
 * published week cannot move under a reader. `--rebuild` is for a series that has not been committed yet.
 *
 *   node scripts/gen-market-chain-split.mjs            # append new weeks + refresh the JSON projection
 *   node scripts/gen-market-chain-split.mjs --check    # fail when committed bytes no longer re-derive
 *   node scripts/gen-market-chain-split.mjs --rebuild  # rewrite the whole series (pre-commit only)
 *   node scripts/gen-market-chain-split.mjs --state-dir <dir>  # use another ops state directory
 *
 * Exit 0 in step · 10 out of step / append-only refused · 2 an input is unreadable.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deriveWeekSplit, isoWeek, rowProblems, SCHEMA } from "./lib/market-chain-split.mjs";
import { measuredProblems } from "./lib/market-chain-split-measured.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const stateFlag = args.indexOf("--state-dir");
const OPS_STATE = stateFlag >= 0 ? resolve(args[stateFlag + 1]) : "/work/ops/docs/state";
const SERIES_JSONL = join(ROOT, "apps/console/src/lib/market-chain-split.generated.jsonl");
const SERIES_JSON = join(ROOT, "apps/console/src/lib/market-chain-split.generated.json");
const MEASURED_JSON = join(ROOT, "apps/console/src/lib/market-chain-split-measured.generated.json");
const CHECK = args.includes("--check");
const REBUILD = args.includes("--rebuild");
const MARKET_SERIES = join(OPS_STATE, "market-series.jsonl");
const SNAPSHOT_DIR = join(OPS_STATE, "market-snapshots");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const canonical = (value) => JSON.stringify(value);
const stripGeneratedAt = (value) => {
  const { generatedAt: _ignored, ...rest } = value;
  return rest;
};

/** Read the market series as rows keyed by capture day. */
function readMarketRows() {
  if (!existsSync(MARKET_SERIES)) return null;
  const rows = [];
  for (const [index, line] of readFileSync(MARKET_SERIES, "utf8").split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      fail(2, `market-series: line ${index + 1} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return rows;
}

/** Every committed observatory capture, with its decompressed bytes verified against its 16-hex name. */
function readSnapshots() {
  if (!existsSync(SNAPSHOT_DIR)) return [];
  const found = [];
  for (const name of readdirSync(SNAPSHOT_DIR).sort()) {
    const match = /^(\d{4}-\d{2}-\d{2})-([0-9a-f]{16})\.json\.gz$/.exec(name);
    if (!match) continue;
    const file = join(SNAPSHOT_DIR, name);
    let capture;
    try {
      const bytes = gunzipSync(readFileSync(file));
      const sha = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
      if (sha !== match[2]) fail(10, `snapshot ${name}: decompressed sha256 prefix ${sha} does not match the filename`);
      capture = JSON.parse(bytes.toString("utf8"));
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("snapshot ")) throw error;
      fail(2, `snapshot ${name}: unreadable: ${error instanceof Error ? error.message : String(error)}`);
    }
    found.push({ at: match[1], sha256: match[2], name, file: `docs/state/market-snapshots/${name}`, capture });
  }
  return found;
}

/**
 * One capture per week: the latest date in that ISO week that has a snapshot. Earlier captures in the same
 * week are kept in the row as `candidatesInWeek` rather than silently discarded.
 */
function weeklyCaptures(marketRows, snapshots) {
  const byDate = new Map();
  for (const snapshot of snapshots) {
    const existing = byDate.get(snapshot.at);
    // Prefer the hash the market row names; otherwise the lexicographically last filename.
    const named = marketRows.find((row) => row.at === snapshot.at && row.snapshotSha256 === snapshot.sha256);
    if (!existing || named || snapshot.name.localeCompare(existing.name) > 0) byDate.set(snapshot.at, snapshot);
  }
  const weeks = new Map();
  for (const snapshot of [...byDate.values()].sort((a, b) => a.at.localeCompare(b.at))) {
    const week = isoWeek(snapshot.at);
    if (!week) continue;
    const current = weeks.get(week);
    if (!current || snapshot.at > current.at) weeks.set(week, snapshot);
  }
  const chosen = [...weeks.values()].sort((a, b) => a.at.localeCompare(b.at));
  return chosen.map((snapshot) => {
    const candidates = [...byDate.values()]
      .filter((entry) => isoWeek(entry.at) === isoWeek(snapshot.at))
      .sort((a, b) => a.at.localeCompare(b.at))
      .map((entry) => ({ at: entry.at, file: entry.file, sha256: entry.sha256 }));
    return { snapshot, candidates };
  });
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

/** The on-chain measured block (#782), keyed by the capture it was scanned beside. */
function readMeasured() {
  if (!existsSync(MEASURED_JSON)) return null;
  let block;
  try {
    block = JSON.parse(readFileSync(MEASURED_JSON, "utf8"));
  } catch (error) {
    fail(2, `measured artefact is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const problems = measuredProblems(block);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`gen-market-chain-split: measured: ${problem}`);
    process.exit(10);
  }
  return block;
}

function projection(rows, measured = null) {
  const weeks = rows
    .slice()
    .sort((a, b) => String(a.week).localeCompare(String(b.week)))
    .map((row) => (measured && measured.capture?.at === row.capture?.used?.at ? { ...row, measured } : row));
  return {
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    source: {
      marketSeries: "docs/state/market-series.jsonl",
      observatory: "https://logicnodes.io/v1/observatory/providers",
      captureDir: "docs/state/market-snapshots",
      note: "One row per ISO week. Each row measures the trailing 7-day window named by the capture; every per-chain value is derived from the capture bytes, and a chain the capture cannot split is `not measured`. A row may also carry a `measured` block (#782) with an on-chain 24-hour sample of the multi-chain sellers, sized and labelled separately.",
    },
    weeks,
    latest: weeks.length > 0 ? weeks[weeks.length - 1] : null,
    gaps: [],
  };
}

function validateRow(row) {
  const problems = rowProblems(row);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`gen-market-chain-split: ${problem}`);
    process.exit(10);
  }
}

function writeProjection(rows, measured = null) {
  const next = projection(rows, measured);
  const text = `${JSON.stringify(next, null, 2)}\n`;
  writeFileSync(SERIES_JSON, text);
  return next;
}

const marketRows = readMarketRows();
const snapshots = readSnapshots();
const measured = readMeasured();

if (CHECK) {
  const committed = readCommittedSeries();
  if (committed.length === 0) fail(10, "committed series is missing or empty — run `node scripts/gen-market-chain-split.mjs`");
  for (const row of committed) validateRow(row);
  const expected = projection(committed, measured);
  if (!existsSync(SERIES_JSON)) fail(10, "the generated JSON projection is missing — run the generator");
  const actual = JSON.parse(readFileSync(SERIES_JSON, "utf8"));
  if (canonical(stripGeneratedAt(actual)) !== canonical(stripGeneratedAt(expected))) {
    fail(10, "the generated JSON projection is out of step with the committed JSONL — run the generator");
  }
  if (marketRows === null || snapshots.length === 0) {
    console.log(`gen-market-chain-split: ${committed.length} week(s) verified from committed bytes; ops captures not mounted, capture re-derivation skipped`);
    process.exit(0);
  }
  /**
   * Re-derive each committed week from **the capture the row names**, not from the newest capture in that
   * ISO week. The series is one row per week and append-only, so a later capture in the same week must not
   * silently move the published row; it waits for the next week.
   */
  const committedByWeek = new Map(committed.map((row) => [row.week, row]));
  let derivedCount = 0;
  for (const row of committed) {
    const used = row.capture?.used;
    const snapshot = snapshots.find((entry) => entry.sha256 === used?.sha256 && entry.at === used?.at);
    if (!snapshot) fail(10, `week ${row.week}: the capture named in the row (${used?.file ?? "missing"}) is not in the ops tree`);
    const marketRow = marketRows.find((entry) => entry.at === snapshot.at);
    if (!marketRow) fail(10, `week ${row.week}: no market-series row for capture ${snapshot.at}`);
    const rederived = deriveWeekSplit({
      capture: snapshot.capture,
      marketRow,
      captureMeta: { at: snapshot.at, file: snapshot.file, sha256: snapshot.sha256, candidatesInWeek: row.capture?.candidatesInWeek ?? [] },
    });
    validateRow(rederived);
    if (canonical(rederived) !== canonical(row)) {
      fail(10, `week ${row.week} no longer re-derives from the capture bytes — the committed row and the derivation disagree`);
    }
    committedByWeek.delete(row.week);
    derivedCount += 1;
  }
  if (committedByWeek.size > 0) fail(10, `committed weeks with no capture in the ops tree: ${[...committedByWeek.keys()].join(", ")}`);
  console.log(`gen-market-chain-split: ${derivedCount} week(s) re-derived from ${snapshots.length} capture(s)`);
  process.exit(0);
}

if (marketRows === null) fail(2, `market-series not found at ${MARKET_SERIES}`);
if (snapshots.length === 0) fail(2, `no observatory captures under ${SNAPSHOT_DIR}`);

const existing = REBUILD ? [] : readCommittedSeries();
const existingWeeks = new Set(existing.map((row) => row.week));
const derivedWeeks = weeklyCaptures(marketRows, snapshots)
  .filter(({ snapshot }) => !existingWeeks.has(isoWeek(snapshot.at)))
  .map(({ snapshot, candidates }) => {
    const marketRow = marketRows.find((row) => row.at === snapshot.at);
    if (!marketRow) fail(2, `no market-series row for capture ${snapshot.at}`);
    const row = deriveWeekSplit({
      capture: snapshot.capture,
      marketRow,
      captureMeta: { at: snapshot.at, file: snapshot.file, sha256: snapshot.sha256, candidatesInWeek: candidates },
    });
    validateRow(row);
    return row;
  });

const byWeek = new Map(existing.map((row) => [row.week, row]));

for (const row of derivedWeeks) {
  const current = byWeek.get(row.week);
  if (!current) {
    byWeek.set(row.week, row);
    console.log(`gen-market-chain-split: appended week ${row.week} (capture ${row.capture.used.at})`);
    continue;
  }
  if (canonical(current) === canonical(row)) {
    console.log(`gen-market-chain-split: week ${row.week} unchanged`);
    continue;
  }
  fail(10, `week ${row.week} already exists and would change — the series is append-only; use a new week, or --rebuild before the series is committed`);
}

const ordered = [...byWeek.values()].sort((a, b) => String(a.week).localeCompare(String(b.week)));
mkdirSync(dirname(SERIES_JSONL), { recursive: true });
writeFileSync(SERIES_JSONL, `${ordered.map(canonical).join("\n")}\n`);
writeProjection(ordered, measured);
console.log(`gen-market-chain-split: wrote ${byWeek.size} week(s) to ${SERIES_JSONL.replace(`${ROOT}/`, "")}`);
