#!/usr/bin/env node
/**
 * Capture **one weekly point of the x402 share** at a fixed weekday and hour (#1367).
 *
 *   node bin/x402-share-weekly.mjs                # the last completed Wed 02:00–03:00 UTC window
 *   node bin/x402-share-weekly.mjs --slot 2026-12-09
 *   node bin/x402-share-weekly.mjs --check        # validate the committed series offline
 *
 * The fixed slot is **Wednesday 02:00–03:00 UTC** (`SLOT_WEEKDAY_UTC = 3`, `SLOT_HOUR_UTC = 2`): R62's
 * comparable point is 2026-12-16, and two adjacent hours disagree beyond their intervals, so the series
 * only compares the same hour. The measurement itself is `bin/x402-share.mjs` over the 826-payee map
 * (`payto-watchlist-826.generated.json`); this script turns window A into a point (window, block range,
 * map size, x402 count, all-USDC count, value) and appends or replaces that week in the series file.
 *
 * Exit 0 written/valid · 1 validation failed · 2 measurement/RPC failure · 64 usage.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SERIES_SCHEMA = "paystage-x402-share-series/v1";

/** The fixed weekly slot: Wednesday, 02:00 UTC, one hour. */
const SLOT_WEEKDAY_UTC = 3;
const SLOT_WEEKDAY = "Wednesday";
const SLOT_HOUR_UTC = 2;
const SLOT_DURATION_MINUTES = 60;
const SLOT_LABEL = "Wednesdays 02:00–03:00 UTC";
const SLOT_CRON = "7 3 * * 3";
/** The map every point is measured under (#1367: the 826-payee map from R62). */
const MAP_SIZE = 826;
const MAP_EVM_MATCHABLE = 823;
const WATCHLIST_DEFAULT = "apps/console/src/lib/payto-watchlist-826.generated.json";
const SERIES_DEFAULT = "apps/console/src/lib/x402-share-series.generated.json";

const argv = process.argv.slice(2);
const value = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const KNOWN = new Set(["--slot", "--series", "--watchlist", "--measurement", "--out", "--check", "--help", "-h"]);
const HELP = `usage: x402-share-weekly.mjs [--slot YYYY-MM-DD] [--series FILE] [--watchlist FILE] [--measurement FILE] [--check]
  --slot YYYY-MM-DD  a Wednesday slot to capture (default: the last completed Wed 02:00–03:00 UTC)
  --series FILE      weekly series JSON (default ${SERIES_DEFAULT})
  --watchlist FILE   payee map (default ${WATCHLIST_DEFAULT})
  --measurement FILE reuse a saved x402-share.mjs output for this slot instead of calling the RPC
  --out FILE         write to FILE instead of the series path (with --measurement)
  --check            validate the committed series offline; no network
exit: 0 written/valid · 1 validation failed · 2 measurement failed · 64 usage`;

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith("--") && !KNOWN.has(argv[i])) {
    console.error(`x402-share-weekly: unknown option ${argv[i]}`);
    process.exit(64);
  }
}

const SERIES_PATH = resolve(process.cwd(), value("--out") ?? value("--series") ?? join(ROOT, SERIES_DEFAULT));
const WATCHLIST_PATH = resolve(process.cwd(), value("--watchlist") ?? join(ROOT, WATCHLIST_DEFAULT));

const TOLERANCE = 1e-9;
const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}
function isInteger(v) {
  return typeof v === "number" && Number.isInteger(v);
}
function isIso(v) {
  return typeof v === "string" && Number.isFinite(Date.parse(v));
}

