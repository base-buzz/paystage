import { directoryPayload } from "@/lib/directory";
import { handleBoardFeed } from "@/lib/board-feed";
import { consoleBoardFeedDeps } from "@/lib/board-feed-deps";

/**
 * `/directory.json` — the same directory the page renders, for agents (#497, #1637).
 *
 * It serves the committed snapshot unchanged. `/directory` reads the same module, and
 * `apps/console/tests/directory.test.ts` asserts the two carry the same rows, so this endpoint cannot drift into a
 * second, more flattering copy.
 *
 * Public without a key at the anonymous rate; `Authorization: Bearer psk_…` raises the limit and rows usage per key.
 * A strong `ETag` + `If-None-Match` answers 304 when the snapshot is unchanged. The board is not paywalled.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request = new Request("https://402board.com/directory.json"),
): Promise<Response> {
  return handleBoardFeed(
    request,
    { resource: "directory", payload: directoryPayload() },
    consoleBoardFeedDeps,
  );
}
