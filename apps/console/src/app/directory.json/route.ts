import { DIRECTORY, directorySearchPayload } from "@/lib/directory";
import { handleBoardFeed } from "@/lib/board-feed";
import { consoleBoardFeedDeps } from "@/lib/board-feed-deps";

/**
 * `/directory.json` — the same directory the page renders, for agents, and the free search over it (#1268, #497, #1637).
 *
 * It serves the committed snapshot unchanged when there are no query parameters. A query filters that
 * same snapshot over HTTP: `?q=weather`, `?host=`, `?category=`, `?method=`, `?minPrice=`, `?maxPrice=`.
 * There is no payment challenge and no meter on this route: the discovery step stays free.
 *
 * `/directory` reads the same module, and `apps/console/tests/directory.test.ts` asserts the two carry
 * the same rows, so this endpoint cannot drift into a second, more flattering copy.
 *
 * Public without a key at the anonymous rate; `Authorization: Bearer psk_…` raises the limit and rows usage per key.
 * A strong `ETag` + `If-None-Match` answers 304 when the body is unchanged. The board is not paywalled.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  return handleBoardFeed(
    request,
    { resource: "directory", payload: directorySearchPayload(DIRECTORY, params) },
    consoleBoardFeedDeps,
  );
}
