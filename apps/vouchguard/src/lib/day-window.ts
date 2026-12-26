/**
 * The one 24-hour window, shared by every VouchGuard surface (#1827).
 *
 * The guard enforces `max_per_day_usdc` over a fixed UTC day (aligned to the Unix epoch, which is
 * midnight UTC: `utcDayStartMs` in `packages/x402-guard/src/pass.ts`). The dashboard must reduce the
 * same ledger to the same window, or a pass can show headroom the guard will refuse, or refuse a
 * payment the dashboard says is inside the cap.
 *
 * This module exists because that rule was written more than once: `settlements.ts` had the epoch
 * arithmetic inline and `pass-ledger.ts` had its own `dayStartMs`. Two definitions of one cap is the
 * defect; one function imported by both is the fix. The guard's copy stays where it is (VouchGuard
 * does not depend on the guard package), and both test files pin the same boundary instants.
 *
 * Nothing here reads a clock: the caller passes the instant.
 */

export const UTC_DAY_MS = 86_400_000;

/** The first instant of the UTC day containing `nowMs`. */
export function utcDayStartMs(nowMs: number): number {
  return Math.floor(nowMs / UTC_DAY_MS) * UTC_DAY_MS;
}

/** The first instant of the next UTC day; the current window is `[start, end)`. */
export function utcDayEndMs(nowMs: number): number {
  return utcDayStartMs(nowMs) + UTC_DAY_MS;
}

/** True when `atMs` falls in the same UTC day as `nowMs`. */
export function inUtcDay(atMs: number, nowMs: number): boolean {
  return atMs >= utcDayStartMs(nowMs) && atMs < utcDayEndMs(nowMs);
}
