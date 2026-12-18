/**
 * **The x402 share, captured weekly at a fixed weekday and hour (#1367).**
 *
 * One hour is not a weekly point: R62 measured two adjacent hours under the same map and they disagreed
 * beyond their Wilson intervals, so a weekly series has to hold the clock slot fixed. This module is the
 * read side of that series — the committed points, their validation, and the one piece of copy the page
 * may not derive on its own: **whether a share move may be read as growth**.
 *
 * The rule the row exists for: a share is a quotient, not a level. If the share rose while the x402
 * transfer count did not rise, the move came from the denominator (all Base USDC transfers) falling. The
 * page prints the numerator and denominator beside every share, and `describeShareMove()` refuses growth
 * language unless the x402 count itself rose.
 *
 * Pure: no network, no clock, no React. The generator (`bin/x402-share-weekly.mjs`) measures the chain;
 * the committed JSON is read through `readX402ShareSeries()` so a malformed or mixed-map series fails the
 * render instead of publishing a number no one can re-derive.
 */
import {
  FRACTION_LABELS,
  formatCount,
  formatShareInterval,
  formatSharePercent,
  formatUsd,
  type ShareFractionKind,
} from "./x402-share";

export const X402_SHARE_SERIES_SCHEMA = "paystage-x402-share-series/v1";

/** The fixed clock slot: Wednesdays 02:00–03:00 UTC (the comparable point is 2026-12-16). */
export const WEEKLY_SHARE_SLOT = {
  weekday: "Wednesday",
  weekdayUtc: 3,
  hourUtc: 2,
  durationMinutes: 60,
  label: "Wednesdays 02:00–03:00 UTC",
  cron: "7 3 * * 3",
} as const;

/** R62's 826-payee map is the map this series is measured under (823 EVM-matchable, 3 Solana). */
export const SERIES_MAP_SIZE = 826;
export const SERIES_MAP_EVM_MATCHABLE = 823;
/** At least four weekly points before a series is ready; never promise an eight-point trend before it exists. */
export const SERIES_MIN_POINTS = 4;

export interface ShareSeriesPoint {
  /** UTC date of the fixed slot, `YYYY-MM-DD` — the weekly key. */
  week: string;
  window: { from: string; to: string };
  blockRange: { from: number; to: number };
  /** The payee map size this point was measured under; must agree with the series map. */
  mapSize: number;
  /** x402-known payTo transfers in the window (the numerator). */
  x402Count: number;
  /** All USDC transfers on Base in the window (the denominator). */
  allUsdcCount: number;
  /** USDC value to a known x402 payTo, and all USDC value on Base. */
  value: { x402Usd: number; allUsdcUsd: number };
  shareByCount: number;
  shareByValue: number;
  countInterval: [number, number];
  valueInterval: [number, number];
  chunks: number;
  failedChunks: number;
  partial: boolean;
  endpoints: string[];
  fromBlockTime: string;
  toBlockTime: string;
  blockSeconds: number;
  measuredAt: string;
}

export interface ShareSeries {
  schema: string;
  generatedAt: string;
  slot: {
    weekday: string;
    weekdayUtc: number;
    hourUtc: number;
    durationMinutes: number;
    label: string;
    cron: string;
  };
  map: {
    name: string;
    knownPayees: number;
    evmMatchable: number;
    watchlist: string;
    floor: boolean;
    statement: string;
  };
  asset: { address: string; symbol: string; network: string; decimals: number; usdPeg: string };
  method: string;
  points: ShareSeriesPoint[];
}

const TOLERANCE = 1e-9;
const HOUR_MS = 3_600_000;

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function checkInterval(interval: unknown, share: number, label: string): string | null {
  if (!Array.isArray(interval) || interval.length !== 2 || !isFiniteNumber(interval[0]) || !isFiniteNumber(interval[1])) {
    return `${label}: interval is not a pair of numbers`;
  }
  const [low, high] = interval as [number, number];
  if (!(low <= share && share <= high)) return `${label}: share is outside its interval`;
  return null;
}

