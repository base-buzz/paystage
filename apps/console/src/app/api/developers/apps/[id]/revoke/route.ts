import { NextResponse } from "next/server";

import { NO_STORE, jsonError, requireMember, storeErrorResponse } from "@/lib/developer-api";
import { revokeAppRecord } from "@/lib/developer-store";

/**
 * Revoke one of the caller's app records. Only the owner (from the SIWE session cookie) can revoke;
 * another owner's id answers 404 rather than revealing that the record exists.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_RE = /^[0-9a-f]{24}$/;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const member = await requireMember(request);
  if (!member.ok) return member.response;

  const { id } = await context.params;
  if (!ID_RE.test(id)) return jsonError("invalid_id", 400);

  const revoked = await revokeAppRecord({
    address: member.address,
    id,
    revokedAt: new Date().toISOString(),
  });
  if (!revoked.ok) return storeErrorResponse(revoked.reason);

  return NextResponse.json({ ok: true, app: revoked.value }, { headers: NO_STORE });
}
