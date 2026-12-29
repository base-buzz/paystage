/**
 * #1861 / R820 — the market's 30-day limit, as the page states it.
 *
 * R820 (measured 2026-12-22 NZDT; `docs/research/r820-thirty-day-sum-not-computable.md`) read
 * the held series: 14 daily rows over 20 days (2026-11-30..2026-12-20), 11 consecutive-day
 * pairs, each row a 7-day window. The 30/7 proxy ranges $1.92M–$4.28M income and
 * 12.19M–22.21M transfers, and distinct payers cannot be scaled at all. A true trailing
 * 30-day sum needs 30 consecutive daily counts or the observatory's own 30-day stat, so the
 * 7-day figure with its capture date is what the data supports and no 30-day sum is published.
 *
 * The decision gate is `scripts/lib/market-thirty-day.mjs` (pure, tested against the R820
 * fixture); this module is the public copy the market tab calls. It types no measurement.
 */

/** The R820 source and the date it was read — quoted, never remembered. */
export const R820_SOURCE = {
  id: "R820",
  file: "docs/research/r820-thirty-day-sum-not-computable.md",
  readDate: "2026-12-22",
  measured: "2026-12-22 NZDT",
} as const;

/** What R820 found in the held series (no 30 consecutive daily counts). */
export const THIRTY_DAY_HELD_SERIES = {
  dailyRows: 14,
  spanDays: 20,
  firstDate: "2026-11-30",
  lastDate: "2026-12-20",
  consecutiveDayPairs: 11,
  windowDays: 7,
} as const;

/** The part of the copy a reader needs to stop reading 7-day fields as a 30-day figure. */
export const THIRTY_DAY_SUPPORT_PREFIX =
  "A 30-day headline needs 30 consecutive daily snapshots or the observatory's own 30-day stat";

/**
 * The sentence the market tab prints beside the trend.
 *
 * `asOf` is the capture date the panel already displays on its 7-day figures; the sentence
 * names the 7-day figure with that date as what the data supports, states the 30-day
 * requirement, and says no 30-day sum is published. The R820 source and read date travel
 * with it.
 */
export function thirtyDaySupportSentence(asOf: string): string {
  const captureDate = typeof asOf === "string" && asOf.trim() !== "" ? asOf.trim() : "its capture date";
  return (
    `The 7-day figure with its capture date (${captureDate}) is what the data supports. ` +
    `${THIRTY_DAY_SUPPORT_PREFIX}; the held series is daily rows of overlapping 7-day ` +
    `windows, so no 30-day sum is published (${R820_SOURCE.id}, read ${R820_SOURCE.readDate} NZDT).`
  );
}