function validatePoint(point: ShareSeriesPoint, index: number, map: ShareSeries["map"], slot: ShareSeries["slot"]): string[] {
  const problems: string[] = [];
  const at = `point ${index + 1}${point?.week ? ` (${point.week})` : ""}`;
  if (typeof point?.week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(point.week)) {
    problems.push(`${at}: week is not YYYY-MM-DD`);
  }
  if (!isIsoTimestamp(point?.window?.from) || !isIsoTimestamp(point?.window?.to)) {
    problems.push(`${at}: window is not a pair of ISO timestamps`);
    return problems;
  }
  const from = Date.parse(point.window.from);
  const to = Date.parse(point.window.to);
  if (to - from !== slot.durationMinutes * 60_000) {
    problems.push(`${at}: window is ${(to - from) / 60_000} minutes, not ${slot.durationMinutes}`);
  }
  const fromDate = new Date(from);
  if (fromDate.getUTCDay() !== slot.weekdayUtc) problems.push(`${at}: window does not start on ${slot.weekday} UTC`);
  if (fromDate.getUTCHours() !== slot.hourUtc || fromDate.getUTCMinutes() !== 0) {
    problems.push(`${at}: window does not start at ${String(slot.hourUtc).padStart(2, "0")}:00 UTC`);
  }
  if (point.week !== new Date(from).toISOString().slice(0, 10)) problems.push(`${at}: week does not match the window's UTC date`);
  if (!isIsoTimestamp(point?.measuredAt)) problems.push(`${at}: measuredAt is not a timestamp`);
  if (!point?.blockRange || !isInteger(point.blockRange.from) || !isInteger(point.blockRange.to) || point.blockRange.from <= 0 || point.blockRange.to < point.blockRange.from) {
    problems.push(`${at}: block range is invalid`);
  }
  if (!isInteger(point?.mapSize) || point.mapSize <= 0) problems.push(`${at}: map size is not positive`);
  else if (point.mapSize !== map.knownPayees) problems.push(`${at}: map size ${point.mapSize} does not match the series map ${map.knownPayees}`);
  if (!isInteger(point?.x402Count) || point.x402Count < 0) problems.push(`${at}: x402 count is not a non-negative integer`);
  if (!isInteger(point?.allUsdcCount) || point.allUsdcCount <= 0) problems.push(`${at}: all-USDC count is not a positive integer`);
  if (isInteger(point?.x402Count) && isInteger(point?.allUsdcCount) && point.x402Count > point.allUsdcCount) {
    problems.push(`${at}: x402 count exceeds all-USDC count`);
  }
  if (isInteger(point?.x402Count) && isInteger(point?.allUsdcCount) && point.allUsdcCount > 0) {
    if (Math.abs(point.shareByCount - point.x402Count / point.allUsdcCount) > TOLERANCE) {
      problems.push(`${at}: count share does not re-derive from x402Count/allUsdcCount`);
    }
  }
  if (!isFiniteNumber(point?.value?.x402Usd) || point.value.x402Usd < 0) problems.push(`${at}: x402 USD value is invalid`);
  if (!isFiniteNumber(point?.value?.allUsdcUsd) || point.value.allUsdcUsd <= 0) problems.push(`${at}: all-USDC USD value is invalid`);
  if (isFiniteNumber(point?.value?.x402Usd) && isFiniteNumber(point?.value?.allUsdcUsd) && point.value.allUsdcUsd > 0) {
    if (point.value.x402Usd > point.value.allUsdcUsd) problems.push(`${at}: x402 USD value exceeds all-USDC USD value`);
    if (Math.abs(point.shareByValue - point.value.x402Usd / point.value.allUsdcUsd) > Math.max(TOLERANCE, Math.abs(point.shareByValue) * 1e-6)) {
      problems.push(`${at}: value share does not re-derive from x402Usd/allUsdcUsd`);
    }
  }
  const countProblem = checkInterval(point?.countInterval, point?.shareByCount, `${at}: count`);
  if (countProblem) problems.push(countProblem);
  const valueProblem = checkInterval(point?.valueInterval, point?.shareByValue, `${at}: value`);
  if (valueProblem) problems.push(valueProblem);
  if (!isInteger(point?.chunks) || point.chunks <= 0) problems.push(`${at}: chunks is not positive`);
  if (!isInteger(point?.failedChunks) || point.failedChunks < 0) problems.push(`${at}: failedChunks is not non-negative`);
  if (isInteger(point?.chunks) && isInteger(point?.failedChunks) && point.failedChunks > point.chunks) {
    problems.push(`${at}: failedChunks exceeds chunks`);
  }
  if (typeof point?.partial !== "boolean") problems.push(`${at}: partial is not a boolean`);
  else if (point.partial !== (isInteger(point.failedChunks) && point.failedChunks > 0)) {
    problems.push(`${at}: partial does not agree with failedChunks`);
  }
  if (!Array.isArray(point?.endpoints) || point.endpoints.length === 0) problems.push(`${at}: no endpoint named`);
  return problems;
}

