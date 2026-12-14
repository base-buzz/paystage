import "server-only";

import { NextResponse } from "next/server";

import { sessionFromRequest } from "@/lib/developer-auth";
import { getMembership, type StoreFailure } from "@/lib/developer-store";

export const NO_STORE = { "cache-control": "no-store" } as const;

export function jsonError(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

export function storeErrorResponse(reason: StoreFailure): NextResponse {
  if (reason === "not_configured") return jsonError("not_configured", 503);
  if (reason === "not_found") return jsonError("not_found", 404);
  if (reason === "conflict") return jsonError("conflict", 409);
  return jsonError("store_unavailable", 503);
}

export type MemberAuth = { ok: true; address: string } | { ok: false; response: NextResponse };

/**
 * The one gate for every app route: a live SIWE session **and** a server-side membership row for
 * that address. The cookie alone proves a signature; the row proves membership was stored.
 */
export async function requireMember(request: Request): Promise<MemberAuth> {
  const session = await sessionFromRequest(request);
  if (!session.ok) {
    return {
      ok: false,
      response: jsonError(session.error, session.status),
    };
  }

  const membership = await getMembership(session.address);
  if (!membership.ok) return { ok: false, response: storeErrorResponse(membership.reason) };
  if (!membership.value) return { ok: false, response: jsonError("not_a_member", 403) };

  return { ok: true, address: session.address };
}
