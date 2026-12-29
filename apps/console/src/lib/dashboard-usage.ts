import "server-only";

import { isSupabaseConfigured } from "@/lib/supabase";
import { listAccountUsage, type UsageRowLike } from "@/lib/developer-store";

/**
 * The dashboard's usage read, with its cap and its failure mode made explicit (#1633).
 *
 * The rows are the account's own (`developer_usage`, filtered by `account_id` in the store), so
 * there is no path here by which one key's calls can appear under another's. A failed read is
 * returned as a failure: the page says the usage could not be read rather than drawing zeroes,
 * because "0 calls" and "the read failed" are the two states a dashboard must never merge.
 */
export const DASHBOARD_USAGE_LIMIT = 200;

export type UsageRead =
  | { ok: true; rows: UsageRowLike[]; limit: number }
  | { ok: false; reason: "not_configured" | "unavailable" };

export async function readDashboardUsage(accountId: string, limit = DASHBOARD_USAGE_LIMIT): Promise<UsageRead> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const result = await listAccountUsage(accountId, limit);
  if (!result.ok) {
    return { ok: false, reason: result.reason === "not_configured" ? "not_configured" : "unavailable" };
  }
  return { ok: true, rows: result.value, limit };
}