/**
 * Read and validate the committed weekly series. Throws with the first list of problems rather than letting
 * a mixed-map or half-written point render a share the page cannot explain.
 */
export function readX402ShareSeries(input: unknown): ShareSeries {
  if (input === null || typeof input !== "object") throw new Error("x402 share series: not an object");
  const series = input as ShareSeries;
  if (series.schema !== X402_SHARE_SERIES_SCHEMA) {
    throw new Error(`x402 share series: schema is "${String(series.schema)}", not ${X402_SHARE_SERIES_SCHEMA}`);
  }
  if (!series.slot || series.slot.weekdayUtc !== WEEKLY_SHARE_SLOT.weekdayUtc || series.slot.hourUtc !== WEEKLY_SHARE_SLOT.hourUtc || series.slot.durationMinutes !== WEEKLY_SHARE_SLOT.durationMinutes) {
    throw new Error(`x402 share series: slot is not the fixed ${WEEKLY_SHARE_SLOT.label} window`);
  }
  if (!series.map || !isInteger(series.map.knownPayees) || series.map.knownPayees <= 0) {
    throw new Error("x402 share series: map size is missing");
  }
  if (series.map.floor !== true) throw new Error("x402 share series: map coverage is not stated as a floor");
  if (typeof series.map.statement !== "string" || !/floor/i.test(series.map.statement)) {
    throw new Error("x402 share series: map statement does not say the share is a floor");
  }
  if (!Array.isArray(series.points) || series.points.length === 0) {
    throw new Error("x402 share series: no points");
  }
  const problems: string[] = [];
  const seenWeeks = new Set<string>();
  let previous: ShareSeriesPoint | null = null;
  for (const [index, point] of series.points.entries()) {
    problems.push(...validatePoint(point, index, series.map, series.slot));
    if (typeof point?.week === "string") {
      if (seenWeeks.has(point.week)) problems.push(`point ${index + 1}: duplicate week ${point.week}`);
      seenWeeks.add(point.week);
    }
    if (previous && isIsoTimestamp(previous.window?.from) && isIsoTimestamp(point?.window?.from)) {
      const gapDays = (Date.parse(point.window.from) - Date.parse(previous.window.from)) / 86_400_000;
      if (!(gapDays > 0)) problems.push(`point ${index + 1}: points are not in ascending week order`);
      else if (gapDays % 7 !== 0) problems.push(`point ${index + 1}: ${gapDays} days after the previous point — not a whole number of weeks`);
    }
    previous = point;
  }
  if (problems.length > 0) {
    throw new Error(`x402 share series: ${problems[0]}${problems.length > 1 ? ` (+${problems.length - 1} more)` : ""}`);
  }
  return series;
}

/** A published weekly fraction: numerator and denominator first, percentage only inside the parenthetical. */
export interface SeriesFraction {
  kind: ShareFractionKind;
  numeratorText: string;
  denominatorText: string;
  text: string;
  percent: string;
  interval: string;
  numeratorLabel: string;
  denominatorLabel: string;
}

