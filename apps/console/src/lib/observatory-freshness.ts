/**
 * The two dates an observatory figure can carry, and why they are not the same (#775 / #776, R124 / R125).
 *
 * R124 compared three captures and found `cheapestUsd` moved on 0 of 5,048 hosts while transfers and
 * income moved on 2,514, so #775 dated every figure by the row's `checkedAt` and called the price
 * column frozen at 2026-11-20. R125 compared four captures and corrected that: **`cheapestUsd` did
 * move — on 22 of 5,005 hosts — while `checkedAt` moved on none, and `uptime72h`, `live` and
 * `lastCheck` moved on none either.** The price updates without updating its date, so `checkedAt`
 * cannot date a price.
 *
 * The upstream observatory row carries no price timestamp: it has `cheapestUsd` and a per-host
 * `checkedAt`, and nothing that records when the price was read. The only date the data carries for
 * a price is the date of the capture that observed it. This module therefore keeps two dates:
 *
 *  - **`priceDate`** is the capture's own date. A changed price appears in a newer capture, so this
 *    date moves with the price. It is a stored date, never "now at render time".
 *  - **`rowDate`** is the observatory's `checkedAt` — when it last checked the host. It is a record
 *    date: it says when the row was checked, not when its price was observed, and it does not move
 *    when the price moves.
 *
 * `uptime72h` and `live` are frozen at the row date too (R125: 0 moves on 5,009 and 3,832 hosts), so
 * a published sentence may mention them only beside the 2026-11-20 record date or a probe of our
 * own. They are never dated by the price's capture date.
 */
import listings from "@/lib/listings.generated.json";
import movement from "@/lib/observatory-movement.generated.json";
import observatory from "@/lib/market-observatory.generated.json";

/** A row older than the capture by more than this many days is counted as stale as a *record*. */
export const STALE_AFTER_DAYS = 7;

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}/;
const number = new Intl.NumberFormat("en-US");

export interface FreshnessCapture {
  generatedAt?: string | null;
  listings?: readonly Record<string, unknown>[];
}

export interface FieldFreshness {
  /** The date the container payload was captured — and therefore the date of every price in it. */
  captureDate: string | null;
  /** The date a price is observed at: the capture's own date, never the row's `checkedAt`. */
  priceDate: string | null;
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
  /** True when every dated row shares one record date older than the capture — a record fact, not a price fact. */
  recordDateFrozen: boolean;
}

export interface MovementField {
  comparable: number;
  moved: number;
}

export interface ObservatoryMovement {
  schema: string;
  id: string;
  report: string;
  sampledOn: string;
  captures: { at: string; snapshot: string }[];
  hostsInAllFour: number;
  fields: Record<string, MovementField>;
  note: string;
}

/** R125's four-capture comparison, committed as an artefact and re-derivable with gen-observatory-movement.mjs. */
export const OBSERVATORY_MOVEMENT: ObservatoryMovement = movement as ObservatoryMovement;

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
 * Derive the record's freshness from a capture's own rows.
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
    priceDate: captureDate,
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
    recordDateFrozen: rowDate !== null && daysStale !== null && daysStale > 0,
  };
}

/** The committed listings capture, derived once. */
export const LISTINGS_FRESHNESS: FieldFreshness = fieldFreshness();

/**
 * The date a price figure renders beside itself: the date of the capture that observed it.
 *
 * `date` is the per-capture date on the series table and `row.priceDate` in the priced-host table.
 * With no date the label says so; a blank would read as fresh.
 */
export function priceDateLabel(date: string | null = LISTINGS_FRESHNESS.priceDate): string {
  return date === null ? "price date unknown" : `price captured ${date}`;
}

/**
 * Why every price is dated by its capture and not by the row's `checkedAt`, in one sentence.
 *
 * The counts are R125's, read from the committed movement artefact: `cheapestUsd` moved on 22 of
 * 5,005 hosts while `checkedAt` moved on 0 of 3,832. That is the whole argument for the split — a
 * date that does not move cannot date a value that does.
 */
