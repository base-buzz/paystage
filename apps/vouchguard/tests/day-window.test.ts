import assert from "node:assert/strict";
import { test } from "node:test";

import { inUtcDay, utcDayEndMs, utcDayStartMs } from "../src/lib/day-window.ts";

/**
 * #1827: one definition of the 24-hour pass cap. The guard renews at 00:00 UTC; every VouchGuard
 * surface that reports the same cap must use this window rather than a rolling `now - 24h`.
 */

test("the UTC day starts at midnight UTC, not 24h before the instant", () => {
  const noon = Date.parse("2026-12-13T12:00:00.000Z");
  assert.equal(utcDayStartMs(noon), Date.parse("2026-12-13T00:00:00.000Z"));
  assert.equal(utcDayEndMs(noon), Date.parse("2026-12-14T00:00:00.000Z"));
});

test("a payment 18h old can be outside the day while an 11h-old one is inside it", () => {
  const now = Date.parse("2026-12-13T12:00:00.000Z");
  // 18 hours old, but yesterday in UTC: outside the guard's window.
  assert.equal(inUtcDay(Date.parse("2026-12-12T18:00:00.000Z"), now), false);
  // 11.5 hours old and after midnight: inside today's UTC day.
  assert.equal(inUtcDay(Date.parse("2026-12-13T00:30:00.000Z"), now), true);
});

test("the window is half-open: [start, end), so one instant belongs to exactly one day", () => {
  const now = Date.parse("2026-12-13T12:00:00.000Z");
  const start = utcDayStartMs(now);
  const end = utcDayEndMs(now);
  assert.equal(inUtcDay(start, now), true);
  assert.equal(inUtcDay(end - 1, now), true);
  assert.equal(inUtcDay(end, now), false);
});

test("the epoch-aligned day is midnight UTC on every date, including across a month", () => {
  for (const iso of ["2026-02-01T00:00:00.000Z", "2026-03-01T23:59:59.999Z", "2027-01-01T00:00:00.000Z"]) {
    const dayStart = utcDayStartMs(Date.parse(iso));
    assert.equal(new Date(dayStart).getUTCHours(), 0);
    assert.equal(new Date(dayStart).getUTCMinutes(), 0);
  }
});
