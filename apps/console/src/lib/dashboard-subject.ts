import "server-only";

import {
  bearerAppKeyFromHeader,
  hashAppKey,
  type DeveloperAccountRow,
} from "@/lib/developer-program";
import { getAccountRow, getAccountRowByKeyHash, listAccountRowsByOwner } from "@/lib/developer-store";
import { sessionFromRequest } from "@/lib/developer-auth";
import { hasDashboardKeyCookie, readDashboardKeyCookie } from "@/lib/dashboard-key-cookie";

/**
 * Which account the dashboard reads, and through which door (#1633).
 *
 * Three outcomes, and the middle one is the important one:
 *   - `account`  — exactly one account, and the reason it is this one;
 *   - `choose`   — a session claimed more than one account: the page lists them and reads none
 *                  until one is picked (`?account=<id>`), because picking the first would show
 *                  a wallet one key's usage under another key's name;
 *   - `none`     — no key and no session. The page shows the sign-in card, not an empty dashboard.
 *
 * A key on the request always wins over the session (an agent checking a key should not be
 * silently shown the browser's wallet account), and a key can only ever name its own account:
 * a key for account A requesting `?account=B` reads nothing.
 */
export type DashboardSubject =
  | { state: "account"; account: DeveloperAccountRow; via: "key" | "session"; candidates: number }
  | { state: "choose"; accounts: DeveloperAccountRow[]; wallet: string }
  | { state: "none"; reason: "no_key_no_session" | "session_unconfigured" | "store_unavailable" | "not_configured" }
  | { state: "key_refused"; reason: "malformed" | "invalid" | "revoked" | "store_unavailable" | "not_configured" };

const ID_RE = /^[0-9a-f]{24}$/;

export async function resolveDashboardSubject(
  request: Request,
  requestedAccountId: string | null,
): Promise<DashboardSubject> {
  const bearer = bearerAppKeyFromHeader(request.headers.get("authorization"));
  if (bearer.state === "malformed") return { state: "key_refused", reason: "malformed" };

  if (bearer.state === "present") {
    // A key is matched by hash and nothing else: the id in the query string cannot widen it.
    if (requestedAccountId && !ID_RE.test(requestedAccountId)) {
      return { state: "key_refused", reason: "invalid" };
    }
    const found = await getAccountRowByKeyHash(await hashAppKey(bearer.key));
    if (!found.ok) {
      return {
        state: "key_refused",
        reason: found.reason === "not_configured" ? "not_configured" : "store_unavailable",
      };
    }
    if (!found.value) return { state: "key_refused", reason: "invalid" };
    if (found.value.revoked_at) return { state: "key_refused", reason: "revoked" };
    if (requestedAccountId && requestedAccountId !== found.value.id) {
      // Another account's id is not found, never "forbidden": the id must not be confirmed.
      return { state: "key_refused", reason: "invalid" };
    }
    return { state: "account", account: found.value, via: "key", candidates: 1 };
  }

  /**
   * The pasted-key cookie, in this browser only. It is checked against the same account row by
   * the same hash, so it can never name an account the key does not open; `?account=` cannot
   * widen it either.
   */
  if (await hasDashboardKeyCookie()) {
    if (requestedAccountId && !ID_RE.test(requestedAccountId)) {
      return { state: "key_refused", reason: "invalid" };
    }
    const pasted = await readDashboardKeyCookie();
    if (pasted.state === "invalid") return { state: "key_refused", reason: "invalid" };
    if (pasted.state === "present") {
      if (requestedAccountId && requestedAccountId !== pasted.accountId) {
        return { state: "key_refused", reason: "invalid" };
      }
      const found = await getAccountRow(pasted.accountId);
      if (!found.ok) return { state: "key_refused", reason: "store_unavailable" };
      if (!found.value) return { state: "key_refused", reason: "invalid" };
      return { state: "account", account: found.value, via: "key", candidates: 1 };
    }
  }

  const session = await sessionFromRequest(request);
  if (!session.ok) {
    if (session.error === "session_unconfigured") return { state: "none", reason: "session_unconfigured" };
    return { state: "none", reason: "no_key_no_session" };
  }

  const rows = await listAccountRowsByOwner(session.address);
  if (!rows.ok) {
    return {
      state: "none",
      reason: rows.reason === "not_configured" ? "not_configured" : "store_unavailable",
    };
  }
  if (rows.value.length === 0) {
    // Signed in, but this wallet has claimed nothing: the page offers to claim a key, not an empty list.
    return { state: "none", reason: "no_key_no_session" };
  }
  if (rows.value.length === 1) {
    return { state: "account", account: rows.value[0]!, via: "session", candidates: 1 };
  }
  const picked = requestedAccountId ? rows.value.find((row) => row.id === requestedAccountId) : undefined;
  if (picked) return { state: "account", account: picked, via: "session", candidates: rows.value.length };
  return { state: "choose", accounts: rows.value, wallet: session.address };
}
