import { NextResponse } from "next/server";

import { NO_STORE, jsonError, storeErrorResponse } from "@/lib/developer-api";
import { hashAppKey, isAppKeyShaped } from "@/lib/developer-program";
import { getAccountRowByKeyHash } from "@/lib/developer-store";
import { DASHBOARD_KEY_COOKIE, DASHBOARD_KEY_TTL } from "@/lib/dashboard-key-cookie";
import { SIWE_SESSION_COOKIE, cookieOptions, seal } from "@/lib/siwe/session";

/**
 * Open the dashboard with a pasted key (#1633).
 *
 *   POST /api/developers/dashboard/enter  { key: "psk_…" }
 *
 * The key is checked by hash against `developer_accounts`, then sealed into an httpOnly cookie
 * for this browser and never echoed back. A bad key writes nothing: the answer is a 401 with
 * the reason, and the existing cookie (if any) is left alone rather than cleared by an attacker
 * who can make the holder submit a typo.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: { key?: unknown };
  try {
    body = (await request.json()) as { key?: unknown };
  } catch {
    return jsonError("invalid_json", 400);
  }
  const key = typeof body.key === "string" ? body.key.trim() : "";
  if (!isAppKeyShaped(key)) return jsonError("invalid_api_key", 401);

  const found = await getAccountRowByKeyHash(await hashAppKey(key));
  if (!found.ok) return storeErrorResponse(found.reason);
  if (!found.value) return jsonError("invalid_api_key", 401);
  if (found.value.revoked_at) return jsonError("revoked_api_key", 401);

  let sealed: string;
  try {
    sealed = await seal(key, DASHBOARD_KEY_TTL);
  } catch {
    return jsonError("session_unconfigured", 503);
  }

  const response = NextResponse.json(
    { ok: true, account: { id: found.value.id, property: found.value.property, key_prefix: found.value.key_prefix } },
    { headers: NO_STORE },
  );
  response.cookies.set(
    DASHBOARD_KEY_COOKIE,
    sealed,
    cookieOptions({ maxAge: DASHBOARD_KEY_TTL, host: new URL(request.url).host }),
  );
  return response;
}

/** Leave the dashboard: clear the pasted-key cookie. The wallet session is `/api/siwe/logout`'s job. */
export async function DELETE(request: Request) {
  const response = NextResponse.json({ ok: true }, { headers: NO_STORE });
  response.cookies.set(DASHBOARD_KEY_COOKIE, "", {
    ...cookieOptions({ maxAge: 0, host: new URL(request.url).host }),
  });
  // Never touch the wallet cookie here: one door's exit is not the other's.
  void SIWE_SESSION_COOKIE;
  return response;
}
