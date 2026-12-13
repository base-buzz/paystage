import { NextResponse } from "next/server";

import {
  FEED_COUNT_BASIS,
  FEED_CURSOR_FORMAT,
  clampFeedLimit,
  deriveFeed,
  feedToNdjson,
  parseFeedCursor,
} from "@/lib/arena-feed";
import { readBoard } from "@/lib/board";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

function fail(status: number, code: string, detail: string, extra: Record<string, unknown> = {}): Response {
  return NextResponse.json({ ok: false, code, error: code, detail, ...extra }, { status, headers: NO_STORE });
}

/**
 * #1070: `GET /arena/feed` — the tape as a cursor feed an agent can subscribe to without a browser.
 *
 *   GET /arena/feed                                → the newest 200 settlements, oldest line first
 *   GET /arena/feed?since=<id>                     → only lines strictly after that id
 *   GET /arena/feed?since=<id>&format=ndjson       → the same page as NDJSON, one settlement per line
 *
 * The cursor is the `id` of the last line returned (`<settlement-ms>:<tx-hash>`); it is also sent as the
 * `x-arena-cursor` response header, so a client does not have to parse the body to resume. A malformed cursor is a
 * `400 invalid_cursor`, not a silent full replay. An unreadable board is a `503 board_unavailable` with the reason,
 * never an empty feed that reads as a quiet arena.
 *
 * The existing `/arena/tape` route is unchanged; this route is additive and reads the same cached board.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const rawSince = url.searchParams.get("since");
  const since = parseFeedCursor(rawSince);
  if (rawSince !== null && since === null) {
    return fail(400, "invalid_cursor", `cursor must be ${FEED_CURSOR_FORMAT}`, { cursorFormat: FEED_CURSOR_FORMAT });
  }

  const limit = clampFeedLimit(url.searchParams.get("limit"));
  const now = Date.now();
  const read = await readBoard(now);
  if (!read.ok) {
    return fail(503, "board_unavailable", "the settlement index could not be read, so the feed is unavailable", {
      reason: read.reason,
      degrade: "retry later; an unavailable read is never cached as an empty feed",
    });
  }

  const page = deriveFeed(read.settlements, read.market, now, { since, limit });
  const headers: Record<string, string> = {
    ...NO_STORE,
    "x-arena-cursor": page.cursor ?? "",
  };

  const wantsNdjson =
    url.searchParams.get("format") === "ndjson" ||
    (request.headers.get("accept") ?? "").includes("application/x-ndjson");

  if (wantsNdjson) {
    return new Response(feedToNdjson(page.events), {
      status: 200,
      headers: { ...headers, "content-type": "application/x-ndjson; charset=utf-8" },
    });
  }

  return NextResponse.json(
    {
      ok: true,
      counts: "settlements",
      basis: FEED_COUNT_BASIS,
      cursor: page.cursor,
      cursorFormat: FEED_CURSOR_FORMAT,
      windowDays: page.windowDays,
      windowSettlements: page.windowSettlements,
      returned: page.events.length,
      events: page.events,
      at: now,
      next: page.cursor
        ? `/arena/feed?since=${encodeURIComponent(page.cursor)}&limit=${limit}`
        : `/arena/feed?limit=${limit}`,
    },
    { status: 200, headers },
  );
}
