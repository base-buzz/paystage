/**
 * #1861 / R820 — a 30-day sum from fewer than 30 consecutive daily counts, from overlapping
 * 7-day windows, or a scaled distinct-payer number is refused.
 *
 * R820 (measured 2026-12-22 NZDT; `docs/research/r820-thirty-day-sum-not-computable.md`) read
 * the held market series: 14 daily rows over 20 days (2026-11-30..2026-12-20), 11
 * consecutive-day pairs, and **every row is a 7-day window** (`transfers7d`,
 * `income7dCounted`, `payerAddresses7d`). The ×30/7 proxy over those rows ranges
 * $1.92M–$4.28M income and 12.19M–22.21M transfers, and distinct payers cannot be scaled
 * at all (overlap unknown). A trailing 30-day sum needs 30 consecutive daily counts (or the
 * observatory's own 30-day stat). This module is the pure decision a check, a claims table
 * or a page can call; it types no published number.
 *
 * The rules, in order:
 *   1. a distinct-payer number is never a scaled 7-day figure — refused as
 *      `scaled-distinct-payers`; it is not a sum either (`distinct-payers-not-additive`);
 *   2. an additive 30-day sum needs 30 consecutive calendar days of daily counts — fewer is
 *      `fewer-than-30-daily-counts`;
 *   3. overlapping windows (two rows whose windows overlap, e.g. 7-day windows on
 *      consecutive dates) are `overlapping-windows` even when there are 30 rows.
 *
 * No network, no clock. Fixtures in `apps/console/tests/fixtures/market-thirty-day.json`.
 */

/** The R820 source and the date it was read; never re-derived from memory. */
export const R820_SOURCE = {
  id: "R820",
  file: "docs/research/r820-thirty-day-sum-not-computable.md",
  json: "docs/research/r820-thirty-day-sum-2026-12-22.json",
  readDate: "2026-12-22",
  measured: "2026-12-22 NZDT",
};

/** A trailing 30-day sum needs a count for each of 30 consecutive daily dates. */
export const THIRTY_DAY_MIN_DAILY_COUNTS = 30;

/** The window the held series uses for every row (R820). */
export const HELD_SERIES_WINDOW_DAYS = 7;

const DAY_MS = 86_400_000;

export const THIRTY_DAY_REFUSAL_CODES = Object.freeze({
  fewerThan30DailyCounts: "fewer-than-30-daily-counts",
  overlappingWindows: "overlapping-windows",
  scaledDistinctPayers: "scaled-distinct-payers",
  distinctPayersNotAdditive: "distinct-payers-not-additive",
});

function addDays(date, delta) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);
}

