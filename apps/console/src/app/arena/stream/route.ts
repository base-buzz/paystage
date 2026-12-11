import { NextResponse } from "next/server";

import { readArenaStream } from "@/lib/arena-stream";

/**
 * #734: `GET /arena/stream` — the arena's live Base read, as a short poll.
 *
 *   GET /arena/stream                    → the current block height and the newest ~12 transfers
 *   GET /arena/stream?since=<cursor>     → only what landed after that cursor (empty list when the chain is quiet)
 *
 * The response is `{ ok, mode, block, cursor, window, settlements }`. A cursor is `block:logIndex`; an unknown or stale
 * cursor simply reads the clamped recent window rather than failing, because a client restarting is normal.
 *
 * **Transport:** a poll, not SSE and not a WebSocket/Durable Object. The console is a request-scoped Worker page; a
 * cursor poll is stateless, needs no new infrastructure, and its failure is a single honest `503` the page can degrade
 * from. See `docs/decisions.md` for the alternative and the reversal cost.
 *
 * **What is not here:** no HTTP call is counted, no key is echoed, and no seller is named unless the payee is in the
 * committed registry. The only numbers are the block height and decoded USDC transfers.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

export async function GET(request: Request): Promise<Response> {
  const since = new URL(request.url).searchParams.get("since");
  const read = await readArenaStream({ since });

  if (!read.ok) {
    /**
     * A 503 is the page's degrade signal. The body still says which side failed and that the committed capture is the
     * fallback, so a reader of the JSON sees the same fact the page prints.
     */
    return NextResponse.json(
      {
        ok: false,
        mode: "unavailable",
        reason: read.reason,
        detail: read.detail,
        block: null,
        cursor: null,
        settlements: [],
        degrade: "the page renders arena-capture.generated.json with its own date instead",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      mode: "live",
      at: Date.now(),
      block: read.block,
      cursor: read.cursor,
      window: read.window,
      settlements: read.settlements,
      scannedLogs: read.scannedLogs,
      note:
        "USDC Transfer logs on Base mainnet, decoded from eth_getLogs. A seller is named only when the payee is in the " +
        "committed registry; an unmatched payee stays unknown.",
    },
    { headers: NO_STORE },
  );
}