/** Derive one point's fraction from its own counts and sums; throws if the sides do not re-derive. */
export function pointFraction(point: ShareSeriesPoint, kind: ShareFractionKind): SeriesFraction {
  const labels = FRACTION_LABELS[kind];
  if (!labels) throw new Error(`x402 share series: "${kind}" is not a published fraction`);
  if (kind === "count") {
    if (!Number.isInteger(point.x402Count) || !Number.isInteger(point.allUsdcCount) || point.allUsdcCount <= 0) {
      throw new Error("x402 share series: the count fraction is not a pair of whole numbers");
    }
    if (point.x402Count > point.allUsdcCount) throw new Error("x402 share series: the count fraction does not add up");
    return {
      kind,
      numeratorText: formatCount(point.x402Count),
      denominatorText: formatCount(point.allUsdcCount),
      text: `${formatCount(point.x402Count)} of ${formatCount(point.allUsdcCount)}`,
      percent: formatSharePercent(point.shareByCount),
      interval: formatShareInterval(point.countInterval),
      numeratorLabel: labels.numerator,
      denominatorLabel: labels.denominator,
    };
  }
  if (!Number.isFinite(point.value?.x402Usd) || !Number.isFinite(point.value?.allUsdcUsd) || point.value.allUsdcUsd <= 0) {
    throw new Error("x402 share series: the value fraction is not a pair of finite sums");
  }
  return {
    kind,
    numeratorText: formatUsd(point.value.x402Usd),
    denominatorText: formatUsd(point.value.allUsdcUsd),
    text: `${formatUsd(point.value.x402Usd)} of ${formatUsd(point.value.allUsdcUsd)}`,
    percent: formatSharePercent(point.shareByValue),
    interval: formatShareInterval(point.valueInterval),
    numeratorLabel: labels.numerator,
    denominatorLabel: labels.denominator,
  };
}

export interface ShareMove {
  fromWeek: string;
  toWeek: string;
  shareFrom: number;
  shareTo: number;
  shareDeltaPp: number;
  x402CountFrom: number;
  x402CountTo: number;
  x402CountDelta: number;
  x402CountPercent: number | null;
  allUsdcFrom: number;
  allUsdcTo: number;
  allUsdcDelta: number;
  allUsdcPercent: number | null;
  shareDirection: "up" | "down" | "flat";
  x402CountDirection: "rose" | "fell" | "flat";
  allUsdcDirection: "rose" | "fell" | "flat";
  /** True only when the x402 transfer count itself rose. */
  countRose: boolean;
  /** The only case in which a share move may be called growth. */
  growthLanguageAllowed: boolean;
  sentence: string;
}

function signedPercent(previous: number, current: number): string | null {
  if (previous === 0) return null;
  const pct = ((current - previous) / previous) * 100;
  const fixed = Math.abs(pct) >= 100 ? pct.toFixed(0) : pct.toFixed(1);
  const sign = pct > 0 ? "+" : pct < 0 ? "−" : "";
  return `${sign}${fixed.replace("-", "")}%`;
}

function percentClause(previous: number, current: number): string {
  const text = signedPercent(previous, current);
  return text ? `, ${text}` : "";
}

/**
 * **The movement sentence, derived from the two points — the rule against reading a share move as growth.**
 *
 * When the share rose but the x402 transfer count did not, the sentence names the count and the denominator
 * and says the higher share came from the denominator. Growth wording is only ever emitted when the x402
 * count itself rose; `growthLanguageAllowed` carries that fact for the guard.
 */
