import { SIWE_SESSION_COOKIE, open } from "@/lib/siwe/session";

/**
 * Read the developer's address from the existing sealed SIWE session cookie.
 *
 * The address comes **only** from the cookie — never from a query string, JSON body or header. A
 * missing or invalid session is a 401; a deployment that forgot `SIWE_SESSION_SECRET` is a 503 and
 * fails closed rather than admitting anyone.
 */

export type SessionAuth =
  | { ok: true; address: string }
  | { ok: false; status: 401 | 503; error: "unauthorized" | "session_unconfigured" };

function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}

export async function sessionFromRequest(request: Request): Promise<SessionAuth> {
  const token = readCookie(request.headers.get("cookie"), SIWE_SESSION_COOKIE);
  if (!token) return { ok: false, status: 401, error: "unauthorized" };

  let payload: string;
  try {
    const opened = await open(token);
    if (!opened) return { ok: false, status: 401, error: "unauthorized" };
    payload = opened.payload;
  } catch {
    return { ok: false, status: 503, error: "session_unconfigured" };
  }

  const address = payload.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address)) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  return { ok: true, address };
}
