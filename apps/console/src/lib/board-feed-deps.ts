import type { BoardFeedDeps, BoardFeedStoreFailure } from "@/lib/board-feed";

function storeFailure(reason: string): BoardFeedStoreFailure {
  if (reason === "not_configured" || reason === "no_service_key" || reason === "forbidden" || reason === "unreachable") {
    return reason;
  }
  return "unreachable";
}

/**
 * Server wiring for the 402board keyed feed (#1637) onto the #1631 account layer.
 *
 * The store is imported lazily inside each call so importing a route in a unit test that only
 * exercises the public (anonymous) path does not pull the `server-only` account store in. One
 * place maps the store's `StoreResult` shape into the feed's deps so the route handlers and tests
 * share the same contract. Key lookup fails closed; a usage write or read failure is logged and
 * never turns a keyed call into an error.
 */
export const consoleBoardFeedDeps: BoardFeedDeps = {
  async findAccountByKeyHash(keyHash) {
    const { getAccountRowByKeyHash } = await import("@/lib/developer-store");
    const result = await getAccountRowByKeyHash(keyHash);
    if (!result.ok) return { ok: false, reason: storeFailure(result.reason) };
    return { ok: true, account: result.value };
  },
  async recordUsage(record) {
    const { recordAccountUsage } = await import("@/lib/developer-store");
    const result = await recordAccountUsage(record);
    if (!result.ok) {
      console.log(
        JSON.stringify({
          level: "warn",
          msg: "board_feed_usage_write_failed",
          reason: result.reason,
        }),
      );
    }
  },
  async listUsage(accountId) {
    const { listAccountUsage } = await import("@/lib/developer-store");
    const result = await listAccountUsage(accountId);
    if (!result.ok) return { ok: false, reason: storeFailure(result.reason) };
    return { ok: true, rows: result.value };
  },
};
