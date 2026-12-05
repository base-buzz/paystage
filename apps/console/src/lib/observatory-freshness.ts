/**
 * The freshness of the observatory's per-row fields (#775, R124).
 *
 * R124 compared three observatory captures and found `cheapestUsd` moved on **0 of 5,048 hosts** while
 * transfers and income moved on 2,514, because **every host carries the same `checkedAt` of
 * 2026-11-20T07:16:52Z in all three payloads**. The field is stale *by construction*: the container
 * is refreshed, the per-row date never is, and a figure quoted from it therefore inherits the row's
 * date, not the capture's.
 *
 * This module derives that fact from the committed listings capture rather than typing it into a page:
 *
 *  - the capture date is the artefact's own `generatedAt` date;
 *  - the row date is the `checkedAt` the priced rows carry;
 *  - a host is **stale** when its `checkedAt` is older than the capture by more than
 *    {@link STALE_AFTER_DAYS} days — a counter, not a label;
 *  - the column is **frozen** when every dated row shares one date and that date is older than the
 *    capture, which is true here and is what makes the price column read as current when it is not.
 *
 * The sentences below are the only place the page gets those numbers. If a later capture advances
 * `checkedAt`, `frozen` becomes false, {@link priceColumnFrozenSentence} returns `null`, and the page
 * stops claiming a freeze that no longer exists.
 */
import listings from "@/lib/listings.generated.json";
import observatory from "@/lib/market-observatory.generated.json";

/** A row older than the capture by more than this many days is counted as stale. */
export const STALE_AFTER_DAYS = 7;

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}/;
const number = new Intl.NumberFormat("en-US");

export interface FreshnessCapture {
  generatedAt?: string | null;
  listings?: readonly Record<string, unknown>[];
}

export interface FieldFreshness {
  /** The date the container payload was captured — **not** the date of any field inside it. */
  captureDate: string | null;
  /** Every distinct `checkedAt` date among the dated rows, sorted oldest first. */
  rowDates: string[];
  /** The one row date when the dated rows agree, otherwise null. */
  rowDate: string | null;
  /** The newest row date, which is the best the column can say when the rows disagree. */
  newestRowDate: string | null;
  /** Days between the shared row date and the capture; positive means the row is older. */
  daysStale: number | null;
  thresholdDays: number;
  totalRows: number;
  datedRows: number;
  /** Dated rows older than the capture by more than `thresholdDays`. */
  staleRows: number;
  undatedRows: number;
  pricedRows: number;
  datedPricedRows: number;
  stalePricedRows: number;
  undatedPricedRows: number;
  /** True when every dated row shares one date that is older than the capture. */
  frozen: boolean;
}

const dateOnly = (value: unknown): string | null =>
  typeof value === "string" && DATE.test(value) ? value.slice(0, 10) : null;

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The price this row advertises — `cheapestUsd` first, then the atlas `minPriceUsd`, as the page does. */
const hasPrice = (row: Record<string, unknown>): boolean => isNumber(row.cheapestUsd) || isNumber(row.minPriceUsd);

