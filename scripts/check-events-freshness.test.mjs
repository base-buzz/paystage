/**
 * The rules #552 must not lose:
 *
 *   1. a newest row older than the ceiling is **stale**, and stale exits 10, not 0;
 *   2. unreadable/unparseable is **unknown**, which exits 2 and is never reported as fresh;
 *   3. off-peak is the project's own window (19:00–07:00 Pacific/Auckland, weekends all day),
 *      so the 20-minute off-peak ceiling is not applied at 2pm on a Tuesday;
 *   4. the serialised export is read for its `ts` column, newest wins, and a header-only file
 *      is not mistaken for a timestamp.
 *
 * Run with `node --test scripts/check-events-freshness.test.mjs` (wired into `ci-local`; the
 * live network check itself belongs in pipeline-status, not CI).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aucklandClock,
  classify,
  exitCodeFor,
  newestFromCsv,
  OFF_PEAK_MAX_AGE_MINUTES,
  PEAK_MAX_AGE_MINUTES,
  thresholdMinutes,
} from "./lib/events-freshness.mjs";

const at = (iso) => new Date(iso);

test("off-peak is 19:00–07:00 Pacific/Auckland on weekdays", () => {
  // 2026-11-30 is a Monday. 02:00 NZ = 13:00Z the day before.
  assert.equal(aucklandClock(at("2026-11-29T13:00:00Z")).offPeak, true);
  // 12:00 NZ Monday = 23:00Z Sunday, still Monday 12:00 local — peak.
  assert.equal(aucklandClock(at("2026-11-29T23:00:00Z")).offPeak, false);
});

test("weekends are off-peak all day", () => {
  // 2026-11-28 is a Saturday. 12:00 NZ = 2025-11-27T23:00Z.
  assert.equal(aucklandClock(at("2026-11-27T23:00:00Z")).offPeak, true);
});

test("the ceilings are the stated 20 minutes off-peak and 45 at peak", () => {
  assert.equal(OFF_PEAK_MAX_AGE_MINUTES, 20);
  assert.equal(PEAK_MAX_AGE_MINUTES, 45);
  assert.equal(thresholdMinutes(true), 20);
  assert.equal(thresholdMinutes(false), 45);
  assert.equal(thresholdMinutes(true, 5), 5);
});

test("a row 25 minutes old off-peak is stale and exits 10", () => {
  const now = at("2026-11-29T22:33:05Z");
  const verdict = classify({ newestTs: "2026-11-29T22:08:05Z", now, offPeak: true });
  assert.equal(verdict.state, "stale");
  assert.equal(exitCodeFor(verdict.state), 10);
});

test("the same 25 minutes at peak is inside the 45-minute ceiling", () => {
  const now = at("2026-11-29T22:33:05Z");
  const verdict = classify({ newestTs: "2026-11-29T22:08:05Z", now, offPeak: false });
  assert.equal(verdict.state, "fresh");
  assert.equal(exitCodeFor(verdict.state), 0);
});

test("the outage itself is stale: 18:33:05 is hours old at 22:33Z", () => {
  const now = at("2026-11-29T22:33:05Z");
  const verdict = classify({ newestTs: "2026-11-29T18:33:05Z", now, offPeak: false });
  assert.equal(verdict.state, "stale");
  assert.equal(exitCodeFor(verdict.state), 10);
});

test("no timestamp and an unparseable timestamp are unknown, never fresh", () => {
  assert.equal(classify({ newestTs: null, now: new Date() }).state, "unknown");
  assert.equal(classify({ newestTs: "not-a-date", now: new Date() }).state, "unknown");
  assert.equal(exitCodeFor("unknown"), 2);
});

test("a future ts is clamped, not counted as negative age", () => {
  const now = at("2026-11-29T22:00:00Z");
  const verdict = classify({ newestTs: "2026-11-29T22:00:30Z", now, offPeak: true });
  assert.equal(verdict.ageMinutes, 0);
  assert.equal(verdict.state, "fresh");
});

test("the export CSV is read newest-first regardless of row order", () => {
  const csv =
    "ts,decision,reason_codes\r\n" +
    "2026-11-29T18:31:41.071501+00:00,pay,not recorded\r\n" +
    "2026-11-29T18:33:05.121316+00:00,402,payment_required\r\n" +
    "2026-11-29T00:00:20.013942+00:00,402,not recorded\r\n";
  assert.equal(newestFromCsv(csv), "2026-11-29T18:33:05.121Z");
});

test("a header-only export yields no timestamp, which the CLI upgrades to stale", () => {
  assert.equal(newestFromCsv("ts,decision,reason_codes\r\n"), null);
  assert.equal(newestFromCsv(""), null);
  assert.equal(newestFromCsv(null), null);
});
