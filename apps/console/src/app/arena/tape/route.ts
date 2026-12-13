import { NextResponse } from "next/server";
import { readBoard } from "@/lib/board";
import { ARENA_WINDOW_DAYS, deriveLedger } from "@/lib/arena";
import { FEED_COUNT_BASIS } from "@/lib/arena-feed";

/**
 * The arena's tape, for the five-second pulse.
 *
 * It is deliberately cheap: `readBoard()` is the same read the page uses and it is cached for a minute, so this endpoint
 * cannot become a per-viewer settlement query. Cloudflare may cache the answer for 30s on top of that. Nothing here
 * counts a request — the tape is settlements, which is the only thing the arena scores.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const read = await readBoard();
  const now = Date.now();
  const ledger = deriveLedger(read.ok ? read.settlements : null, read.ok ? read.market : null, now);
  return NextResponse.json(
    {
      at: now,
      ok: read.ok,
      windowDays: ARENA_WINDOW_DAYS,
      settlements: ledger.settlements,
      // #1070: the tape is settlements, and it says so in the JSON a program reads — never a bare count.
      counts: "settlements",
      basis: FEED_COUNT_BASIS,
      tape: ledger.tape,
      // The cursor feed is the additive endpoint; this JSON stays the page's five-second sample.
      feed: "/arena/feed",
    },
    {
      headers: {
        "cache-control": "public, max-age=0, s-maxage=30, stale-while-revalidate=30",
      },
    },
  );
}