/** Whole days from `older` to `newer`; null when either date is missing or unreadable. */
export function daysBetween(older: string | null, newer: string | null): number | null {
  if (older === null || newer === null) return null;
  const from = Date.parse(`${older}T00:00:00Z`);
  const to = Date.parse(`${newer}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.floor((to - from) / DAY_MS);
}

/**
 * Derive the column's freshness from a capture's own rows.
 *
 * `thresholdDays` is a parameter so the counter's rule is testable, but the page always uses
 * {@link STALE_AFTER_DAYS}; the two cannot drift apart because the page reads the constant through
 * this function's default.
 */
export function fieldFreshness(
  capture: FreshnessCapture = listings as FreshnessCapture,
  thresholdDays = STALE_AFTER_DAYS,
): FieldFreshness {
  const rows = Array.isArray(capture.listings) ? capture.listings : [];
  const captureDate = dateOnly(capture.generatedAt);
  const rowDates = new Set<string>();
  let datedRows = 0;
  let staleRows = 0;
  let undatedRows = 0;
  let pricedRows = 0;
  let datedPricedRows = 0;
  let stalePricedRows = 0;
  let undatedPricedRows = 0;

  for (const row of rows) {
    const priced = hasPrice(row);
    if (priced) pricedRows += 1;
    const checkedOn = dateOnly(row.checkedAt);
    if (checkedOn === null) {
      undatedRows += 1;
      if (priced) undatedPricedRows += 1;
      continue;
    }
    datedRows += 1;
    rowDates.add(checkedOn);
    if (priced) datedPricedRows += 1;
    const age = daysBetween(checkedOn, captureDate);
    if (age !== null && age > thresholdDays) {
      staleRows += 1;
      if (priced) stalePricedRows += 1;
    }
  }

  const dates = [...rowDates].sort();
  const rowDate = dates.length === 1 ? dates[0] : null;
  const newestRowDate = dates.at(-1) ?? null;
  const daysStale = rowDate === null ? null : daysBetween(rowDate, captureDate);

  return {
    captureDate,
    rowDates: dates,
    rowDate,
    newestRowDate,
    daysStale,
    thresholdDays,
    totalRows: rows.length,
    datedRows,
    staleRows,
    undatedRows,
    pricedRows,
    datedPricedRows,
    stalePricedRows,
    undatedPricedRows,
    frozen: rowDate !== null && daysStale !== null && daysStale > 0,
  };
}

/** The committed listings capture, derived once. */
export const LISTINGS_FRESHNESS: FieldFreshness = fieldFreshness();

/**
 * The sentence the price column must carry while it is frozen.
 *
 * Returns `null` when the column is not frozen, so the page cannot keep showing a stale warning after
 * the rows start advancing — the guard tests both branches.
 */
export function priceColumnFrozenSentence(freshness: FieldFreshness = LISTINGS_FRESHNESS): string | null {
  if (!freshness.frozen || freshness.rowDate === null || freshness.captureDate === null) return null;
  return (
    `The price column is frozen at ${freshness.rowDate}: all ${number.format(freshness.datedPricedRows)} priced hosts ` +
    `that carry a checkedAt share that one date, and no dated row is newer than it. The capture is dated ` +
    `${freshness.captureDate}, so every price in it is at least ${freshness.daysStale} days old — this is the price the ` +
    `observatory last saw on ${freshness.rowDate}, never the price on the capture date.`
  );
}

/**
 * The staleness counter: how many hosts are older than the capture by more than the threshold, and how
 * many cannot say their age at all. Both counts are derived from the same rows as the prices.
 */
export function stalenessCounterSentence(freshness: FieldFreshness = LISTINGS_FRESHNESS): string {
  const capture = freshness.captureDate ?? "an unrecorded capture date";
  return (
    `Staleness counter: ${number.format(freshness.staleRows)} of ${number.format(freshness.totalRows)} hosts ` +
    `(${number.format(freshness.stalePricedRows)} of ${number.format(freshness.pricedRows)} priced) carry a checkedAt ` +
    `older than the ${capture} capture by more than ${freshness.thresholdDays} days; ` +
    `${number.format(freshness.undatedRows)} hosts (${number.format(freshness.undatedPricedRows)} priced) carry no ` +
    `checkedAt at all, so their age is unknown rather than fresh.`
  );
}

/**
 * The date a figure must render beside itself: the row's `checkedAt`, never the capture's.
 *
 * A single row date reads as `row checkedAt YYYY-MM-DD`; several dates read as a range; no dates read
 * as `no row checkedAt`, which is a fact and not a blank.
 */
export function figureDateLabel(freshness: FieldFreshness = LISTINGS_FRESHNESS): string {
  if (freshness.rowDate !== null) return `row checkedAt ${freshness.rowDate}`;
  if (freshness.newestRowDate !== null) return `row checkedAt ${freshness.rowDates[0]}–${freshness.newestRowDate}`;
  return "no row checkedAt";
}

/**
 * Whether a figure derived from a row older than its container capture must print the row's own date.
 * This is the rule the guard enforces; `figureDateLabel` is the renderer that satisfies it.
 */
export function figureMustRenderOwnDate(freshness: FieldFreshness = LISTINGS_FRESHNESS): boolean {
  return freshness.rowDate !== null && freshness.captureDate !== null && freshness.daysStale !== null && freshness.daysStale > 0;
}

/** The captures whose `prices` block is derived from the same frozen rows. */
export interface SeriesPriceFreshness {
  rowDate: string | null;
  latestCapture: string | null;
  capturesWithPrices: number;
  daysStale: number | null;
}

export function seriesPriceFreshness(freshness: FieldFreshness = LISTINGS_FRESHNESS): SeriesPriceFreshness {
  const history = (observatory as { history?: { at?: string; prices?: unknown }[] }).history ?? [];
  const withPrices = history.filter((capture) => capture.prices !== null && capture.prices !== undefined);
  const latestCapture = history.at(-1)?.at ?? null;
  return {
    rowDate: freshness.rowDate,
    latestCapture,
    capturesWithPrices: withPrices.length,
    daysStale: daysBetween(freshness.rowDate, latestCapture),
  };
}

/**
 * The series' median and p90 columns are stamped with the row date, and this says why they repeat
 * rather than measure: the priced rows have not been re-checked since `rowDate`.
 */
export function seriesPriceDateSentence(
  freshness: FieldFreshness = LISTINGS_FRESHNESS,
  series: SeriesPriceFreshness = seriesPriceFreshness(freshness),
): string {
  if (series.rowDate === null) {
    return "No capture carries a per-row check date, so the median and p90 columns cannot say which day their prices belong to.";
  }
  const age = series.daysStale === null ? "" : `, ${series.daysStale} days older than the ${series.latestCapture} capture`;
  return (
    `Every median and p90 above is stamped with the source row's own checkedAt (${series.rowDate})${age} — not the ` +
    `capture date it sits under. The priced rows have not been re-checked since ${series.rowDate}, so those columns ` +
    `repeat a price rather than measure a new one, while transfers and income move.`
  );
}
