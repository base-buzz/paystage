import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  FREE_TIER_DAILY_REQUESTS,
  explainPlayerDay,
  simulatePlayerDay,
  type PlayerDayInput,
} from "@/lib/arena-traffic";

/**
 * A simulated day at the size the game is planned for: 1,000 players making 10 calls/min.
 *
 * The assertion is not "some requests"; it is that the **scoring path** stays under the Worker free tier's 100,000
 * requests/day. The arithmetic is printed in every failure message, with each term named, so the next reader sees how
 * the bound is derived instead of trusting a constant.
 */

const DAY: PlayerDayInput = {
  players: 1_000,
  callsPerMinute: 10,
  minutes: 24 * 60,
  boardCacheSeconds: 60,
  isolates: 1,
};

describe("a simulated 1,000-player day", () => {
  it("keeps requests to our origin under 100,000", () => {
    const model = simulatePlayerDay(DAY);
    const message = explainPlayerDay(model, DAY);

    // The old model: the request is the score, so every seller call is an origin request.
    expect(model.calls, message).toBe(14_400_000);
    expect(model.requestScoredOriginRequests, message).toBe(14_400_000);
    expect(model.requestScoredOriginRequests, message).toBeGreaterThan(FREE_TIER_DAILY_REQUESTS);

    // The new model: 1 beacon/player/day, 1 cached negotiation/player/day, 1 settlement read per cache window.
    expect(model.beacons, message).toBe(1_000);
    expect(model.negotiations, message).toBe(1_000);
    expect(model.settlementReads, message).toBe(1_440);
    expect(model.staticServes, message).toBe(14_400_000);
    expect(model.originRequests, message).toBe(3_440);
    expect(model.originRequests, message).toBeLessThan(FREE_TIER_DAILY_REQUESTS);
  });

  it("still fits with 40 isolates, where the board cache is cold 40 times per window", () => {
    const input: PlayerDayInput = { ...DAY, isolates: 40 };
    const model = simulatePlayerDay(input);
    const message = explainPlayerDay(model, input);

    expect(model.settlementReads, message).toBe(57_600);
    expect(model.originRequests, message).toBe(59_600);
    expect(model.originRequests, message).toBeLessThan(FREE_TIER_DAILY_REQUESTS);
  });

  it("derives the cache windows from the board's own 60-second TTL", () => {
    const board = readFileSync(new URL("../src/lib/board.ts", import.meta.url), "utf8");
    expect(board).toMatch(/CACHE_TTL_MS\s*=\s*60_000/);
    const model = simulatePlayerDay(DAY);
    expect(model.settlementReads).toBe((DAY.minutes * 60) / 60);
  });

  it("prints the terms in the failure message", () => {
    const model = simulatePlayerDay(DAY);
    const message = explainPlayerDay(model, DAY);
    expect(message).toContain("1,000 players × 10 calls/min × 1,440 min = 14,400,000 seller calls");
    expect(message).toContain("1,000 beacons + 1,000 negotiations + 1,440 settlement reads");
    expect(message).toContain("= 3,440 origin requests");
    expect(message).toContain("cap 100,000");
  });
});
