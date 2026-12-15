#!/usr/bin/env node
/**
 * Append the stock/equity/RWA slice to each census capture as a dated series (#1274).
 *
 * Reads the existing daily capture and its stored provider snapshots — never the network:
 *
 *   <state>/market-series.jsonl                 one line per capture day; names the snapshot it summed
 *   <state>/market-snapshots/<date>-<sha>.json.gz  the provider rows, verified against the filename digest
 *
 * Writes one dated slice line per capture day, re-deriving the slice from that capture's own bytes:
 *
 *   apps/console/src/lib/market-slice.generated.jsonl  the series of record
 *   apps/console/src/lib/market-slice.generated.json   the same series plus the trend summary
 *
 * The baseline line is R387's 2026-12-13 reading: 16 sellers / $47.80 of 5,635 providers. The query is quoted
 * in `scripts/lib/market-slice.mjs`, and the baseline is re-derived rather than typed into the file.
 *
 *   node scripts/gen-market-slice.mjs            # write/refresh from the ops captures
 *   node scripts/gen-market-slice.mjs --check    # fail when the committed bytes no longer re-derive
 *   node scripts/gen-market-slice.mjs --state-dir <dir> --out-dir <dir>
 *
 * Exit 0 in step · 10 out of step / invalid · 2 an input is unreadable.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { SLICE_QUERY, SLICE_SCHEMA, deriveSlice, rowProblems, summarizeTrend } from "./lib/market-slice.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const OPS_STATE = resolve(valueOf("--state-dir") ?? "/work/ops/docs/state");
const OUT_DIR = resolve(valueOf("--out-dir") ?? join(ROOT, "apps/console/src/lib"));
const SERIES_JSONL = join(OUT_DIR, "market-slice.generated.jsonl");
const SERIES_JSON = join(OUT_DIR, "market-slice.generated.json");
const CHECK = args.includes("--check");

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

/** The daily market rows, keyed by capture date, so a duplicate snapshot on one day follows the named one. */
function readMarketRows() {
  if (!existsSync(MARKET_SERIES)) return new Map();
  const byDate = new Map();
  for (const [index, line] of readFileSync(MARKET_SERIES, "utf8").split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (typeof row.at === "string") byDate.set(row.at, row);
    } catch (error) {
      fail(2, `market-series: line ${index + 1} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return byDate;
}

/** Every stored capture, decompressed digest checked against its filename. */
function readSnapshots() {
  if (!existsSync(SNAPSHOT_DIR)) return [];
  const found = [];
  for (const name of readdirSync(SNAPSHOT_DIR).sort()) {
    const match = /^(\d{4}-\d{2}-\d{2})-([0-9a-f]{16})\.json(?:\.gz)?$/.exec(name);
    if (!match) continue;
    const file = join(SNAPSHOT_DIR, name);
    try {
      const raw = readFileSync(file);
      const bytes = name.endsWith(".gz") ? gunzipSync(raw) : raw;
      const sha = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
      if (sha !== match[2]) fail(10, `snapshot ${name}: decompressed sha256 prefix ${sha} does not match its filename`);
      const rows = JSON.parse(bytes.toString("utf8"));
      if (!Array.isArray(rows)) fail(2, `snapshot ${name}: is not an array of provider rows`);
      found.push({ at: match[1], sha256: match[2], name, file: `docs/state/market-snapshots/${name}`, rows });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("snapshot ")) throw error;
      fail(2, `snapshot ${name}: unreadable: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return found;
}

/**
 * One capture per date: the snapshot the market-series row names, or the lexicographically last snapshot when
 * the day's line has no stored-input reference. A second refresh on the same day is a candidate, not a second
 * series point — the series is one line per capture day, exactly like `market-series.jsonl`.
 */
function capturesFor(marketRows, snapshots) {
  const byDate = new Map();
  for (const snapshot of snapshots) {
    const existing = byDate.get(snapshot.at);
    const namedSha = marketRows.get(snapshot.at)?.snapshotSha256;
    if (!existing) {
      byDate.set(snapshot.at, snapshot);
    } else if (namedSha) {
      // A market-series row naming its snapshot wins over any other refresh on the same day.
      if (snapshot.sha256 === namedSha) byDate.set(snapshot.at, snapshot);
    } else if (snapshot.name.localeCompare(existing.name) > 0) {
      byDate.set(snapshot.at, snapshot);
    }
  }
  return [...byDate.values()].sort((a, b) => a.at.localeCompare(b.at));
}

function deriveRows(marketRows, snapshots) {
  return capturesFor(marketRows, snapshots).map((snapshot) => {
    const marketRow = marketRows.get(snapshot.at);
    const row = deriveSlice(snapshot.rows, {
      at: snapshot.at,
      window: marketRow?.window ?? "7 days",
      snapshot: snapshot.file,
      snapshotSha256: snapshot.sha256,
    });
    const problems = rowProblems(row);
    if (problems.length > 0) {
      fail(10, `slice ${snapshot.at}: ${problems.join("; ")}`);
    }
    return row;
  });
}

function projection(rows) {
  const ordered = [...rows].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return {
    schema: SLICE_SCHEMA,
    generatedAt: new Date().toISOString(),
    source: {
      marketSeries: "docs/state/market-series.jsonl",
      snapshots: "docs/state/market-snapshots",
      observatory: "https://logicnodes.io/v1/observatory/providers",
      query: SLICE_QUERY,
      queryQuotedFrom: "R387, docs/research/r387-x402-settlement-for-tokenized-equities-verified-against-our-own-census.md",
      note: "One line per capture day, re-derived from that capture's stored provider rows. `sellers` is matched provider rows (aliases sharing a payout address are not collapsed), matching R387's headline count.",
    },
    trend: summarizeTrend(ordered),
    latest: ordered.length > 0 ? ordered[ordered.length - 1] : null,
    series: ordered,
  };
}

function readCommittedSeries() {
  if (!existsSync(SERIES_JSONL)) return [];
  const rows = [];
  for (const [index, line] of readFileSync(SERIES_JSONL, "utf8").split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      fail(10, `committed slice series: line ${index + 1} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return rows;
}

const opsReadable = existsSync(MARKET_SERIES) && existsSync(SNAPSHOT_DIR);
const marketRows = opsReadable ? readMarketRows() : new Map();
const snapshots = opsReadable ? readSnapshots() : [];

if (CHECK) {
  const committed = readCommittedSeries();
  if (committed.length === 0) fail(10, "committed slice series is missing or empty — run `node scripts/gen-market-slice.mjs`");
  const seen = new Set();
  let previous = "";
  for (const row of committed) {
    const problems = rowProblems(row);
    if (problems.length > 0) {
      for (const problem of problems) console.error(`gen-market-slice: ${row.at ?? "(no date)"}: ${problem}`);
      process.exit(10);
    }
    if (seen.has(row.at)) fail(10, `duplicate capture date ${row.at} — one line per capture day`);
    seen.add(row.at);
    if (previous && String(row.at) <= previous) fail(10, `captures are not strictly ascending: ${previous} then ${row.at}`);
    previous = String(row.at);
  }
  const expected = projection(committed);
  if (!existsSync(SERIES_JSON)) fail(10, "the generated JSON projection is missing — run the generator");
  const actual = JSON.parse(readFileSync(SERIES_JSON, "utf8"));
  if (canonical(stripGeneratedAt(actual)) !== canonical(stripGeneratedAt(expected))) {
    fail(10, "the generated JSON projection is out of step with the committed JSONL — run the generator");
  }
  if (!opsReadable) {
    console.log(`gen-market-slice: ${committed.length} capture line(s) verified from committed bytes; ops captures not mounted, re-derivation skipped`);
    process.exit(0);
  }
  for (const row of committed) {
    const snapshot = snapshots.find((entry) => entry.at === row.at && entry.sha256 === row.snapshotSha256);
    if (!snapshot) fail(10, `slice ${row.at}: the capture named in the row (${row.snapshot ?? "missing"}) is not in the ops tree`);
    const rederived = deriveSlice(snapshot.rows, {
      at: snapshot.at,
      window: row.window,
      snapshot: snapshot.file,
      snapshotSha256: snapshot.sha256,
    });
    if (canonical(rederived) !== canonical(row)) {
      fail(10, `slice ${row.at} no longer re-derives from the capture bytes — the committed row and the derivation disagree`);
    }
  }
  const current = deriveRows(marketRows, snapshots);
  if (canonical(current) !== canonical([...committed].sort((a, b) => String(a.at).localeCompare(String(b.at))))) {
    fail(10, "the committed slice series is behind the captures in the ops tree — run `node scripts/gen-market-slice.mjs`");
  }
  console.log(`gen-market-slice: ${committed.length} capture line(s) re-derived from ${snapshots.length} snapshot(s)`);
  process.exit(0);
}

if (!opsReadable) fail(2, `gen-market-slice: no market-series/snapshots under ${OPS_STATE}`);
const rows = deriveRows(marketRows, snapshots);
if (rows.length === 0) fail(2, "gen-market-slice: no dated captures found");
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(SERIES_JSONL, `${rows.map(canonical).join("\n")}\n`);
writeFileSync(SERIES_JSON, `${JSON.stringify(projection(rows), null, 2)}\n`);

for (const row of rows) {
  console.log(
    `gen-market-slice: ${row.at} · ${row.sellers} sellers / $${row.income7dUsd.toFixed(2)} of ${row.providers.toLocaleString("en-US")} providers (${(row.shareOfProviders * 100).toFixed(2)}%) · ${row.transfers7d.toLocaleString("en-US")} transfers7d · ${row.payers7d} payers7d`,
  );
}
const trend = summarizeTrend(rows);
if (trend) {
  console.log(
    `gen-market-slice: trend ${trend.from} → ${trend.to} (${trend.captures} captures): sellers ${trend.sellers.first} → ${trend.sellers.last} (${trend.sellers.direction}); income $${trend.income7dUsd.first.toFixed(2)} → $${trend.income7dUsd.last.toFixed(2)} (${trend.income7dUsd.direction}); transfers ${trend.transfers7d.first} → ${trend.transfers7d.last} (${trend.transfers7d.direction})`,
  );
}
console.log(`gen-market-slice: wrote ${rows.length} capture line(s) to ${SERIES_JSONL.replace(`${ROOT}/`, "")}`);
