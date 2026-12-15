/**
 * #1274 — the stock/equity/RWA slice series and its R387 baseline.
 *
 * The baseline is the point: R387 published 16 sellers / $47.80 on 2026-12-13, and the series must re-derive
 * that line from the stored capture rather than schedule a new, incompatible count. The negative cases pin the
 * boundary rule (a literal substring matches `cyberwarex`, `hackerwalablog`, `smarterway` and `x402stock`) and
 * the refusals that keep the series honest.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  SLICE_QUERY,
  SLICE_SCHEMA,
  deriveSlice,
  matchesSlice,
  rowProblems,
  summarizeTrend,
} from "./lib/market-slice.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts/gen-market-slice.mjs");
const COMMITTED_JSONL = join(ROOT, "apps/console/src/lib/market-slice.generated.jsonl");
const COMMITTED_JSON = join(ROOT, "apps/console/src/lib/market-slice.generated.json");

const readSeries = (path = COMMITTED_JSONL) =>
  readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

test("the query is the one R387 quoted", () => {
  assert.equal(SLICE_QUERY, "stock|equity|rwa|tokenized|shares");
});

test("the slice matches whole tokens, not accidental substrings", () => {
  for (const row of [
    { host: "rwa.rdxdata.xyz", name: "rwa.rdxdata.xyz" },
    { host: "twin.unykorn.org", name: "RWA market readiness lookup" },
    { host: "nojunk-stocks.mick8511.workers.dev", name: "nojunk-stocks.mick8511.workers.dev" },
    { host: "x402-accelerometer-feed.fly.dev", name: "ST0x Tokenized Equities" },
    { host: "stockbloc.ai.studio", name: "Stock Bloc" },
    { host: "stockvaluelens.com", name: "Stock Value Lens" },
    { host: "navigator-stocks.up.railway.app", name: "NAVigator" },
  ]) {
    assert.equal(matchesSlice(row), true, `${row.host} should match`);
  }
  for (const row of [
    { host: "chain.cyberwarex.com", name: "Crypto wallet and chain data" },
    { host: "extract.hackerwalablog.in", name: "Structured Data Extractor" },
    { host: "agents.smarterway.tech", name: "agents.smarterway.tech" },
    { host: "x402stock.vercel.app", name: "x402stock.vercel.app" },
    { host: "api.stockgenius.co", name: "StockGenius" },
    { host: "calendars.stockql.ai", name: "calendars.stockql.ai" },
  ]) {
    assert.equal(matchesSlice(row), false, `${row.host} is a substring false positive and must not match`);
  }
});

test("the committed 2026-12-13 baseline line is R387's 16 sellers / $47.80", () => {
  const rows = readSeries();
  const baseline = rows.find((row) => row.at === "2026-12-13");
  assert.ok(baseline, "the series must contain the 2026-12-13 baseline line");
  assert.equal(baseline.schema, SLICE_SCHEMA);
  assert.equal(baseline.providers, 5635);
  assert.equal(baseline.sellers, 16);
  assert.equal(baseline.transfers7d, 798);
  assert.equal(baseline.payers7d, 106);
  assert.equal(baseline.income7dUsd, 47.8);
  assert.equal((baseline.shareOfProviders * 100).toFixed(2), "0.28");
  assert.match(baseline.summary, /16 sellers \/ \$47\.80/);
  assert.equal(baseline.snapshot, "docs/state/market-snapshots/2026-12-13-3cea1eb790a4337e.json.gz");
  assert.deepEqual(rowProblems(baseline), []);
});

test("the series is one line per capture day, ascending, and the projection carries the trend", () => {
  const rows = readSeries();
  assert.ok(rows.length >= 2, "a trend needs at least two dated captures");
  const dates = rows.map((row) => row.at);
  assert.deepEqual(dates, [...dates].sort());
  assert.equal(new Set(dates).size, dates.length);
  for (const row of rows) assert.deepEqual(rowProblems(row), []);
  const projection = JSON.parse(readFileSync(COMMITTED_JSON, "utf8"));
  assert.equal(projection.schema, SLICE_SCHEMA);
  assert.equal(projection.source.query, SLICE_QUERY);
  assert.equal(projection.series.length, rows.length);
  assert.deepEqual(projection.latest, rows[rows.length - 1]);
  assert.equal(projection.trend.from, rows[0].at);
  assert.equal(projection.trend.to, rows[rows.length - 1].at);
  assert.ok(["growing", "shrinking", "flat"].includes(projection.trend.sellers.direction));
  assert.ok(["growing", "shrinking", "flat"].includes(projection.trend.income7dUsd.direction));
});

test("deriveSlice sums only matched rows and records one line with its snapshot provenance", () => {
  const rows = [
    { host: "rwa.example", name: "RWA thing", income7dUsd: "1.234", transfers7d: 10, payers7d: 2 },
    { host: "stocks.example", name: "Stocks", income7dUsd: "0.004", transfers7d: 3, payers7d: 1 },
    { host: "chain.cyberwarex.com", name: "Crypto wallet and chain data", income7dUsd: "999", transfers7d: 900, payers7d: 90 },
  ];
  const line = deriveSlice(rows, {
    at: "2026-12-13",
    snapshot: "docs/state/market-snapshots/2026-12-13-0123456789abcdef.json.gz",
    snapshotSha256: "0123456789abcdef",
  });
  assert.equal(line.providers, 3);
  assert.equal(line.sellers, 2);
  assert.equal(line.transfers7d, 13);
  assert.equal(line.payers7d, 3);
  assert.equal(line.income7dUsd, 1.24);
  assert.equal(line.summary, "2 sellers / $1.24 / 13 transfers7d / 3 payers7d");
  assert.deepEqual(rowProblems(line), []);
});

test("negative: a line whose share, query or provenance disagrees fails the row guard", () => {
  const line = deriveSlice(
    [{ host: "rwa.example", name: "RWA", income7dUsd: 1, transfers7d: 1, payers7d: 1 }],
    { at: "2026-12-13", snapshot: "docs/state/market-snapshots/2026-12-13-0123456789abcdef.json.gz", snapshotSha256: "0123456789abcdef" },
  );
  assert.ok(rowProblems({ ...line, shareOfProviders: 0.5 }).some((problem) => /shareOfProviders/.test(problem)));
  assert.ok(rowProblems({ ...line, query: "stock" }).some((problem) => /query/.test(problem)));
  assert.ok(rowProblems({ ...line, sellers: 2 }).some((problem) => /exceeds/.test(problem)));
  assert.ok(rowProblems({ ...line, snapshot: "ops/market-snapshots/x.json" }).some((problem) => /snapshot/.test(problem)));
});

test("summarizeTrend names flat, growing and shrinking without turning a level into a verdict", () => {
  const trend = summarizeTrend([
    { at: "2026-12-12", sellers: 16, shareOfProviders: 0.25, transfers7d: 800, payers7d: 100, income7dUsd: 40 },
    { at: "2026-12-13", sellers: 16, shareOfProviders: 0.25, transfers7d: 800, payers7d: 100, income7dUsd: 40 },
  ]);
  assert.equal(trend.sellers.direction, "flat");
  assert.equal(trend.income7dUsd.direction, "flat");
  const growing = summarizeTrend([
    { at: "2026-12-12", sellers: 15, shareOfProviders: 0.25, transfers7d: 700, payers7d: 90, income7dUsd: 40 },
    { at: "2026-12-13", sellers: 16, shareOfProviders: 0.26, transfers7d: 800, payers7d: 100, income7dUsd: 47.8 },
  ]);
  assert.equal(growing.sellers.direction, "growing");
  assert.equal(growing.transfers7d.direction, "growing");
  assert.equal(growing.income7dUsd.direction, "growing");
  assert.equal(growing.income7dUsd.delta, 7.8);
});

function writeCapture(stateDir, at, rows) {
  const raw = JSON.stringify(rows);
  const sha = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  mkdirSync(join(stateDir, "market-snapshots"), { recursive: true });
  writeFileSync(join(stateDir, "market-snapshots", `${at}-${sha}.json.gz`), gzipSync(Buffer.from(raw)));
  return { at, sha256: sha, snapshot: `docs/state/market-snapshots/${at}-${sha}.json.gz` };
}

function withFixture(run) {
  const dir = mkdtempSync(join(tmpdir(), "market-slice-"));
  try {
    const state = join(dir, "state");
    const out = join(dir, "out");
    mkdirSync(state, { recursive: true });
    const day1 = writeCapture(state, "2026-12-12", [
      { host: "rwa.example", name: "RWA", income7dUsd: "10.00", transfers7d: 100, payers7d: 10 },
      { host: "other.example", name: "Other", income7dUsd: "5.00", transfers7d: 50, payers7d: 5 },
    ]);
    const day2 = writeCapture(state, "2026-12-13", [
      { host: "rwa.example", name: "RWA", income7dUsd: "47.80", transfers7d: 798, payers7d: 106 },
      { host: "chain.cyberwarex.com", name: "Crypto wallet", income7dUsd: "999", transfers7d: 9, payers7d: 1 },
    ]);
    // A later refresh on the same day must not create a second line; the market row names the one used.
    const refresh = writeCapture(state, "2026-12-13", [
      { host: "rwa.example", name: "RWA", income7dUsd: "999", transfers7d: 999, payers7d: 999 },
    ]);
    writeFileSync(
      join(state, "market-series.jsonl"),
      [
        { at: day1.at, window: "7 days", snapshot: day1.snapshot, snapshotSha256: day1.sha256 },
        { at: day2.at, window: "7 days", snapshot: day2.snapshot, snapshotSha256: day2.sha256 },
      ]
        .map((row) => JSON.stringify(row))
        .join("\n") + "\n",
    );
    return run({ dir, state, out, day1, day2, refresh });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the generator writes one line per capture day and --check re-derives it", () => {
  withFixture(({ state, out }) => {
    const wrote = spawnSync(process.execPath, [SCRIPT, "--state-dir", state, "--out-dir", out], { encoding: "utf8" });
    assert.equal(wrote.status, 0, `expected exit 0, got ${wrote.status}: ${wrote.stderr}`);
    const rows = readSeries(join(out, "market-slice.generated.jsonl"));
    assert.equal(rows.length, 2, "a same-day refresh does not add a second series line");
    assert.deepEqual(rows.map((row) => row.at), ["2026-12-12", "2026-12-13"]);
    assert.equal(rows[1].sellers, 1);
    assert.equal(rows[1].income7dUsd, 47.8);
    assert.equal(rows[1].transfers7d, 798);
    assert.match(wrote.stdout, /2026-12-13 · 1 sellers \/ \$47\.80/);
    const projection = JSON.parse(readFileSync(join(out, "market-slice.generated.json"), "utf8"));
    assert.equal(projection.trend.sellers.direction, "flat");
    assert.equal(projection.trend.income7dUsd.direction, "growing");

    const checked = spawnSync(process.execPath, [SCRIPT, "--state-dir", state, "--out-dir", out, "--check"], { encoding: "utf8" });
    assert.equal(checked.status, 0, `expected exit 0, got ${checked.status}: ${checked.stderr}`);
  });
});

test("negative: --check refuses a committed line that no longer equals its capture", () => {
  withFixture(({ state, out }) => {
    const wrote = spawnSync(process.execPath, [SCRIPT, "--state-dir", state, "--out-dir", out], { encoding: "utf8" });
    assert.equal(wrote.status, 0, wrote.stderr);
    const path = join(out, "market-slice.generated.jsonl");
    const rows = readSeries(path);
    rows[1].income7dUsd = 999.99;
    writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
    const checked = spawnSync(process.execPath, [SCRIPT, "--state-dir", state, "--out-dir", out, "--check"], { encoding: "utf8" });
    assert.equal(checked.status, 10, `expected refusal exit 10, got ${checked.status}: ${checked.stderr}`);
  });
});

test("negative: a capture whose bytes do not match its snapshot hash is refused", () => {
  withFixture(({ state, out, day1 }) => {
    const file = join(state, "market-snapshots", `${day1.at}-${day1.sha256}.json.gz`);
    writeFileSync(file, gzipSync(Buffer.from(JSON.stringify([{ host: "rwa.example", name: "RWA", income7dUsd: 1 }]))));
    const wrote = spawnSync(process.execPath, [SCRIPT, "--state-dir", state, "--out-dir", out], { encoding: "utf8" });
    assert.equal(wrote.status, 10, `expected refusal exit 10, got ${wrote.status}: ${wrote.stderr}`);
    assert.match(wrote.stderr, /does not match its filename/);
  });
});

test("--check passes without the ops volume mounted, from committed bytes alone", () => {
  assert.ok(existsSync(COMMITTED_JSON), "the generated JSON projection must be committed");
  const checked = spawnSync(
    process.execPath,
    [SCRIPT, "--state-dir", join(tmpdir(), "no-such-ops-state-for-market-slice"), "--check"],
    { encoding: "utf8" },
  );
  assert.equal(checked.status, 0, `expected exit 0, got ${checked.status}: ${checked.stderr}`);
  assert.match(checked.stdout, /verified from committed bytes/);
});
