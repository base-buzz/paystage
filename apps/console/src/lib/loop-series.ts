/**
 * Read-side model for the weekly loop series (#1202).
 *
 * Reliability and throughput are different claims, so a weekly record carries both:
 *
 *  - reliability: how many observed UTC days had at least one closure (`daysWithClosure`);
 *  - throughput: closures per observed day (`closuresPerDay`);
 *  - the queue beside them: open and available rows;
 *  - the merge count beside the closure count, because a flat closure count with zero merges is a merge-path
 *    problem, not a build problem;
 *  - the comparison against the prior week, stating whether throughput doubled and by how much.
 *
 * The numbers come from `loop-series.generated.json`, which `scripts/gen-loop-series.mjs` derives from a
 * dated store extract; this module never types a figure. `assertLoopSeries` refuses a malformed record
 * before any sentence is produced, and a `null` merge count renders as "not measured", never zero.
 */

import SERIES_JSON from "@/lib/loop-series.generated.json";

export const LOOP_SERIES_SCHEMA = "paystage-loop-series/v1";
export const NOT_A_TARGET_SENTENCE =
  "This series reports what happened; it does not set a doubling target.";

export interface LoopWeekComparison {
  priorWeek: string | null;
  priorClosuresPerDay: number | null;
  ratio: number | null;
  changePct: number | null;
  doubled: boolean | null;
  statement: string;
}

export interface LoopWeek {
  schema: string;
  week: string;
  label: string;
  window: { start: string; end: string; days: number; observedDays: number; complete: boolean };
  reliability: { daysWithClosure: number; observedDays: number; pct: number; definition: string };
  throughput: { closures: number; closuresPerDay: number; definition: string };
  merges: number | null;
  lanesPushed: number | null;
  mergeNote: string;
  queue: { openRows: number; availableRows: number; measuredAt: string };
  comparison: LoopWeekComparison;
}

export interface LoopSeriesRecord {
  schema: string;
  generatedAt: string;
  seriesStart: string;
  measuredThrough: string;
  source: {
    file: string;
    queriedAt: string;
    timezone: string;
    basis: Record<string, string>;
    query: string | null;
  };
  definitions: Record<string, string>;
  notATarget: string;
  weeks: LoopWeek[];
  latest: LoopWeek;
}

export const LOOP_SERIES = SERIES_JSON as LoopSeriesRecord;

const isoDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`));

const finiteNonNegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Refuse a weekly record that cannot carry both claims. This is the guard the page calls before it prints
 * anything, so a hand edit that drops a date, a reliability day, a throughput rate, the queue or the
 * doubling statement throws instead of rendering a half-truth.
 */
export function assertWeek(week: unknown, index = 0): asserts week is LoopWeek {
  const where = `loop-series: week #${index + 1}`;
  if (!week || typeof week !== "object") throw new Error(`${where} is missing`);
  const row = week as Partial<LoopWeek>;
  if (row.schema !== LOOP_SERIES_SCHEMA) throw new Error(`${where} has schema ${JSON.stringify(row.schema)}`);
  if (!isoDate(row.week)) throw new Error(`${where} has no week date`);
  if (!row.window || !isoDate(row.window.start) || !isoDate(row.window.end)) {
    throw new Error(`${where} has no readable window`);
  }
  if (!Number.isInteger(row.window.observedDays) || row.window.observedDays < 1) {
    throw new Error(`${where} has no observed days`);
  }
  if (!row.reliability || !Number.isInteger(row.reliability.daysWithClosure)) {
    throw new Error(`${where} carry no days-with-a-closure (reliability)`);
  }
  if (!row.throughput || !finiteNonNegative(row.throughput.closuresPerDay)) {
    throw new Error(`${where} carries no closures/day (throughput)`);
  }
  if (!finiteNonNegative(row.throughput.closures)) {
    throw new Error(`${where} carries no closure count`);
  }
  if (!row.queue || !Number.isInteger(row.queue.openRows) || !Number.isInteger(row.queue.availableRows)) {
    throw new Error(`${where} does not carry open and available rows`);
  }
  if (!isoDate(row.queue.measuredAt)) throw new Error(`${where}'s queue snapshot has no date`);
  if (!("merges" in row) || (row.merges !== null && !finiteNonNegative(row.merges))) {
    throw new Error(`${where} does not carry the merge count beside closures`);
  }
  if (!row.comparison || typeof row.comparison.statement !== "string" || row.comparison.statement.length === 0) {
    throw new Error(`${where} does not state whether throughput doubled and by how much`);
  }
  if (row.comparison.doubled !== null && typeof row.comparison.doubled !== "boolean") {
    throw new Error(`${where}'s doubling flag is neither true, false nor null`);
  }
}

