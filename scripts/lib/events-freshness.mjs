/**
 * Is the decision log still taking rows? (#552)
 *
 * On 2026-11-29T18:34:09Z the hosted Worker was redeployed with the new `events.source`
 * vocabulary while `public.events` still carried the old `events_source_check`. Every insert
 * was rejected with PostgREST 23514, `recordEvent` swallowed it, and `/lab/refusals/export`
 * simply stopped at 18:33:05Z. Nothing failed, because telemetry is fire-and-forget by design.
 *
 * The only signal was the age of the newest `events.ts`. This module turns that into a number
 * with a stated threshold, and stays pure so the rule is testable without a database.
 *
 * Threshold basis, not a guess: the 7 days before the outage hold 5,549 events and the largest
 * gap between two of them was **12.6 minutes** (p50 1.1, p99 8.7). A 20-minute ceiling during
 * off-peak is therefore above every observed quiet stretch, but tight enough to notice a stopped
 * writer in the hour it happens. Peak hours get 45 minutes because a quiet afternoon is ordinary;
 * a quiet night is not — the project's own rule is "never idle during off-peak" (19:00–07:00
 * Pacific/Auckland, and weekends all day), because that is when the load generator and the
 * client soak are supposed to be working.
 *
 * "Unknown" is never counted as fresh: an unreadable export or a database we cannot reach is
 * exit 2, separate from the red exit 10 that says the writer is stale.
 */

/** Off-peak: weekends all day, weekdays 19:00–07:00 Pacific/Auckland. */
const ZONE = "Pacific/Auckland";

export const OFF_PEAK_MAX_AGE_MINUTES = 20;
export const PEAK_MAX_AGE_MINUTES = 45;

/** The window the export is asked for, in days. Narrow first; widen only when it is empty. */
export const PRIMARY_WINDOW_DAYS = 2;
export const FALLBACK_WINDOW_DAYS = 7;

/**
 * The same rule as `/work/ops/bin/offpeak-now.mjs`: explicit zone, because a container in UTC
 * computing "is it 7pm?" gets it wrong by half a day twice a year.
 */
export function aucklandClock(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-NZ", {
      timeZone: ZONE,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour) % 24;
  const weekend = parts.weekday === "Sat" || parts.weekday === "Sun";
  const night = hour >= 19 || hour < 7;
  const offPeak = weekend || night;
  return {
    zone: ZONE,
    local: `${parts.weekday} ${parts.hour}:${parts.minute}`,
    offPeak,
    reason: weekend
      ? `${parts.weekday} — weekends are off-peak all day`
      : night
        ? `${parts.hour}:${parts.minute} NZ — inside the 19:00–07:00 window`
        : `${parts.hour}:${parts.minute} NZ on a ${parts.weekday} — peak hours`,
  };
}

/** The ceiling for the current hour, unless an operator overrides it. */
export function thresholdMinutes(offPeak, override) {
  if (Number.isFinite(override) && override > 0) return override;
  return offPeak ? OFF_PEAK_MAX_AGE_MINUTES : PEAK_MAX_AGE_MINUTES;
}

/**
 * The newest `ts` in the export CSV, or null.
 *
 * The route writes `\r\n` rows with `ts` first (RFC 4180); only that column is needed, and a
 * quoted or malformed value is skipped rather than parsed into a plausible-looking date.
 */
export function newestFromCsv(csv) {
  if (typeof csv !== "string" || csv.length === 0) return null;
  let newest = null;
  for (const line of csv.split(/\r?\n/)) {
    if (line === "" || line.startsWith("ts,")) continue;
    const first = line.startsWith('"') ? line.slice(1, line.indexOf('"', 1)) : line.slice(0, line.indexOf(","));
    const at = Date.parse(first);
    if (Number.isNaN(at)) continue;
    if (newest === null || at > newest) newest = at;
  }
  return newest === null ? null : new Date(newest).toISOString();
}

/**
 * The verdict. `unknown` is a separate state from `fresh`/`stale`, so a check that could not
 * read the source cannot be mistaken for a healthy one.
 */
export function classify({ newestTs, now = new Date(), offPeak = aucklandClock(now).offPeak, maxAgeMinutes }) {
  const threshold = thresholdMinutes(offPeak, maxAgeMinutes);
  if (newestTs === null || newestTs === undefined) {
    return { state: "unknown", ageMinutes: null, threshold, reason: "no event timestamp in the window" };
  }
  const at = Date.parse(newestTs);
  if (Number.isNaN(at)) {
    return { state: "unknown", ageMinutes: null, threshold, reason: `newest ts is not a date: ${newestTs}` };
  }
  // A ts slightly in the future is clock skew, not negative age; clamp so it cannot mask a stale writer.
  const ageMinutes = Math.max(0, (now.getTime() - at) / 60_000);
  if (ageMinutes > threshold) {
    return {
      state: "stale",
      ageMinutes,
      threshold,
      reason: `newest event is ${ageMinutes.toFixed(1)}m old, over the ${threshold}m ${offPeak ? "off-peak" : "peak"} ceiling`,
    };
  }
  return { state: "fresh", ageMinutes, threshold, reason: `newest event is ${ageMinutes.toFixed(1)}m old` };
}

/** 0 fresh · 10 stale (the failure this exists for) · 2 unknown (could not read — never a pass). */
export function exitCodeFor(state) {
  if (state === "fresh") return 0;
  if (state === "stale") return 10;
  return 2;
}