/** Validate the series the same way `readX402ShareSeries()` validates it for the page. */
function validateSeries(series) {
  const problems = [];
  if (!series || typeof series !== "object") return ["series is not an object"];
  if (series.schema !== SERIES_SCHEMA) problems.push(`schema is "${series.schema}", not ${SERIES_SCHEMA}`);
  const slot = series.slot ?? {};
  if (slot.weekdayUtc !== SLOT_WEEKDAY_UTC || slot.hourUtc !== SLOT_HOUR_UTC || slot.durationMinutes !== SLOT_DURATION_MINUTES) {
    problems.push(`slot is not the fixed ${SLOT_LABEL} window`);
  }
  if (!series.map || !isInteger(series.map.knownPayees) || series.map.knownPayees <= 0) problems.push("map size is missing");
  if (series.map?.floor !== true) problems.push("map coverage is not stated as a floor");
  if (typeof series.map?.statement !== "string" || !/floor/i.test(series.map.statement)) problems.push("map statement does not say the share is a floor");
  if (!Array.isArray(series.points) || series.points.length === 0) {
    problems.push("no points");
    return problems;
  }
  const seen = new Set();
  let previous = null;
  for (const [index, point] of series.points.entries()) {
    const at = `point ${index + 1}${point?.week ? ` (${point.week})` : ""}`;
    if (typeof point?.week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(point.week)) problems.push(`${at}: week is not YYYY-MM-DD`);
    if (!isIso(point?.window?.from) || !isIso(point?.window?.to)) {
      problems.push(`${at}: window is not a pair of ISO timestamps`);
      continue;
    }
    const from = Date.parse(point.window.from);
    const to = Date.parse(point.window.to);
    if (to - from !== SLOT_DURATION_MINUTES * 60_000) problems.push(`${at}: window is not ${SLOT_DURATION_MINUTES} minutes`);
    const fromDate = new Date(from);
    if (fromDate.getUTCDay() !== SLOT_WEEKDAY_UTC) problems.push(`${at}: window does not start on ${SLOT_WEEKDAY} UTC`);
    if (fromDate.getUTCHours() !== SLOT_HOUR_UTC || fromDate.getUTCMinutes() !== 0) problems.push(`${at}: window does not start at 02:00 UTC`);
    if (point.week !== new Date(from).toISOString().slice(0, 10)) problems.push(`${at}: week does not match the window's UTC date`);
    if (!isIso(point?.measuredAt)) problems.push(`${at}: measuredAt is not a timestamp`);
    if (!point?.blockRange || !isInteger(point.blockRange.from) || !isInteger(point.blockRange.to) || point.blockRange.from <= 0 || point.blockRange.to < point.blockRange.from) {
      problems.push(`${at}: block range is invalid`);
    }
    if (!isInteger(point?.mapSize) || point.mapSize <= 0) problems.push(`${at}: map size is not positive`);
    else if (point.mapSize !== series.map?.knownPayees) problems.push(`${at}: map size ${point.mapSize} does not match the series map ${series.map?.knownPayees}`);
    if (!isInteger(point?.x402Count) || point.x402Count < 0) problems.push(`${at}: x402 count is not a non-negative integer`);
    if (!isInteger(point?.allUsdcCount) || point.allUsdcCount <= 0) problems.push(`${at}: all-USDC count is not a positive integer`);
    if (isInteger(point?.x402Count) && isInteger(point?.allUsdcCount) && point.x402Count > point.allUsdcCount) problems.push(`${at}: x402 count exceeds all-USDC count`);
    if (isInteger(point?.x402Count) && isInteger(point?.allUsdcCount) && point.allUsdcCount > 0) {
      if (Math.abs(point.shareByCount - point.x402Count / point.allUsdcCount) > TOLERANCE) problems.push(`${at}: count share does not re-derive`);
    }
    if (!isFiniteNumber(point?.value?.x402Usd) || point.value.x402Usd < 0) problems.push(`${at}: x402 USD value is invalid`);
    if (!isFiniteNumber(point?.value?.allUsdcUsd) || point.value.allUsdcUsd <= 0) problems.push(`${at}: all-USDC USD value is invalid`);
    if (isFiniteNumber(point?.value?.x402Usd) && isFiniteNumber(point?.value?.allUsdcUsd) && point.value.allUsdcUsd > 0) {
      if (point.value.x402Usd > point.value.allUsdcUsd) problems.push(`${at}: x402 USD value exceeds all-USDC USD value`);
      if (Math.abs(point.shareByValue - point.value.x402Usd / point.value.allUsdcUsd) > Math.max(TOLERANCE, Math.abs(point.shareByValue) * 1e-6)) {
        problems.push(`${at}: value share does not re-derive`);
      }
    }
    for (const [side, interval, share] of [
      ["count", point?.countInterval, point?.shareByCount],
      ["value", point?.valueInterval, point?.shareByValue],
    ]) {
      if (!Array.isArray(interval) || interval.length !== 2 || !isFiniteNumber(interval[0]) || !isFiniteNumber(interval[1])) problems.push(`${at}: ${side} interval is not a pair of numbers`);
      else if (!(interval[0] <= share && share <= interval[1])) problems.push(`${at}: ${side} share is outside its interval`);
    }
    if (!isInteger(point?.chunks) || point.chunks <= 0) problems.push(`${at}: chunks is not positive`);
    if (!isInteger(point?.failedChunks) || point.failedChunks < 0) problems.push(`${at}: failedChunks is not non-negative`);
    if (isInteger(point?.chunks) && isInteger(point?.failedChunks) && point.failedChunks > point.chunks) problems.push(`${at}: failedChunks exceeds chunks`);
    if (typeof point?.partial !== "boolean") problems.push(`${at}: partial is not a boolean`);
    else if (point.partial !== (isInteger(point.failedChunks) && point.failedChunks > 0)) problems.push(`${at}: partial does not agree with failedChunks`);
    if (!Array.isArray(point?.endpoints) || point.endpoints.length === 0) problems.push(`${at}: no endpoint named`);
    if (typeof point?.week === "string") {
      if (seen.has(point.week)) problems.push(`${at}: duplicate week`);
      seen.add(point.week);
    }
    if (previous && isIso(previous.window?.from) && isIso(point?.window?.from)) {
      const gapDays = (Date.parse(point.window.from) - Date.parse(previous.window.from)) / 86_400_000;
      if (!(gapDays > 0)) problems.push(`${at}: points are not in ascending week order`);
      else if (gapDays % 7 !== 0) problems.push(`${at}: ${gapDays} days after the previous point — not a whole number of weeks`);
    }
    previous = point;
  }
  return problems;
}

