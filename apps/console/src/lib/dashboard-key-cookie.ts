import "server-only";

import { cookies } from "next/headers";

import { bearerAppKeyFromHeader, hashAppKey } from "@/lib/developer-program";
import { getAccountRowByKeyHash } from "@/lib/developer-store";
import { SIWE_SESSION_COOKIE, open } from "@/lib/siwe/session";

/**
 * The dashboard's second door: a key the holder pasted into this browser (#1633).
 *
 * The key never travels in a URL. `POST /api/developers/dashboard/enter` checks it against
 * `developer_accounts` by hash and seals it into this httpOnly cookie; the page then reads the
 * account exactly as it would from an `Authorization` header. Nothing about the key is stored in
 * plaintext: the cookie holds the key sealed by the SIWE session secret, which this server can
 * open and a browser cannot read (httpOnly) or forge (HMAC).
 *
 * A key cookie is a *browser convenience*, not a second identity system: it names one account by
 * the same hash lookup, and the account page still decides access from that row.
 */
export const DASHBOARD_KEY_COOKIE = "paystage_dashboard_key";
/** A day: long enough to check the dashboard in a session, short enough that a shared machine forgets. */
export const DASHBOARD_KEY_TTL = 24 * 3600;

export type KeyCookieRead =
  | { state: "absent" }
  | { state: "present"; accountId: string }
  | { state: "invalid" };

/** Read and resolve the key cookie to an account id. Never returns the key. */
export async function readDashboardKeyCookie(): Promise<KeyCookieRead> {
  const store = await cookies();
  const token = store.get(DASHBOARD_KEY_COOKIE)?.value;
  if (!token) return { state: "absent" };
  const opened = await open(token);
  if (!opened) return { state: "invalid" };
  const key = opened.payload;
  const account = await getAccountRowByKeyHash(await hashAppKey(key));
  if (!account.ok) return { state: "invalid" };
  if (!account.value || account.value.revoked_at) return { state: "invalid" };
  return { state: "present", accountId: account.value.id };
}

/**
 * True when this request carries a pasted-key cookie. The page uses it to decide the door it
 * reads through; it is not an authorisation by itself (the lookup above is).
 */
export async function hasDashboardKeyCookie(): Promise<boolean> {
  const store = await cookies();
  return Boolean(store.get(DASHBOARD_KEY_COOKIE)?.value);
}

/** The signed-in wallet, lower-cased, or null. Read for the copy when a wallet has claimed nothing. */
export async function walletFromCookie(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(SIWE_SESSION_COOKIE)?.value;
  if (!token) return null;
  const opened = await open(token);
  if (!opened) return null;
  const address = opened.payload.trim().toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(address) ? address : null;
}

/** Keep the bearer path and the cookie path on one sentence so they cannot drift. */
export const KEY_DOORS_NOTE =
  "A key opens its own account only: pasted in this browser (an httpOnly sealed cookie) or sent as `Authorization: Bearer psk_…`. A wallet session opens the accounts it has claimed.";