export function describeShareMove(previous: ShareSeriesPoint, current: ShareSeriesPoint): ShareMove {
  if (!(current.window.from > previous.window.from)) throw new Error("x402 share series: the second point is not after the first");
  const shareDeltaPp = (current.shareByCount - previous.shareByCount) * 100;
  const x402CountDelta = current.x402Count - previous.x402Count;
  const allUsdcDelta = current.allUsdcCount - previous.allUsdcCount;
  const shareDirection = shareDeltaPp > 0 ? "up" : shareDeltaPp < 0 ? "down" : "flat";
  const x402CountDirection = x402CountDelta > 0 ? "rose" : x402CountDelta < 0 ? "fell" : "flat";
  const allUsdcDirection = allUsdcDelta > 0 ? "rose" : allUsdcDelta < 0 ? "fell" : "flat";
  const countRose = x402CountDelta > 0;
  const shareWord = shareDirection === "up" ? "higher" : shareDirection === "down" ? "lower" : "unchanged";
  const countWord = x402CountDirection === "rose" ? "rose" : x402CountDirection === "fell" ? "fell" : "was flat";
  const allWord = allUsdcDirection === "rose" ? "increased" : allUsdcDirection === "fell" ? "decreased" : "was flat";
  const currentFraction = pointFraction(current, "count");
  const previousFraction = pointFraction(previous, "count");
  const denominatorNote =
    shareDirection === "up" && !countRose
      ? " The higher share came from the denominator, not from more x402 transfers."
      : "";
  const sentence =
    `From ${previous.week} to ${current.week}, the x402-known payTo transfer count ${countWord} from ` +
    `${formatCount(previous.x402Count)} to ${formatCount(current.x402Count)}${percentClause(previous.x402Count, current.x402Count)}, ` +
    `and all Base USDC transfers ${allWord} from ${formatCount(previous.allUsdcCount)} to ${formatCount(current.allUsdcCount)}` +
    `${percentClause(previous.allUsdcCount, current.allUsdcCount)}. ` +
    `The share is ${shareWord}: ${currentFraction.text} (${currentFraction.percent}), from ` +
    `${previousFraction.text} (${previousFraction.percent}).${denominatorNote}`;
  return {
    fromWeek: previous.week,
    toWeek: current.week,
    shareFrom: previous.shareByCount,
    shareTo: current.shareByCount,
    shareDeltaPp,
    x402CountFrom: previous.x402Count,
    x402CountTo: current.x402Count,
    x402CountDelta,
    x402CountPercent: signedPercent(previous.x402Count, current.x402Count) === null
      ? null
      : ((current.x402Count - previous.x402Count) / previous.x402Count) * 100,
    allUsdcFrom: previous.allUsdcCount,
    allUsdcTo: current.allUsdcCount,
    allUsdcDelta,
    allUsdcPercent: signedPercent(previous.allUsdcCount, current.allUsdcCount) === null
      ? null
      : ((current.allUsdcCount - previous.allUsdcCount) / previous.allUsdcCount) * 100,
    shareDirection,
    x402CountDirection,
    allUsdcDirection,
    countRose,
    growthLanguageAllowed: countRose,
    sentence,
  };
}

/** The latest movement sentence, or null until two points exist (a delta against nothing is not a trend). */
export function latestShareMove(series: ShareSeries): ShareMove | null {
  if (series.points.length < 2) return null;
  return describeShareMove(series.points[series.points.length - 2]!, series.points[series.points.length - 1]!);
}

/** The readiness sentence: four points at the fixed slot before the series is called ready. */
export function seriesReadiness(series: ShareSeries): { count: number; required: number; ready: boolean; text: string } {
  const count = series.points.length;
  const ready = count >= SERIES_MIN_POINTS;
  const text = ready
    ? `${count} weekly point${count === 1 ? "" : "s"} at ${series.slot.label} under the ${series.map.knownPayees}-payee map.`
    : `${count} of ${SERIES_MIN_POINTS} weekly points collected at ${series.slot.label} under the ${series.map.knownPayees}-payee map; the series is not ready for a comparison yet.`;
  return { count, required: SERIES_MIN_POINTS, ready, text };
}

/** Duration formatting helper shared by the page: the point's UTC window, both boundaries. */
export function pointWindow(point: ShareSeriesPoint): string {
  const clock = (iso: string) => new Date(Date.parse(iso)).toISOString().slice(11, 16);
  return `${clock(point.window.from)}–${clock(point.window.to)} UTC`;
}

/** Guard helper: true when a text contains growth language. The page may not when the x402 count did not rise. */
export function containsGrowthLanguage(text: string): boolean {
  return /\b(?:grow|grows|grew|grown|growing|growth|rising|rose)\b/i.test(text);
}

export { formatCount, formatSharePercent, formatUsd, HOUR_MS };