/** Resolve a `--slot YYYY-MM-DD` (or the last completed Wednesday) to its UTC hour window. */
function resolveSlot(now = Date.now()) {
  const requested = value("--slot");
  let dayStart;
  if (requested) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(requested)) fail(64, "x402-share-weekly: --slot must be YYYY-MM-DD");
    dayStart = Date.parse(`${requested}T00:00:00Z`);
    if (!Number.isFinite(dayStart) || new Date(dayStart).toISOString().slice(0, 10) !== requested) {
      fail(64, `x402-share-weekly: --slot ${requested} is not a real date`);
    }
    if (new Date(dayStart).getUTCDay() !== SLOT_WEEKDAY_UTC) {
      fail(64, `x402-share-weekly: --slot ${requested} is not a ${SLOT_WEEKDAY} — the fixed slot is ${SLOT_LABEL}`);
    }
  } else {
    const nowDate = new Date(now);
    const midnight = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());
    const endToday = midnight + SLOT_HOUR_UTC * 3_600_000 + SLOT_DURATION_MINUTES * 60_000;
    const daysSinceWednesday = (nowDate.getUTCDay() - SLOT_WEEKDAY_UTC + 7) % 7;
    dayStart = midnight - daysSinceWednesday * 86_400_000;
    if (daysSinceWednesday === 0 && now < endToday) dayStart -= 7 * 86_400_000;
  }
  const startMs = dayStart + SLOT_HOUR_UTC * 3_600_000;
  const endMs = startMs + SLOT_DURATION_MINUTES * 60_000;
  if (endMs > now) fail(64, `x402-share-weekly: the slot ending ${new Date(endMs).toISOString()} has not completed yet`);
  return {
    week: new Date(dayStart).toISOString().slice(0, 10),
    startMs,
    endMs,
    from: new Date(startMs).toISOString(),
    to: new Date(endMs).toISOString(),
  };
}

