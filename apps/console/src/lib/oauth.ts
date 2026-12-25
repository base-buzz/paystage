/**
 * Console OAuth route handlers (#1806): siwg / siwapple / siwgh over Supabase Auth.
 *
 * The provider exchange lives in `@paystage/siwe/oauth`; this file only supplies the console's
 * Supabase config, seals the mapped user record into the existing `paystage_siwe_session` cookie
 * (the same cookie and options SIWE uses), and redirects to the same dashboard.
 *
 * With no Supabase auth config, or a provider not enabled on the project, the callback answers a
 * named signed-off JSON/redirect error (`oauth-not-configured` / `provider-not-configured`) and sets
 * no session cookie.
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
import { SIWE_SESSION_COOKIE, SESSION_TTL, cookieOptions, seal } from "@/lib/siwe/session";
import { oauthSessionPayload } from "@/lib/oauth-session";
import { messageForConsoleOauthError } from "@/lib/signin-messages";

export const CONSOLE_OAUTH_STATE_COOKIE = oauthStateCookieName("paystage");
export { CONSOLE_OAUTH_ERRORS, messageForConsoleOauthError } from "@/lib/signin-messages";

function isServiceRoleKey(key: string): boolean {
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const normalized = parts[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { role?: unknown };
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

/** The console's public Supabase project and anon/publishable key; never the service-role key. */
export function consoleOAuthConfig(env: Record<string, string | undefined> = process.env): SupabaseOAuthConfig | null {
  const url = (env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = (
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    env.SUPABASE_ANON_KEY ??
    ""
  ).trim();
  if (!url || !key || isServiceRoleKey(key)) return null;
  return { url, key };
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

function cookieHeader(name: string, value: string, maxAge: number, host: string | null): string {
  const options = cookieOptions({ maxAge, host });
  const attributes = [`${name}=${encodeURIComponent(value)}`, "Path=/", `Max-Age=${maxAge}`, "HttpOnly", `SameSite=Lax`];
  if (options.secure) attributes.push("Secure");
  if (options.domain) attributes.push(`Domain=${options.domain}`);
  return attributes.join("; ");
}

function clearedCookieHeader(name: string, host: string | null): string {
  const options = cookieOptions({ maxAge: 0, host });
  const attributes = [`${name}=`, "Path=/", "Max-Age=0", "HttpOnly", "SameSite=Lax"];
  if (options.secure) attributes.push("Secure");
  if (options.domain) attributes.push(`Domain=${options.domain}`);
  return attributes.join("; ");
}

function wantsJson(request: Request): boolean {
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("application/json");
}

function statusFor(reason: OAuthFailureReason): number {
  if (reason === "oauth-not-configured" || reason === "provider-not-configured" || reason === "auth-unreachable") return 503;
  if (reason === "oauth-exchange-failed" || reason === "oauth-identity-missing") return 502;
  if (reason === "invalid-provider") return 400;
  if (reason === "oauth-denied") return 403;
  return 401;
}

function errorResponse(request: Request, provider: string, reason: OAuthFailureReason, host: string | null): Response {
  const message = messageForConsoleOauthError(reason);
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
      "Set-Cookie": clearedCookieHeader(CONSOLE_OAUTH_STATE_COOKIE, host),
    },
  });
}

export interface ConsoleOAuthOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: Date;
}

/** `GET /api/auth/oauth/[provider]` — redirect to the provider with a sealed PKCE state cookie. */
export async function handleConsoleOAuthStart(
  providerInput: unknown,
  request: Request,
  options: ConsoleOAuthOptions = {},
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ ok: false, error: "method-not-allowed", message: "Use GET." }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET", "Cache-Control": "no-store" },
    });
  }
  const env = options.env ?? process.env;
  const host = new URL(request.url).host;
  const provider = typeof providerInput === "string" ? providerInput : "";
  if (!isOAuthProvider(provider)) return errorResponse(request, provider, "invalid-provider", host);

  const started = await beginOAuth({
    provider,
    config: consoleOAuthConfig(env),
    requestUrl: request.url,
    callbackPath: `/api/auth/oauth/${provider}/callback`,
    successPath: "/sift/prospects",
    next: new URL(request.url).searchParams.get("next") ?? undefined,
    options: { env, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}), ...(options.now ? { now: options.now } : {}) },
  });
  if (!started.ok) return errorResponse(request, provider, started.reason, host);

  const response = new Response(null, {
    status: 303,
    headers: {
      Location: started.redirectUrl,
      "Cache-Control": "no-store",
      "Set-Cookie": cookieHeader(CONSOLE_OAUTH_STATE_COOKIE, started.stateCookie, OAUTH_STATE_TTL_SECONDS, host),
    },
  });
  return response;
}

/** `GET|POST /api/auth/oauth/[provider]/callback` — exchange the code, map identity, seal the SIWE session cookie. */
export async function handleConsoleOAuthCallback(
  providerInput: unknown,
  request: Request,
  options: ConsoleOAuthOptions = {},
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "method-not-allowed", message: "Use GET or POST." }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET, POST", "Cache-Control": "no-store" },
    });
  }
  const env = options.env ?? process.env;
  const host = new URL(request.url).host;
  const provider = typeof providerInput === "string" ? providerInput : "";
  if (!isOAuthProvider(provider)) return errorResponse(request, provider, "invalid-provider", host);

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
      // A malformed callback body is handled by the missing-code/state branch below.
    }
  }

  const completed = await completeOAuth({
    provider,
    config: consoleOAuthConfig(env),
    code,
    state,
    stateCookie: readCookie(request, CONSOLE_OAUTH_STATE_COOKIE),
    providerError,
    options: { env, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}), ...(options.now ? { now: options.now } : {}) },
  });
  if (!completed.ok) return errorResponse(request, provider, completed.reason, host);

  let token: string;
  try {
    token = await seal(oauthSessionPayload(completed.identity, options.now?.getTime() ?? Date.now()), SESSION_TTL);
  } catch {
    return errorResponse(request, provider, "oauth-not-configured", host);
  }

  const target = new URL(completed.next || "/sift/prospects", new URL(request.url).origin);
  const headers = new Headers({ Location: target.toString(), "Cache-Control": "no-store" });
  headers.append("Set-Cookie", clearedCookieHeader(CONSOLE_OAUTH_STATE_COOKIE, host));
  headers.append("Set-Cookie", cookieHeader(SIWE_SESSION_COOKIE, token, SESSION_TTL, host));
  return new Response(null, { status: 303, headers });
}