function dayDiff(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function isIsoDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function positiveNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function toMillions(value) {
  return (value / 1_000_000).toFixed(2);
}

function usdRange(values) {
  const sorted = values.filter((value) => Number.isFinite(value));
  if (sorted.length === 0) return null;
  const scaled = sorted.map((value) => (value * 30) / 7);
  return `$${toMillions(Math.min(...scaled))}M–$${toMillions(Math.max(...scaled))}M`;
}

function countRange(values) {
  const sorted = values.filter((value) => Number.isFinite(value));
  if (sorted.length === 0) return null;
  const scaled = sorted.map((value) => (value * 30) / 7);
  return `${toMillions(Math.min(...scaled))}M–${toMillions(Math.max(...scaled))}M`;
}

/**
 * Normalise the rows of a claim into dated rows with their window width.
 * A row's `windowDays` defaults to 1 (a daily count); R820's rows carry 7.
 */
function normaliseRows(rows) {
  if (!Array.isArray(rows)) return [];
  const byDate = new Map();
  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    const date = row.date;
    if (!isIsoDate(date)) continue;
    const windowDays = Number.isInteger(row.windowDays) && row.windowDays > 0 ? row.windowDays : 1;
    // Duplicate dates are one increment; keep the first readable window and the row's values.
    if (!byDate.has(date)) byDate.set(date, { ...row, date, windowDays });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function factsOf(rows) {
  const dates = rows.map((row) => row.date);
  const consecutiveDayPairs = dates.reduce(
    (count, date, index) => (index > 0 && dayDiff(dates[index - 1], date) === 1 ? count + 1 : count),
    0,
  );
  let longestConsecutiveRun = dates.length === 0 ? 0 : 1;
  let run = dates.length === 0 ? 0 : 1;
  for (let index = 1; index < dates.length; index += 1) {
    if (dayDiff(dates[index - 1], dates[index]) === 1) run += 1;
    else run = 1;
    longestConsecutiveRun = Math.max(longestConsecutiveRun, run);
  }
  return {
    dailyRows: dates.length,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
    spanDays: dates.length > 0 ? dayDiff(dates[0], dates[dates.length - 1]) : 0,
    consecutiveDayPairs,
    longestConsecutiveRun,
    windowDays: [...new Set(rows.map((row) => row.windowDays))].sort((a, b) => a - b),
  };
}

function overlappingWindowsReason(rows, windowDaysLabel) {
  for (let index = 1; index < rows.length; index += 1) {
    const previous = rows[index - 1];
    const current = rows[index];
    const width = Math.max(previous.windowDays, current.windowDays);
    if (width > 1 && dayDiff(previous.date, current.date) < width) {
      return `each row is a ${windowDaysLabel}, so consecutive windows overlap; a 30-day sum needs 30 consecutive daily counts, not overlapping windows`;
    }
  }
  return null;
}

/**
 * Decide whether a proposed 30-day claim may be published.
 *
 * @param {{
 *   metric?: "income" | "transfers" | "distinctPayers",
 *   rows?: Array<{date: string, windowDays?: number, income7dCounted?: number, transfers7d?: number, payerAddresses7d?: number}>,
 *   derivation?: "sum-daily-counts" | "sum-overlapping-windows" | "scale-7d" | "union-daily-sets",
 *   scaledFromWindowDays?: number,
 * }} claim
 * @returns {{
 *   allowed: boolean,
 *   reason: string | null,
 *   problems: Array<{code: string, message: string}>,
 *   facts: ReturnType<typeof factsOf>,
 *   source: typeof R820_SOURCE,
 * }}
 */
export function evaluateThirtyDayClaim(claim) {
  const metric = claim?.metric ?? "income";
  const rows = normaliseRows(claim?.rows);
  const facts = factsOf(rows);
  const source = R820_SOURCE;
  const refuse = (code, message) => ({
    allowed: false,
    reason: message,
    problems: [{ code, message }],
    facts,
    source,
  });

  // 1. Distinct payers are not additive and cannot be scaled from a 7-day window. A real 30-day
  //    distinct count needs the union of 30 consecutive daily payer sets (or the observatory's
  //    own 30-day stat); neither a sum nor ×30/7 is that.
  if (metric === "distinctPayers") {
    const latestPayerCount = [...rows]
      .reverse()
      .map((row) => positiveNumber(row.payerAddresses7d))
      .find((value) => value !== null);
    const scaleWindow =
      Number.isInteger(claim?.scaledFromWindowDays) && claim.scaledFromWindowDays > 0
        ? claim.scaledFromWindowDays
        : HELD_SERIES_WINDOW_DAYS;
    const scaled = claim?.derivation === "scale-7d" || claim?.scaledFromWindowDays !== undefined;
    if (!scaled && claim?.derivation === "union-daily-sets" && facts.longestConsecutiveRun >= THIRTY_DAY_MIN_DAILY_COUNTS) {
      return {
        allowed: true,
        reason: null,
        problems: [],
        facts,
        source,
      };
    }
    if (scaled) {
      const latest = latestPayerCount === null ? "the 7-day figure" : latestPayerCount.toLocaleString("en-US");
      return refuse(
        THIRTY_DAY_REFUSAL_CODES.scaledDistinctPayers,
        `a scaled distinct-payer number is refused: ${latest} distinct in ${scaleWindow} days × 30/${scaleWindow} is not a 30-day distinct count (overlap unknown)`,
      );
    }
    return refuse(
      THIRTY_DAY_REFUSAL_CODES.distinctPayersNotAdditive,
      "a 30-day distinct-payer count needs the union of 30 consecutive daily payer sets or the observatory's own 30-day stat, not a sum",
    );
  }

  const windowDays = facts.windowDays.filter((value) => value > 1);
  const windowDaysLabel =
    windowDays.length === 0
      ? "daily window"
      : windowDays.length === 1
        ? `${windowDays[0]}-day window`
        : "mixed-width windows";
  const problems = [];

  // 2. Fewer than 30 consecutive daily counts.
  if (facts.longestConsecutiveRun < THIRTY_DAY_MIN_DAILY_COUNTS) {
    const proxyIncome = usdRange(
      rows.map((row) => positiveNumber(row.income7dCounted)).filter((value) => value !== null),
    );
    const proxyTransfers = countRange(
      rows.map((row) => positiveNumber(row.transfers7d)).filter((value) => value !== null),
    );
    const ranges =
      proxyIncome !== null && proxyTransfers !== null
        ? `; the ×30/7 proxy ranges ${proxyIncome} income and ${proxyTransfers} transfers`
        : "";
    const windowsLabel = windowDays.length > 0 ? `${windowDays.join("/")}-day windows` : "daily windows";
    problems.push({
      code: THIRTY_DAY_REFUSAL_CODES.fewerThan30DailyCounts,
      message:
        `needs 30 consecutive daily counts — ${facts.dailyRows} daily rows, ${windowsLabel}, ` +
        `${facts.consecutiveDayPairs} consecutive-day pairs${ranges}`,
    });
  }

  // 3. Overlapping windows, even with 30 rows.
  const overlap = overlappingWindowsReason(rows, windowDaysLabel);
  if (overlap !== null) {
    problems.push({ code: THIRTY_DAY_REFUSAL_CODES.overlappingWindows, message: overlap });
  }

  if (problems.length > 0) {
    return {
      allowed: false,
      reason: problems[0].message,
      problems,
      facts,
      source,
    };
  }

  return {
    allowed: true,
    reason: null,
    problems: [],
    facts,
    source,
  };
}

/**
 * Wording that would turn the refusal back into a published 30-day figure.
 * Returns `[]` for copy that only states the limit or negates the sum.
 */
export function scanThirtyDayCopy(text) {
  const source = String(text ?? "");
  const problems = [];
  const add = (rule, message, match) =>
    problems.push({ rule, message, phrase: match[0] });

  const series = /\bthe series has 30 days\b/i.exec(source);
  if (series) {
    add(
      "series-claimed-to-have-30-days",
      "the series has 14 rows over 20 days, not 30 days",
      series,
    );
  }

  for (const match of source.matchAll(/\b(?:30|thirty)[- ]day (?:sum|total)\b/gi)) {
    const before = source.slice(Math.max(0, match.index - 48), match.index);
    if (!/\b(?:no|not|never|cannot|can't|refuse[ds]?|without)\b/i.test(before)) {
      add(
        "thirty-day-sum-without-refusal",
        "a 30-day sum may only appear as a refusal — 30 consecutive daily counts or the observatory's own 30-day stat",
        match,
      );
    }
  }

  for (const match of source.matchAll(/(?:×|\bx)\s*30\s*\/\s*7\b/gi)) {
    add(
      "x30-over-7-proxy-in-copy",
      "the ×30/7 proxy is not a 30-day sum; its range is evidence against publishing it",
      match,
    );
  }

  for (const match of source.matchAll(
    /\b52,629 distinct\b[^.\n]{0,100}(?:\b(?:scal(?:e|ed|es)|x\s*30)\b|×\s*30\b)/gi,
  )) {
    add(
      "scaled-distinct-payers-in-copy",
      "52,629 distinct in 7 days does not scale to a 30-day distinct count (overlap unknown)",
      match,
    );
  }

  return problems;
}

/** A 30-day sum on a row that carries the R820 daily dates and 7-day window fields. */
export const R820_THIRTY_DAY_REFUSAL =
  "needs 30 consecutive daily counts — 14 daily rows, 7-day windows, 11 consecutive-day pairs; " +
  "the ×30/7 proxy ranges $1.92M–$4.28M income and 12.19M–22.21M transfers";

/** Fixture helper: the 30 consecutive daily dates starting at `firstDate`. */
export function consecutiveDailyDates(firstDate, count) {
  return Array.from({ length: count }, (_, index) => addDays(firstDate, index));
}
