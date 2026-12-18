import { handleBoardUsage } from "@/lib/board-feed";
import { consoleBoardFeedDeps } from "@/lib/board-feed-deps";

/**
 * `GET /api/board/usage` — the keyed feed's per-key usage ledger (#1637).
 *
 * Requires `Authorization: Bearer psk_…`; a missing key answers 401 rather than leaking a
 * different account's rows. Returns one row per keyed call (`account_id`, `key_prefix`, `path`,
 * `method`, `status`, `decision`, `occurred_at`) and never stores an IP, user agent or email.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request = new Request("https://402board.com/api/board/usage"),
): Promise<Response> {
  return handleBoardUsage(request, consoleBoardFeedDeps);
}
