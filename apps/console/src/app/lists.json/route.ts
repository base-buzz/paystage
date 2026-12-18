import { listsPayload } from "@/lib/lists-api";
import { handleBoardFeed } from "@/lib/board-feed";
import { consoleBoardFeedDeps } from "@/lib/board-feed-deps";

/**
 * `/lists.json` — the deny lists as JSON (#1173), on the keyed feed contract (#1637).
 *
 * Served directly for a machine that wants a stable JSON URL, and via the middleware's content negotiation when a
 * caller sends `Accept: application/json` to `/lists`. Both read `listsPayload()`, which reads the same generated
 * manifest the `/lists` page renders, so the page and the API cannot disagree.
 *
 * Public without a key at the anonymous rate; `Authorization: Bearer psk_…` raises the limit and rows usage per key.
 * A strong `ETag` + `If-None-Match` answers 304 when the manifest is unchanged. The lists page and JSON stay public.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request = new Request("https://402board.com/lists.json"),
): Promise<Response> {
  return handleBoardFeed(
    request,
    { resource: "lists", payload: listsPayload() },
    consoleBoardFeedDeps,
  );
}
