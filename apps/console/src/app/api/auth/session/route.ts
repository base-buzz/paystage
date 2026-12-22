import { NextResponse } from "next/server";

import { SIWE_SESSION_COOKIE, open } from "@/lib/siwe/session";
import { parseConsoleSession } from "@/lib/oauth-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" } as const;

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    return value.length > 0 ? decodeURIComponent(value) : null;
  }
  return null;
}

/**
 * `GET /api/auth/session` (#1806) — the signed-in probe for every console sign-in method.
 *
 * Reads the same `paystage_siwe_session` cookie as the dashboard gate: a SIWE address or an OAuth
 * user/session record. Returns a fixed shape and never the cookie itself.
 */
export async function GET(request: Request): Promise<Response> {
  const token = readCookie(request, SIWE_SESSION_COOKIE);
  if (!token) return NextResponse.json({ signedIn: false }, { status: 401, headers: NO_STORE });
  try {
    const opened = await open(token);
    const session = opened ? parseConsoleSession(opened.payload) : null;
    if (!session) return NextResponse.json({ signedIn: false }, { status: 401, headers: NO_STORE });
    if (session.kind === "wallet") {
      return NextResponse.json({ signedIn: true, kind: "wallet", address: session.address }, { headers: NO_STORE });
    }
    return NextResponse.json(
      {
        signedIn: true,
        kind: "oauth",
        provider: session.record.provider,
        subject: session.record.subject,
        userId: session.record.userId,
        email: session.record.email,
        displayName: session.record.displayName,
      },
      { headers: NO_STORE },
    );
  } catch {
    return NextResponse.json({ signedIn: false, error: "session_unconfigured" }, { status: 503, headers: NO_STORE });
  }
}
