import { NextResponse } from "next/server";

import { NO_STORE, jsonError, storeErrorResponse } from "@/lib/developer-api";
import { sessionFromRequest } from "@/lib/developer-auth";
import { bearerAppKeyFromHeader, hashAppKey } from "@/lib/developer-program";
import { claimAppRecord } from "@/lib/developer-store";

/**
 * Claim an anonymous API-key account with a signed SIWE session (#1631).
 *
 *   POST /api/developers/apps/:id/claim
 *   Cookie: paystage_siwe_session=…      — a live SIWE session (the signed claim)
 *   Authorization: Bearer psk_…          — the key being claimed
 *
 * The account row's `owner_address` is set here and only here. Both proofs are required: the
 * session proves the wallet signed a SIWE message, and the key proves the caller holds the
 * account being claimed. A body is ignored, so no client can name another wallet.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_RE = /^[0-9a-f]{24}$/;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!ID_RE.test(id)) return jsonError("invalid_id", 400);

  const session = await sessionFromRequest(request);
  if (!session.ok) return jsonError(session.error, session.status);

  const bearer = bearerAppKeyFromHeader(request.headers.get("authorization"));
  if (bearer.state === "malformed") return jsonError("invalid_api_key", 401);
  if (bearer.state === "absent") return jsonError("missing_key", 401);

  const claimed = await claimAppRecord({
    id,
    keyHash: await hashAppKey(bearer.key),
    ownerAddress: session.address,
    claimedAt: new Date().toISOString(),
  });
  if (!claimed.ok) return storeErrorResponse(claimed.reason);

  return NextResponse.json({ ok: true, app: claimed.value, account: claimed.value }, { headers: NO_STORE });
}
