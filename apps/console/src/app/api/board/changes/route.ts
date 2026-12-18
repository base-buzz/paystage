import { handleBoardChanges } from "@/lib/board-feed";
import { consoleBoardFeedDeps } from "@/lib/board-feed-deps";

/**
 * `GET /api/board/changes` — the 402board change feed (#1637).
 *
 * Public and keyed alike, on the same anonymous/keyed rate contract: without `since` it lists
 * both feed resources with their ETags and a cursor; with `?since=<cursor>` it lists only the
 * resources whose ETag changed. `If-None-Match` returns 304 when the document itself is unchanged.
 * The board's public pages and JSON stay public; the key raises the rate and rows usage per key.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request = new Request("https://402board.com/api/board/changes"),
): Promise<Response> {
  return handleBoardChanges(request, consoleBoardFeedDeps);
}
