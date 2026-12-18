import { NextResponse } from "next/server";

import { sessionFromRequest } from "@/lib/developer-auth";
import { NO_STORE, jsonError, storeErrorResponse } from "@/lib/developer-api";
import { getMembership, joinMembership } from "@/lib/developer-store";

/**
 * Developer program membership (#1171).
 *
 *   GET  /api/developers/membership  — is the signed-in wallet a member?
 *   POST /api/developers/membership  — join: store the session's address server-side.
 *
 * The address comes only from the sealed SIWE session cookie. POST takes no body: there is no form
 * to fill and no field a client could use to claim another wallet.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await sessionFromRequest(request);
  if (!session.ok) {
    if (session.error === "session_unconfigured") return jsonError("session_unconfigured", 503);
    // No session is simply not a member; this is not an error the join page should render.
    return NextResponse.json({ member: false, address: null }, { headers: NO_STORE });
  }

  const membership = await getMembership(session.address);
  if (!membership.ok) return storeErrorResponse(membership.reason);
  if (!membership.value) {
    return NextResponse.json({ member: false, address: session.address }, { headers: NO_STORE });
  }

  return NextResponse.json(
    { member: true, address: membership.value.address, created_at: membership.value.created_at },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const session = await sessionFromRequest(request);
  if (!session.ok) return jsonError(session.error, session.status);

  const joined = await joinMembership(session.address);
  if (!joined.ok) return storeErrorResponse(joined.reason);

  return NextResponse.json({ ok: true, member: joined.value }, { headers: NO_STORE });
}