export function assertLoopSeries(record: LoopSeriesRecord = LOOP_SERIES): LoopSeriesRecord {
  if (!record || record.schema !== LOOP_SERIES_SCHEMA) {
    throw new Error(`loop-series: unexpected schema ${JSON.stringify(record?.schema)}`);
  }
  if (!Array.isArray(record.weeks) || record.weeks.length === 0) throw new Error("loop-series: the series has no weeks");
  record.weeks.forEach((week, index) => assertWeek(week, index));
  if (record.notATarget !== NOT_A_TARGET_SENTENCE) {
    throw new Error("loop-series: the series does not say it reports rather than sets a target");
  }
  return record;
}

const fixed = (value: number, digits = 2) => value.toFixed(digits);

/** `6 of 7 days with a closure (85.7%)` — reliability, separate from throughput. */
export function reliabilitySentence(week: LoopWeek): string {
  assertWeek(week);
  const unit = week.window.observedDays === 1 ? "day" : "days";
  return `${week.reliability.daysWithClosure} of ${week.window.observedDays} ${unit} with a closure (${week.reliability.pct.toFixed(1)}%)`;
}

/** `17.29 closures/day` — throughput over the observed days. */
export function throughputSentence(week: LoopWeek): string {
  assertWeek(week);
  return `${fixed(week.throughput.closuresPerDay)} closures/day`;
}

/** `172 merged of 174 closed · 176 lanes pushed`, or an explicit not-measured note. */
export function mergeSentence(week: LoopWeek): string {
  assertWeek(week);
  if (week.merges === null) {
    return `merges not measured — ${week.mergeNote}`;
  }
  const pushed = week.lanesPushed === null ? "" : ` · ${week.lanesPushed} lanes pushed`;
  return `${week.merges} merged of ${week.throughput.closures} closed${pushed}`;
}

/** `114 open · 60 available`, with the queue snapshot date. */
export function queueSentence(week: LoopWeek): string {
  assertWeek(week);
  return `${week.queue.openRows} open · ${week.queue.availableRows} available at ${week.queue.measuredAt}`;
}

/** The week-over-week statement the row requires, verbatim from the series. */
export function doublingSentence(week: LoopWeek): string {
  assertWeek(week);
  return week.comparison.statement;
}

/** The page headline: reliability and throughput of the latest week, kept distinct. */
export function latestHeadline(record: LoopSeriesRecord = LOOP_SERIES): string {
  assertLoopSeries(record);
  const latest = record.latest;
  return (
    `Week of ${latest.label}: ${reliabilitySentence(latest)}; ${throughputSentence(latest)}; ` +
    `${doublingSentence(latest)}.`
  );
}

/** The merge-path corollary, never folded into the closure count. */
export const MERGE_COROLLARY =
  "Merges are counted beside closures because a flat closure count with few merges is a merge-path problem, " +
  "not a build problem. The loop store records merges from 2026-12-07; earlier windows say not measured, never zero.";

/** Reliability vs throughput explanation, shared by the page and the panel. */
export const SERIES_EXPLANATION =
  "Reliability is a binary per day: did at least one row close on that UTC day? Throughput is the count: " +
  "closures per observed day. A single closure count can show either, so both are printed for every week.";
