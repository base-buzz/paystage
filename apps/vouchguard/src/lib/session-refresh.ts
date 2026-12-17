/**
 * Refresh-and-persist for the VouchGuard session cookie (#1256).
 *
 * The defect this file exists to fix: `getSession()` can refresh a Supabase access token but **cannot write a cookie**
 * from a Server Component. It returned the refreshed session and dropped the rotated `refresh_token`; Supabase rotates
 * refresh tokens, so the second refresh with the old one is refused and the reader answers `null` — a silent sign-out an
 * hour into a week-long cookie.
 *
 * Middleware is the only place in the App Router that both sees the request and can write a response *before* the page
 * renders. So the plan and the writer live here, and `middleware.ts` is a four-line adapter:
 *
 *   1. if the access token is live, do nothing;
 *   2. if it has expired (or is inside the 30 s skew), refresh it;
 *   3. persist **both** the new access token and the rotated refresh token in `vg_session`;
 *   4. rewrite the *request* cookie too, so the render in this same request reads the new session;
 *   5. on a refusal by the auth service, clear the cookie so the next page is an honest signed-out state; on an
 *      unreachable service, leave the cookie alone and try again next request — never drop a token because the network
 *      was down.
 *
 * Kept free of `next/*` imports so `node --test` can drive the exact bytes with a fake GoTrue and a fake clock.
 */

import {
  SESSION_COOKIE,
  clearedSessionCookie,
  refreshSession,
  serializeSessionCookie,
  sessionFromCookieValue,
  type AuthEnv,
} from "./auth.ts";

/** Read one cookie from a raw `Cookie` header. Returns `null`, never an empty string, when it is absent. */
export function readCookieValue(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    return value.length > 0 ? value : null;
  }
  return null;
}

/**
 * Replace (or remove, when `value` is null) one cookie in a `Cookie` header. Middleware hands the rewritten header to
 * `NextResponse.next({ request: { headers } })`, which is how the component tree sees the refreshed session on the same
 * request instead of one page later.
 */
export function withCookieValue(cookieHeader: string | null | undefined, name: string, value: string | null): string {
  const kept: string[] = [];
  for (const part of (cookieHeader ?? "").split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf("=");
    const key = index === -1 ? trimmed : trimmed.slice(0, index).trim();
    if (key === name) continue;
    kept.push(trimmed);
  }
  if (value !== null) kept.push(`${name}=${value}`);
  return kept.join("; ");
}

/**
 * Routes that write `vg_session` themselves. Refreshing before them would append a second `Set-Cookie` for the same
 * name, and which one the browser applies last is not a contract — a wallet verify could be overwritten by a refreshed
 * email session, or a sign-out by a refresh. The middleware leaves these alone and they own the cookie.
 */
const AUTH_WRITE_PREFIXES = ["/api/auth", "/api/siwe"] as const;

export function shouldRefreshSession(pathname: string): boolean {
  return !AUTH_WRITE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export interface SessionRefreshPlan {
  /** True when the browser-visible cookie changes (a rotation or a clear). */
  changed: boolean;
  /** The `vg_session` value the app should see on this request; `null` means "no session". */
  cookieValue: string | null;
  /** The full `Set-Cookie` header to send, or `null` when nothing changed. */
  setCookie: string | null;
  /** What happened, for the tests and for a log line that never contains a token. */
  outcome: "unchanged" | "refreshed" | "cleared" | "deferred";
}

export interface SessionRefreshOptions {
  env?: AuthEnv;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  /** `false` in local development; the deployed Worker is https-only. */
  secure?: boolean;
}

const UNCHANGED: SessionRefreshPlan = { changed: false, cookieValue: null, setCookie: null, outcome: "unchanged" };

function cookieValueOf(setCookie: string): string {
  const match = /^[^=]+=([^;]*)/.exec(setCookie);
  return match?.[1] ?? "";
}

/** The auth service's answer is final: a cleared cookie is the honest state, not a session that fails on every read. */
function isFinalRefusal(reason: string): boolean {
  return reason === "link-rejected" || reason === "not-authorised";
}

export async function planSessionRefresh(
  cookieHeader: string | null | undefined,
  options: SessionRefreshOptions = {},
): Promise<SessionRefreshPlan> {
  const nowMs = options.nowMs ?? Date.now();
  const secure = options.secure ?? process.env.NODE_ENV === "production";
  const raw = readCookieValue(cookieHeader, SESSION_COOKIE);

  // No cookie is not a failure; it is a signed-out visitor.
  if (!raw) return UNCHANGED;

  const session = sessionFromCookieValue(raw, true);
  if (!session) {
    return {
      changed: true,
      cookieValue: null,
      setCookie: clearedSessionCookie(secure),
      outcome: "cleared",
    };
  }

  // A wallet session has no refresh token and no Supabase clock; its lifetime is the cookie's Max-Age. Once that is
  // spent, clear the cookie rather than leave a value that every reader will reject.
  if (session.walletAddress) {
    if (session.expiresAt <= nowMs) {
      return { changed: true, cookieValue: null, setCookie: clearedSessionCookie(secure), outcome: "cleared" };
    }
    return UNCHANGED;
  }

  if (session.expiresAt > nowMs + 30_000) return UNCHANGED;

  if (!session.refreshToken) {
    if (session.expiresAt <= nowMs) {
      return { changed: true, cookieValue: null, setCookie: clearedSessionCookie(secure), outcome: "cleared" };
    }
    return UNCHANGED;
  }

  const refreshed = await refreshSession(session.refreshToken, {
    ...(options.env ? { env: options.env } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    now: new Date(nowMs),
  });

  if (!refreshed.ok) {
    // A refusal means this refresh token is dead; keeping the cookie would fail on every page for a week.
    if (isFinalRefusal(refreshed.reason) || refreshed.status === 400 || refreshed.status === 401 || refreshed.status === 403) {
      return { changed: true, cookieValue: null, setCookie: clearedSessionCookie(secure), outcome: "cleared" };
    }
    // Auth unreachable, not configured, or answered a shape we do not accept: the token may still be good. Keep it.
    return { changed: false, cookieValue: null, setCookie: null, outcome: "deferred" };
  }

  const setCookie = serializeSessionCookie(refreshed.session, secure);
  return {
    changed: true,
    cookieValue: cookieValueOf(setCookie),
    setCookie,
    // The rotated refresh token is in `setCookie` — the whole point of this file.
    outcome: "refreshed",
  };
}