function readJson(path, label) {
  if (!existsSync(path)) fail(2, `x402-share-weekly: ${label} not found at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `x402-share-weekly: ${label} at ${path} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (argv.includes("--check")) {
  const series = readJson(SERIES_PATH, "series");
  const problems = validateSeries(series);
  if (problems.length > 0) {
    console.error("x402-share-weekly --check: FAIL");
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(
    `x402-share-weekly --check: ok (${series.points.length} weekly points at ${series.slot.label}, ${series.map.knownPayees}-payee map)`,
  );
  process.exit(0);
}

const slot = resolveSlot();
const watchlist = readJson(WATCHLIST_PATH, "watchlist");
if (!Array.isArray(watchlist.addresses) || watchlist.addresses.length === 0) {
  fail(2, "x402-share-weekly: the watchlist holds no addresses");
}

/** Run the same measurement the published figure uses, for the fixed slot. */
let measurement;
const measurementFlag = value("--measurement");
if (measurementFlag) {
  measurement = readJson(resolve(process.cwd(), measurementFlag), "measurement");
} else {
  const scratch = mkdtempSync(join(tmpdir(), "x402-share-weekly-"));
  const outFile = join(scratch, "measurement.json");
  try {
    const result = spawnSync(
      process.execPath,
      [join(ROOT, "bin/x402-share.mjs"), "--at", slot.to, "--watchlist", WATCHLIST_PATH, "--out", outFile],
      { encoding: "utf8", timeout: 1_200_000 },
    );
    if (result.status !== 0) {
      fail(2, `x402-share-weekly: measurement failed (exit ${result.status ?? "?"})\n${result.stderr ?? ""}${result.stdout ?? ""}`);
    }
    measurement = readJson(outFile, "measurement");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const windowA = Array.isArray(measurement?.windows) ? measurement.windows.find((w) => w.id === "A") : undefined;
if (!windowA) fail(2, "x402-share-weekly: the measurement has no window A");
if (windowA.from !== slot.from || windowA.to !== slot.to) {
  fail(2, `x402-share-weekly: window A is ${windowA.from}..${windowA.to}, not the fixed slot ${slot.from}..${slot.to}`);
}
const mapSize = measurement?.coverage?.knownPayees ?? watchlist.addresses.length;
if (mapSize !== watchlist.addresses.length) {
  fail(2, `x402-share-weekly: measurement names ${mapSize} payees but the watchlist holds ${watchlist.addresses.length}`);
}
if (mapSize !== MAP_SIZE) {
  fail(2, `x402-share-weekly: refusing a point under a ${mapSize}-payee map — the series is measured under the ${MAP_SIZE}-payee map`);
}

const point = {
  week: slot.week,
  window: { from: windowA.from, to: windowA.to },
  blockRange: { from: windowA.fromBlock, to: windowA.toBlock },
  mapSize,
  x402Count: windowA.known?.count,
  allUsdcCount: windowA.transfers1h ?? windowA.transfers,
  value: { x402Usd: windowA.known?.usd, allUsdcUsd: windowA.total?.usd },
  shareByCount: windowA.shareByCount,
  shareByValue: windowA.shareByValue,
  countInterval: windowA.countInterval,
  valueInterval: windowA.valueInterval,
  chunks: windowA.chunks,
  failedChunks: windowA.failedChunks,
  partial: windowA.partial,
  endpoints: windowA.endpoints,
  fromBlockTime: windowA.fromBlockTime,
  toBlockTime: windowA.toBlockTime,
  blockSeconds: windowA.blockSeconds,
  measuredAt: measurement.generatedAt,
};

const existing = existsSync(SERIES_PATH) ? readJson(SERIES_PATH, "series") : null;
let series;
if (existing) {
  const problems = validateSeries(existing);
  if (problems.length > 0) {
    fail(1, `x402-share-weekly: the existing series at ${SERIES_PATH} is invalid:\n  - ${problems.join("\n  - ")}`);
  }
  if (existing.map.knownPayees !== mapSize) {
    fail(1, `x402-share-weekly: existing series map is ${existing.map.knownPayees} payees, this measurement is ${mapSize}`);
  }
  series = existing;
  series.generatedAt = new Date().toISOString();
  series.points = series.points.filter((p) => p.week !== point.week);
  series.points.push(point);
  series.points.sort((a, b) => a.window.from.localeCompare(b.window.from));
} else {
  series = {
    schema: SERIES_SCHEMA,
    generatedAt: new Date().toISOString(),
    slot: {
      weekday: SLOT_WEEKDAY,
      weekdayUtc: SLOT_WEEKDAY_UTC,
      hourUtc: SLOT_HOUR_UTC,
      durationMinutes: SLOT_DURATION_MINUTES,
      label: SLOT_LABEL,
      cron: SLOT_CRON,
    },
    map: {
      name: `${MAP_SIZE}-payee map`,
      knownPayees: MAP_SIZE,
      evmMatchable: MAP_EVM_MATCHABLE,
      watchlist: WATCHLIST_DEFAULT,
      floor: true,
      statement: `${MAP_SIZE} known x402 payees (${MAP_EVM_MATCHABLE} EVM addresses that can match Base logs, 3 Solana addresses kept in the map size) — a partial map. A transfer to a real x402 seller outside this map counts as other, and a known payTo can also receive non-x402 USDC, so this is the share of USDC transfers to known x402 addresses: a floor on the true share, not a count of verified x402 calls.`,
    },
    asset: measurement.asset,
    method:
      `Weekly point measured by bin/x402-share.mjs over USDC on Base (${measurement.asset?.address ?? "USDC"}), one eth_getLogs filter per chunk, joined locally against the committed ${MAP_SIZE}-payee map. ` +
      `Fixed slot: ${SLOT_LABEL} (the window is located by timestamp, not by block count). Every point carries its block range, x402 count, all-USDC count and value so a share is always read with its numerator and denominator.`,
    points: [point],
  };
}

const problems = validateSeries(series);
if (problems.length > 0) {
  fail(1, `x402-share-weekly: the series it just built is not self-consistent:\n  - ${problems.join("\n  - ")}`);
}
const temporary = `${SERIES_PATH}.tmp`;
try {
  writeFileSync(temporary, `${JSON.stringify(series, null, 2)}\n`, "utf8");
  renameSync(temporary, SERIES_PATH);
} catch (error) {
  rmSync(temporary, { force: true });
  fail(2, `x402-share-weekly: cannot write ${SERIES_PATH}: ${error instanceof Error ? error.message : String(error)}`);
}
console.log(
  `x402-share-weekly: wrote ${SERIES_PATH}\n` +
    `  ${point.week} ${point.window.from}..${point.window.to} blocks ${point.blockRange.from}..${point.blockRange.to}: ` +
    `${point.x402Count}/${point.allUsdcCount} transfers (${(point.shareByCount * 100).toFixed(4)}%), ` +
    `$${point.value.x402Usd.toFixed(2)}/$${point.value.allUsdcUsd.toFixed(2)} value; ${series.points.length} weekly points`,
);
