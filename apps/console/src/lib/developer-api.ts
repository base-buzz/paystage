import "server-only";

import { NextResponse } from "next/server";

import { sessionFromRequest } from "@/lib/developer-auth";
import {
  bearerAppKeyFromHeader,
  hashAppKey,
  type DeveloperAccountRow,
} from "@/lib/developer-program";
import {
  getAccountRow,
  getMembership,
  type StoreFailure,
} from "@/lib/developer-store";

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
 * The membership gate for owner-scoped app routes: a live SIWE session **and** a server-side
 * membership row for that address. The cookie alone proves a signature; the row proves
 * membership was stored.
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

export type AccountAccess =
  | { ok: true; via: "key"; keyHash: string; row: DeveloperAccountRow }
  | { ok: true; via: "session"; address: string; row: DeveloperAccountRow };

/**
 * Access to one account by either proof the holder can present:
 *   - the account's own `Authorization: Bearer psk_…` key (works for anonymous keys), or
 *   - a live SIWE session whose address is the account's `owner_address`.
 *
 * Another account's id answers 404 rather than revealing that it exists.
 */
export async function requireAccountAccess(
  request: Request,
  id: string,
): Promise<AccountAccess | { ok: false; response: NextResponse }> {
  const bearer = bearerAppKeyFromHeader(request.headers.get("authorization"));
  if (bearer.state === "malformed") {
    return { ok: false, response: jsonError("invalid_api_key", 401) };
  }

  if (bearer.state === "present") {
    const keyHash = await hashAppKey(bearer.key);
    const found = await getAccountRow(id);
    if (!found.ok) return { ok: false, response: storeErrorResponse(found.reason) };
    if (!found.value || found.value.key_hash !== keyHash) {
      return { ok: false, response: jsonError("not_found", 404) };
    }
    return { ok: true, via: "key", keyHash, row: found.value };
  }

  const session = await sessionFromRequest(request);
  if (!session.ok) return { ok: false, response: jsonError(session.error, session.status) };
  const found = await getAccountRow(id);
  if (!found.ok) return { ok: false, response: storeErrorResponse(found.reason) };
  if (!found.value || found.value.owner_address?.toLowerCase() !== session.address) {
    return { ok: false, response: jsonError("not_found", 404) };
  }
  return { ok: true, via: "session", address: session.address, row: found.value };
}