export function priceDateSentence(
  freshness: FieldFreshness = LISTINGS_FRESHNESS,
  comparison: ObservatoryMovement = OBSERVATORY_MOVEMENT,
): string {
  const price = comparison.fields.cheapestUsd;
  const checked = comparison.fields.checkedAt;
  const capture = freshness.priceDate ?? "an unrecorded capture date";
  const record = freshness.rowDate ?? "no single record date";
  return (
    `Every price here is dated by the capture that observed it (${capture}), not by the row's checkedAt. ` +
    `Across the four held captures, cheapestUsd moved on ${number.format(price.moved)} of ${number.format(price.comparable)} ` +
    `hosts while checkedAt moved on ${number.format(checked.moved)} of ${number.format(checked.comparable)} — so checkedAt is ` +
    `a record of when the host was last checked (${record}), never the price's date. A price that changes appears in a ` +
    `newer capture and its date moves with it; a checkedAt that never moves cannot.`
  );
}

/**
 * The staleness counter: how old the *record* is, host by host.
 *
 * This is deliberately not called a price age. It counts rows whose `checkedAt` is older than the
 * capture by more than the threshold, and rows that cannot say when they were checked at all. The
 * price's own date is the capture date, stated separately.
 */
export function stalenessCounterSentence(freshness: FieldFreshness = LISTINGS_FRESHNESS): string {
  const capture = freshness.captureDate ?? "an unrecorded capture date";
  return (
    `Record-date counter: ${number.format(freshness.staleRows)} of ${number.format(freshness.totalRows)} hosts ` +
    `(${number.format(freshness.stalePricedRows)} of ${number.format(freshness.pricedRows)} priced) carry a checkedAt ` +
    `older than the ${capture} capture by more than ${freshness.thresholdDays} days, and ` +
    `${number.format(freshness.undatedRows)} hosts (${number.format(freshness.undatedPricedRows)} priced) carry no ` +
    `checkedAt at all. That is the age of the observatory's record, not of the price: the price is dated by the ` +
    `${capture} capture above.`
  );
}

/** The captures whose `prices` block is derived from the rows dated by each capture. */
export interface SeriesPriceFreshness {
  /** The date of the latest capture that carries a `prices` block. */
  latestPriceDate: string | null;
  /** The date of the earliest capture that carries a `prices` block. */
  firstPriceDate: string | null;
  capturesWithPrices: number;
  /** True when at least two captures carry prices, so the stored date can be seen to advance. */
  dateMoves: boolean;
}

export function seriesPriceFreshness(): SeriesPriceFreshness {
  const history = (observatory as { history?: { at?: string; prices?: unknown }[] }).history ?? [];
  const withPrices = history.filter((capture) => capture.prices !== null && capture.prices !== undefined);
  const dates = withPrices.map((capture) => dateOnly(capture.at)).filter((date): date is string => date !== null);
  return {
    latestPriceDate: dates.at(-1) ?? null,
    firstPriceDate: dates[0] ?? null,
    capturesWithPrices: withPrices.length,
    dateMoves: dates.length > 1 && dates[0] !== dates.at(-1),
  };
}

/**
 * The series' percentile columns are dated by the capture they were read in — the date in the
 * first column — because that is when the price was observed. The row's `checkedAt` is not used, and
 * this says why: it did not move across the four held captures while the price did.
 */
export function seriesPriceDateSentence(
  freshness: FieldFreshness = LISTINGS_FRESHNESS,
  series: SeriesPriceFreshness = seriesPriceFreshness(),
  comparison: ObservatoryMovement = OBSERVATORY_MOVEMENT,
): string {
  if (series.latestPriceDate === null) {
    return "No capture carries a prices block, so the percentile columns, over the priced host listings in each capture, cannot say which day their prices belong to.";
  }
  const price = comparison.fields.cheapestUsd;
  const checked = comparison.fields.checkedAt;
  const span =
    series.firstPriceDate !== null && series.firstPriceDate !== series.latestPriceDate
      ? `${series.firstPriceDate} to ${series.latestPriceDate}`
      : series.latestPriceDate;
  return (
    `Each percentile above is a percentile of the cheapest advertised call over the priced host listings in its capture, and is dated by the capture it was read in — ${span}, ${series.capturesWithPrices} ` +
    `capture${series.capturesWithPrices === 1 ? "" : "s"} — because the price is observed at capture time, and the date ` +
    `advances whenever a capture records a price. The per-row checkedAt (${freshness.rowDate ?? "no single date"}) is the ` +
    `observatory's last check and moved on ${number.format(checked.moved)} of ${number.format(checked.comparable)} hosts ` +
    `across the four held captures, while cheapestUsd moved on ${number.format(price.moved)} of ` +
    `${number.format(price.comparable)}; it therefore cannot date these figures.`
  );
}
