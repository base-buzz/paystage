import { NextResponse } from "next/server";

import { NO_STORE, jsonError, requireMember, storeErrorResponse } from "@/lib/developer-api";
import { sessionFromRequest } from "@/lib/developer-auth";
import { SIWE_SESSION_COOKIE } from "@/lib/siwe/session";
import {
  bearerAppKeyFromHeader,
  generateAppId,
  generateAppKey,
  hashAppKey,
  isDeveloperProperty,
  parseKeyCreateInput,
  publicApp,
} from "@/lib/developer-program";
import { createAppRecord, getAccountRowByKeyHash, listApps } from "@/lib/developer-store";

/**
 * The caller's own app/account records (#1171, #1631).
 *
 *   GET  /api/developers/apps[?property=paystage.xyz] — list records claimed by the session
 *        (or the one account presented as `Authorization: Bearer psk_…`)
 *   POST /api/developers/apps                           — create an account and return its key once
 *
 * POST works with **no session**: a key is just a key, so an agent without a wallet can create
 * one. When a live SIWE session is present and a member, the created account is already claimed
 * by that address. The body can never set the owner: `owner_address` comes only from the signed
 * session/claim path.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SESSION_COOKIE_RE = new RegExp(`(?:^|;\\s*)${SIWE_SESSION_COOKIE}=`);

async function readBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false };
  }
  if (text.trim() === "") return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

export async function GET(request: Request) {
  const property = new URL(request.url).searchParams.get("property");
  if (property !== null && !isDeveloperProperty(property)) {
    return jsonError("invalid_property", 400);
  }

  const bearer = bearerAppKeyFromHeader(request.headers.get("authorization"));
  if (bearer.state === "malformed") return jsonError("invalid_api_key", 401);
  if (bearer.state === "present") {
    const hash = await hashAppKey(bearer.key);
    const found = await getAccountRowByKeyHash(hash);
    if (!found.ok) return storeErrorResponse(found.reason);
    if (!found.value) return jsonError("invalid_api_key", 401);
    if (found.value.revoked_at) return jsonError("revoked_api_key", 401);
    const app = publicApp(found.value);
    const apps = property && app.property !== property ? [] : [app];
    return NextResponse.json({ apps }, { headers: NO_STORE });
  }

  const member = await requireMember(request);
  if (!member.ok) return member.response;

  const result = await listApps(member.address);
  if (!result.ok) return storeErrorResponse(result.reason);

  const apps = property ? result.value.filter((app) => app.property === property) : result.value;
  return NextResponse.json({ apps }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  let ownerAddress: string | null = null;
  if (SESSION_COOKIE_RE.test(request.headers.get("cookie") ?? "")) {
    const session = await sessionFromRequest(request);
    if (!session.ok) return jsonError(session.error, session.status);
    const member = await requireMember(request);
    if (!member.ok) return member.response;
    ownerAddress = member.address;
  }

  const body = await readBody(request);
  if (!body.ok) return jsonError("invalid_json", 400);
  const parsed = parseKeyCreateInput(body.value);
  if (!parsed.ok) return jsonError(parsed.error, 400);

  const key = await generateAppKey();
  const createdAt = new Date().toISOString();
  const created = await createAppRecord({
    id: generateAppId(),
    ownerAddress,
    property: parsed.value.property,
    name: parsed.value.name,
    keyPrefix: key.prefix,
    keyHash: key.hash,
    createdAt,
  });
  if (!created.ok) return storeErrorResponse(created.reason);

  // The full key is returned once and never stored in plaintext; only its hash lives in the row.
  return NextResponse.json(
    { ok: true, app: created.value, account: created.value, key: key.key },
    { status: 201, headers: NO_STORE },
  );
}
