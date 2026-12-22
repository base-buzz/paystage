import { NextResponse } from "next/server";

import { NO_STORE, jsonError, requireAccountAccess, storeErrorResponse } from "@/lib/developer-api";
import { generateAppKey } from "@/lib/developer-program";
import { rotateAccountKey } from "@/lib/developer-store";

/**
 * Rotate the key on one account (#1631).
 *
 *   POST /api/developers/apps/:id/rotate
 *
 * Allowed for the holder presenting the current key as `Authorization: Bearer psk_…`, or for
 * the claimed wallet's live SIWE session. The new key is returned once; the old one stops
 * working immediately because the stored hash is replaced.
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

  const access = await requireAccountAccess(request, id);
  if (!access.ok) return access.response;
  if (access.row.revoked_at) return jsonError("revoked_api_key", 401);

  const key = await generateAppKey();
  const rotated = await rotateAccountKey({
    id,
    keyPrefix: key.prefix,
    keyHash: key.hash,
    rotatedAt: new Date().toISOString(),
  });
  if (!rotated.ok) return storeErrorResponse(rotated.reason);

  return NextResponse.json(
    { ok: true, app: rotated.value, account: rotated.value, key: key.key },
    { status: 200, headers: NO_STORE },
  );
}
