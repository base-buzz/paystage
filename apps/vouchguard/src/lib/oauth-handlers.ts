/**
 * VouchGuard's social sign-in (#1806): siwg / siwapple / siwgh beside the email link and SIWE.
 *
 * Supabase Auth already owns VouchGuard's `auth.users` records and magic links. Its OAuth flow (PKCE)
 * creates/maps the same user record, and the token response is shaped exactly like the magic-link
 * response, so this handler mints the SAME `vg_session` cookie with `serializeSessionCookie` — no
 * second session format and no second user table. A provider with no credentials on the Supabase
 * project answers `provider-not-configured` from the signed-off start/callback, setting no cookie.
 */
import {
  OAUTH_STATE_TTL_SECONDS,
  beginOAuth,
  completeOAuth,
  isOAuthProvider,
  oauthStateCookieName,
  type OAuthFailureReason,
  type SupabaseOAuthConfig,
} from "@paystage/siwe/oauth";

import {
  readAuthConfig,
  readEmailSalt,
  serializeSessionCookie,
  sessionFromPayload,
  type AuthEnv,
  type Session,
} from "./auth.ts";
import { messageForSignInReason } from "./auth-handlers.ts";
import { runtimeEnv } from "./runtime-env.ts";

export const VOUCHGUARD_OAUTH_STATE_COOKIE = oauthStateCookieName("vg");

export interface VouchguardOAuthOptions {
  env?: AuthEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
  secure?: boolean;
}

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

function cookieHeader(name: string, value: string, maxAge: number, secure: boolean): string {
  const attributes = [`${name}=${encodeURIComponent(value)}`, "Path=/", `Max-Age=${maxAge}`, "HttpOnly", "SameSite=Lax"];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

function clearedCookieHeader(name: string, secure: boolean): string {
  const attributes = [`${name}=`, "Path=/", "Max-Age=0", "HttpOnly", "SameSite=Lax"];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

function wantsJson(request: Request): boolean {
  return (request.headers.get("accept") ?? "").includes("application/json");
}

function statusFor(reason: OAuthFailureReason): number {
  if (reason === "oauth-not-configured" || reason === "provider-not-configured" || reason === "auth-unreachable") return 503;
  if (reason === "oauth-exchange-failed" || reason === "oauth-identity-missing") return 502;
  if (reason === "invalid-provider") return 400;
  if (reason === "oauth-denied") return 403;
  return 401;
}

function errorResponse(request: Request, provider: string, reason: OAuthFailureReason, secure: boolean): Response {
  const message = messageForSignInReason(reason);
  if (wantsJson(request)) {
    return new Response(JSON.stringify({ ok: false, error: reason, provider, message }), {
      status: statusFor(reason),
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const target = new URL("/signin", new URL(request.url).origin);
  target.searchParams.set("error", reason);
  if (isOAuthProvider(provider)) target.searchParams.set("provider", provider);
  return new Response(null, {
    status: 303,
    headers: {
      Location: target.toString(),
      "Cache-Control": "no-store",
      "Set-Cookie": clearedCookieHeader(VOUCHGUARD_OAUTH_STATE_COOKIE, secure),
    },
  });
}

function configFor(env: AuthEnv): SupabaseOAuthConfig | null {
  const config = readAuthConfig(env);
  return config ? { url: config.url, key: config.key } : null;
}

/** `GET /api/auth/oauth/<provider>` — begin Supabase Auth's PKCE redirect. */
export async function handleOAuthStart(
  providerInput: unknown,
  request: Request,
  options: VouchguardOAuthOptions = {},
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ ok: false, error: "method-not-allowed", message: "Use GET." }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET", "Cache-Control": "no-store" },
    });
  }
  const secure = options.secure ?? process.env.NODE_ENV === "production";
  const env = options.env ?? (await runtimeEnv());
  const provider = typeof providerInput === "string" ? providerInput : "";
  if (!isOAuthProvider(provider)) return errorResponse(request, provider, "invalid-provider", secure);

  const started = await beginOAuth({
    provider,
    config: configFor(env),
    requestUrl: request.url,
    callbackPath: `/api/auth/oauth/${provider}/callback`,
    successPath: "/dashboard",
    next: new URL(request.url).searchParams.get("next") ?? undefined,
    options: { env, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}), ...(options.now ? { now: options.now } : {}) },
  });
  if (!started.ok) return errorResponse(request, provider, started.reason, secure);

  return new Response(null, {
    status: 303,
    headers: {
      Location: started.redirectUrl,
      "Cache-Control": "no-store",
      "Set-Cookie": cookieHeader(VOUCHGUARD_OAUTH_STATE_COOKIE, started.stateCookie, OAUTH_STATE_TTL_SECONDS, secure),
    },
  });
}

/** `GET|POST /api/auth/oauth/<provider>/callback` — exchange, map to the Supabase user, write `vg_session`. */
export async function handleOAuthCallback(
  providerInput: unknown,
  request: Request,
  options: VouchguardOAuthOptions = {},
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "method-not-allowed", message: "Use GET or POST." }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET, POST", "Cache-Control": "no-store" },
    });
  }
  const secure = options.secure ?? process.env.NODE_ENV === "production";
  const env = options.env ?? (await runtimeEnv());
  const provider = typeof providerInput === "string" ? providerInput : "";
  if (!isOAuthProvider(provider)) return errorResponse(request, provider, "invalid-provider", secure);

  const url = new URL(request.url);
  let code = url.searchParams.get("code");
  let state = url.searchParams.get("state");
  let providerError = url.searchParams.get("error");
  if (request.method === "POST") {
    const contentType = request.headers.get("content-type") ?? "";
    try {
      const body = contentType.includes("application/json")
        ? ((await request.json()) as Record<string, unknown>)
        : (Object.fromEntries(new URLSearchParams(await request.text())) as Record<string, string>);
      if (typeof body.code === "string") code = body.code;
      if (typeof body.state === "string") state = body.state;
      if (typeof body.error === "string") providerError = body.error;
    } catch {
      // Missing code/state is handled by the named failure below.
    }
  }

  const completed = await completeOAuth({
    provider,
    config: configFor(env),
    code,
    state,
    stateCookie: readCookie(request, VOUCHGUARD_OAUTH_STATE_COOKIE),
    providerError,
    options: { env, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}), ...(options.now ? { now: options.now } : {}) },
  });
  if (!completed.ok) return errorResponse(request, provider, completed.reason, secure);

  const salt = readEmailSalt(env);
  const now = options.now ?? new Date();
  const session: Session | null = await sessionFromPayload(
    {
      access_token: completed.session.accessToken,
      refresh_token: completed.session.refreshToken,
      expires_in: completed.session.expiresIn,
      user: completed.session.user,
    },
    salt,
  );
  if (!session) return errorResponse(request, provider, "oauth-identity-missing", secure);
  // The mapped OAuth user record is the Supabase auth user; the session cookie stays the one vg_session format.
  session.expiresAt = now.getTime() + completed.session.expiresIn * 1000;

  const target = new URL(completed.next || "/dashboard", new URL(request.url).origin);
  target.searchParams.set("welcome", "1");
  const headers = new Headers({ Location: target.toString(), "Cache-Control": "no-store" });
  headers.append("Set-Cookie", clearedCookieHeader(VOUCHGUARD_OAUTH_STATE_COOKIE, secure));
  headers.append("Set-Cookie", serializeSessionCookie(session, secure));
  return new Response(null, { status: 303, headers });
}
