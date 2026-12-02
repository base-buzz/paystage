/**
 * The traffic arithmetic behind "the game must not take itself down".
 *
 * The number is not a vibe. A player at 10 calls/min makes 14,400 calls a day; 1,000 players make 14,400,000. A
 * Cloudflare Worker free tier allows 100,000 requests a day. If a request scores, the first busy hour is the end of
 * the game. This module turns that sentence into a model a test can run, so a future change to the scoring path has a
 * number to fail against rather than a memory to re-read.
 *
 * The model is deliberately conservative and explicit about what each term is:
 *
 *  - `beacons` — one signed activity beacon per player per UTC day (`POST /api/arena/beacon`);
 *  - `negotiations` — one 402 challenge per player per day, cached by the client; a player that negotiates per call
 *    is the old request-scored design, not this one;
 *  - `settlementReads` — the cached `events` read in `lib/board.ts`. It is one read per cache window per isolate, not
 *    one per call or one per view: `CACHE_TTL_MS = 60_000`, so 1,440 windows in a day for a single isolate;
 *  - `staticServes` — calls answered from the committed `public/hosted/static-payload.json` asset. They are recorded
 *    for the reader's arithmetic, but they do not invoke the Worker, so they contribute 0 to `originRequests`.
 *
 * `isolates` is an assumption, not a fact: the cache is per isolate, and the platform does not publish a fleet size.
 * The model prints the term with the assumption beside it so a reader can substitute their own.
 */

/** Cloudflare's free Workers plan: 100,000 requests a day (the task's stated cap; not re-derived from memory). */
export const FREE_TIER_DAILY_REQUESTS = 100_000;

export interface PlayerDayInput {
  players: number;
  callsPerMinute: number;
  minutes: number;
  /** The board's cache window; `board.ts` sets `CACHE_TTL_MS = 60_000`. */
  boardCacheSeconds: number;
  /** Per-isolate cache assumption. Default 1; the model is linear in it. */
  isolates?: number;
}

export interface PlayerDayModel {
  /** Seller calls: the traffic that must not reach our origin. */
  calls: number;
  beacons: number;
  negotiations: number;
  settlementReads: number;
  /** Static asset answers; does not invoke the Worker. */
  staticServes: number;
  /** Requests that actually reach our origin under the new design. */
  originRequests: number;
  /** The same day under request-scored play, for the contrast. */
  requestScoredOriginRequests: number;
}

export function simulatePlayerDay(input: PlayerDayInput): PlayerDayModel {
  const isolates = input.isolates ?? 1;
  const calls = input.players * input.callsPerMinute * input.minutes;
  const beacons = input.players;
  const negotiations = input.players;
  const settlementReads = Math.ceil((input.minutes * 60) / input.boardCacheSeconds) * isolates;
  const staticServes = calls;
  return {
    calls,
    beacons,
    negotiations,
    settlementReads,
    staticServes,
    originRequests: beacons + negotiations + settlementReads,
    requestScoredOriginRequests: calls,
  };
}

/** The arithmetic in one line, for a test failure message and for a reader who wants the terms, not the total. */
export function explainPlayerDay(model: PlayerDayModel, input: PlayerDayInput): string {
  const isolates = input.isolates ?? 1;
  const fmt = (n: number) => n.toLocaleString("en-US");
  return [
    `${fmt(input.players)} players × ${fmt(input.callsPerMinute)} calls/min × ${fmt(input.minutes)} min = ${fmt(model.calls)} seller calls`,
    `(request-scored: ${fmt(model.requestScoredOriginRequests)} origin requests, over ${fmt(FREE_TIER_DAILY_REQUESTS)})`,
    `new path: ${fmt(model.beacons)} beacons + ${fmt(model.negotiations)} negotiations + ` +
      `${fmt(model.settlementReads)} settlement reads ` +
      `(${fmt(Math.ceil((input.minutes * 60) / input.boardCacheSeconds))} × ${isolates} isolate) ` +
      `= ${fmt(model.originRequests)} origin requests`,
    `${fmt(model.staticServes)} calls served from the static asset, 0 Worker invocations`,
    `cap ${fmt(FREE_TIER_DAILY_REQUESTS)}`,
  ].join("; ");
}
