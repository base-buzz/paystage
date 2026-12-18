import { NextResponse } from "next/server";

import { NO_STORE, jsonError, requireMember, storeErrorResponse } from "@/lib/developer-api";
import {
  generateAppId,
  generateAppKey,
  isDeveloperProperty,
  parseAppInput,
} from "@/lib/developer-program";
import { createAppRecord, listApps } from "@/lib/developer-store";

/**
 * The caller's own app records (#1171).
 *
 *   GET  /api/developers/apps[?property=paystage.xyz] — list apps owned by the session address
 *   POST /api/developers/apps                           — create one per property; returns the key once
 *
 * Both require a live SIWE session and a server-side membership row. An app record is always
 * scoped to exactly one property and always owned by the address in the cookie — never a body field.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const member = await requireMember(request);
  if (!member.ok) return member.response;

  const property = new URL(request.url).searchParams.get("property");
  if (property !== null && !isDeveloperProperty(property)) {
    return jsonError("invalid_property", 400);
  }

  const result = await listApps(member.address);
  if (!result.ok) return storeErrorResponse(result.reason);

  const apps = property ? result.value.filter((app) => app.property === property) : result.value;
  return NextResponse.json({ apps }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const member = await requireMember(request);
  if (!member.ok) return member.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid_json", 400);
  }

  const parsed = parseAppInput(body);
  if (!parsed.ok) return jsonError(parsed.error, 400);

  const key = await generateAppKey();
  const created = await createAppRecord({
    id: generateAppId(),
    address: member.address,
    property: parsed.value.property,
    name: parsed.value.name,
    keyPrefix: key.prefix,
    keyHash: key.hash,
    createdAt: new Date().toISOString(),
  });
  if (!created.ok) return storeErrorResponse(created.reason);

  // The full key is returned once and never stored in plaintext; only its hash lives in the row.
  return NextResponse.json({ ok: true, app: created.value, key: key.key }, { status: 201, headers: NO_STORE });
}
