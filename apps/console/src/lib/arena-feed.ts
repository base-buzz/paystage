import {
  ARENA_WINDOW_DAYS,
  controlledAddresses,
  hostByPayee,
  labelSettlement,
  type LedgerLine,
} from "@/lib/arena";
import type { MarketView, Settlement } from "@/lib/board-model";

/**
 * #1070: the tape as a feed, not a rendered page.
 *
 * The page's tape is a 24-row visual sample. A program needs a cursor it can hand back and a guarantee that the
 * second call contains only what the first did not. This module is that rule, kept pure so the route and the test
 * cannot disagree:
 *
 *  - **One line is one settlement**, keyed by `id = "<settlement-ms>:<tx-hash>"`, the same event the leaderboard
 *    counts. The feed is ordered by that id ascending, so a client can resume from the last id it saw.
 *  - **`since` is exclusive.** A line is returned only when its id sorts strictly after the cursor. The cursor is the
 *    last line of the previous page, not the time it was fetched, which is why a quiet chain returns an empty list
 *    instead of replaying the sample.
 *  - **A cursor that is not in the current window still works**: only its settlement instant is usable, so a client
 *    that restarts after the window slides gets everything newer than that instant. This is stated in the docs rather
 *    than silently returning the full window.
 *  - **The count basis is settlements.** This is the same number the seller leaderboard ranks by: USDC transfers,
 *    once per transaction hash, not entries and not HTTP calls.
 */

export interface ArenaFeedEvent extends LedgerLine {
  id: string;
  type: "settlement";
}

export interface FeedCursor {
  at: number;
  tx: string;
}

export const FEED_CURSOR_FORMAT = "<settlement-ms>:<0x transaction hash>";

const TX_PATTERN = /^0x[0-9a-fA-F]{64}$/;

/** `1720000000000:0xabc…` — the id and the cursor are the same string on purpose. */
export function feedEventId(at: number, tx: string): string {
  return `${Math.trunc(at)}:${tx.toLowerCase()}`;
}

export function parseFeedCursor(raw: string | null | undefined): FeedCursor | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  const separator = raw.indexOf(":");
  if (separator <= 0) return null;
  const atRaw = raw.slice(0, separator);
  const tx = raw.slice(separator + 1).toLowerCase();
  if (!/^\d{1,16}$/.test(atRaw) || !TX_PATTERN.test(tx)) return null;
  return { at: Number(atRaw), tx };
}

/** Strictly after, by (instant, transaction hash). */
export function cursorIsBefore(event: ArenaFeedEvent, cursor: FeedCursor): boolean {
  if (event.at !== cursor.at) return event.at > cursor.at;
  return event.tx.toLowerCase() > cursor.tx;
}

export interface FeedPage {
  events: ArenaFeedEvent[];
  /** The id to send as `since` on the next call; unchanged from the request when no line is returned. */
  cursor: string | null;
  windowDays: number;
  /** Settlements inside the window before the `since` filter — the denominator behind the returned events. */
  windowSettlements: number;
}

export const FEED_MAX_LIMIT = 500;
export const FEED_DEFAULT_LIMIT = 200;

export function clampFeedLimit(raw: string | null | undefined): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return FEED_DEFAULT_LIMIT;
  return Math.min(FEED_MAX_LIMIT, Math.max(1, parsed));
}

/**
 * Build one page. `since` must already be parsed (or null); the route maps a malformed cursor to a 400 before calling
 * this. Lines are de-duplicated by transaction hash exactly as the ledger is, so a retried log cannot appear twice.
 */
export function deriveFeed(
  settlements: Settlement[] | null,
  market: MarketView | null,
  now: number,
  options: { since?: FeedCursor | null; limit?: number } = {},
): FeedPage {
  if (!settlements) {
    return { events: [], cursor: null, windowDays: ARENA_WINDOW_DAYS, windowSettlements: 0 };
  }
  const since = options.since ?? null;
  const limit = Math.min(FEED_MAX_LIMIT, Math.max(1, options.limit ?? FEED_DEFAULT_LIMIT));
  const cutoff = now - ARENA_WINDOW_DAYS * 86_400_000;
  const controlled = controlledAddresses(market);
  const hosts = hostByPayee(market);

  const seen = new Set<string>();
  const windowEvents: ArenaFeedEvent[] = [];
  for (const settlement of settlements) {
    if (settlement.at < cutoff) continue;
    const tx = settlement.tx.toLowerCase();
    if (seen.has(tx)) continue;
    seen.add(tx);
    windowEvents.push({
      id: feedEventId(settlement.at, tx),
      type: "settlement",
      at: settlement.at,
      host: hosts.get(settlement.payee.toLowerCase()) ?? null,
      payee: settlement.payee,
      amountUsd: settlement.amountUsd,
      provenance: labelSettlement(settlement, controlled),
      tx,
    });
  }

  windowEvents.sort((a, b) => a.at - b.at || a.tx.localeCompare(b.tx));
  const after = since ? windowEvents.filter((event) => cursorIsBefore(event, since)) : windowEvents;
  const events = after.slice(0, limit);
  return {
    events,
    cursor: events.length > 0 ? events[events.length - 1]!.id : (since ? feedEventId(since.at, since.tx) : null),
    windowDays: ARENA_WINDOW_DAYS,
    windowSettlements: windowEvents.length,
  };
}

/** The feed's one-line basis, shared by the page-facing tape JSON and the feed itself. */
export const FEED_COUNT_BASIS =
  "Settlements — one USDC transfer to a seller's payee on Base mainnet, counted once per transaction hash. Not entries and not HTTP calls.";

/** The NDJSON body: one event per line, no envelope, no rendered markup. */
export function feedToNdjson(events: readonly ArenaFeedEvent[]): string {
  return events.map((event) => JSON.stringify(event)).join("\n") + (events.length > 0 ? "\n" : "");
}
