import { NextResponse } from "next/server";

import { NO_STORE, jsonError, requireAccountAccess, storeErrorResponse } from "@/lib/developer-api";
import { revokeAccountById } from "@/lib/developer-store";

/**
 * Revoke one account (#1631). The holder can revoke with its own Bearer key (so an anonymous
 * key is revocable too); a claimed account can also be revoked from the owner's SIWE session.
 * Another account's id answers 404 rather than revealing that the record exists.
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

  const revoked = await revokeAccountById({ id, revokedAt: new Date().toISOString() });
  if (!revoked.ok) return storeErrorResponse(revoked.reason);

  return NextResponse.json({ ok: true, app: revoked.value, account: revoked.value }, { headers: NO_STORE });
}
