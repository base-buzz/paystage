import { NextResponse } from "next/server";

import replayJson from "@/lib/settlements-feed-replay.generated.json";

/**
 * The board's settlement cursor (#632).
 *
 * The pump.fun brief in the row is explicit: **a card animates on arrival, never on a timer**, and the window is the pipeline strip's, not a banner's. That
 * needs a cheap poll with a cursor, so a viewer asks "what is new since X" and gets zero cards when nothing has moved — not the whole feed again, and not a
 * spinner pretending to work.
 *
 * **What this is not:** a live chain read. The cursor is over the **committed snapshot**, so `since` means "since this snapshot", and the payload says so in a
 * field rather than in a comment. Reading blocks per request is the shape that made `402board.com/` hang (E13/E12) and the live path is #734's Durable
 * Object; this route is the honest interim the row can be judged against.
 *
 *   GET /api/board/settlements                 → the whole snapshot window, with a cursor
 *   GET /api/board/settlements?since=<cursor>  → only the cards after that cursor (empty array when nothing is new)
 *
 * Exit shape: `{ cursor, generatedAt, window, cards, totals, mode: "snapshot" }` — no 5xx on an unknown cursor, because a client restarting from an old
 * cursor is a normal event, not an error.
 */
export const dynamic = "force-dynamic";

interface Snapshot {
  generatedAt: string;
  window: { fromBlock: number; toBlock: number } | null;
  cards: Array<Record<string, unknown> & { at?: string; txHash?: string }>;
  totals: { transfers: number; cards: number; usdc: number; addresses: number; buyers: number };
}

const SNAPSHOT = replayJson as unknown as Snapshot;

/**
 * A cursor is `generatedAt:index` — the snapshot's own identity plus a position in it.
 *
 * Deliberately readable and opaque at the same time: a client can hold it, and a cursor from an older snapshot simply returns the current window rather than a
 * confusing empty answer, because "nothing is new since a window I no longer have" is a lie about a real change.
 */
function makeCursor(snapshot: Snapshot, index: number): string {
  return `${snapshot.generatedAt}#${Math.max(0, Math.min(snapshot.cards.length, index))}`;
}

function parseCursor(raw: string | null): { generatedAt: string; index: number } | null {
  if (!raw) return null;
  const m = /^(.+)#(\d+)$/.exec(raw);
  if (!m) return null;
  const index = Number(m[2]);
  return Number.isFinite(index) ? { generatedAt: m[1], index } : null;
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const since = parseCursor(url.searchParams.get("since"));

  const cards = Array.isArray(SNAPSHOT.cards) ? SNAPSHOT.cards : [];
  /**
   * Same snapshot → only what is after the cursor. A different (or unknown) snapshot → the whole window, because the client's position no longer refers to
   * anything and returning nothing would hide a change that did happen.
   */
  const sameSnapshot = since?.generatedAt === SNAPSHOT.generatedAt;
  const slice = since && sameSnapshot ? cards.slice(since.index) : cards;

  return NextResponse.json(
    {
      mode: "snapshot",
      cursor: makeCursor(SNAPSHOT, since && sameSnapshot ? since.index + slice.length : cards.length),
      generatedAt: SNAPSHOT.generatedAt,
      window: SNAPSHOT.window,
      cards: slice,
      totals: SNAPSHOT.totals,
      note: "the cursor is over the committed snapshot, not the chain; the live stream is #734",
    },
    {
      /**
       * No cache: the whole point is that a poll sees the newest snapshot. `s-maxage=0` also keeps an intermediary from serving one viewer another's cursor.
       */
      headers: { "cache-control": "no-store" },
    },
  );
}
