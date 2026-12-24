/**
 * The auth routes' contract, kept out of `route.ts` so it can be tested without Next (#607).
 *
 * `POST /api/auth/magic-link`, `GET /api/auth/callback` and `POST /api/auth/from-fragment` are thin adapters over this
 * file, the same shape as
 * `lib/ask-server.ts`. Responses are plain Web `Response`s, so `node --test` exercises the exact bytes a browser gets:
 * the generic sentence, the redirect target and the `Set-Cookie` attributes.
 *
 * Disclosures are named, never narrative: a failure the user sees always says *why* ("that link has expired", "too many
 * requests") and never repeats the address or the token that caused it.
 */

import {
  clearedSessionCookie,
  normaliseEmail,
  requestMagicLink,
  serializeSessionCookie,
  sessionFromAccessToken,
  verifyMagicLink,
  verifyMagicLinkHash,
  type AuthEnv,
  type AuthFailure,
  type Session,
} from "./auth.ts";
import { runtimeEnv } from "./runtime-env.ts";

/** The fixed sentence every accepted request gets. Same words whether or not an account existed. */
export const MAGIC_LINK_SENT =
  "If that address can receive mail, a sign-in link is on its way. Check the inbox and the spam folder; the link is good for one use.";

/** What each failure code means to the person reading it. No address, no token, no stack. */
export const SIGN_IN_ERRORS: Record<string, string> = {
  "invalid-email": "That does not look like an email address. Nothing was sent.",
  "auth-not-configured": "Sign-in is not configured on this deployment. Nothing was sent.",
  "auth-unreachable": "The sign-in service could not be reached. Nothing was sent — try again shortly.",
  "rate-limited": "Too many sign-in requests from this network. Wait a minute and try again.",
  "invalid-token": "That link is not valid. Request a new one.",
  "link-rejected": "That link has already been used or has expired. Request a new one.",
  "missing-token": "That link carried no sign-in token. Request a new one.",
  "missing-email": "That link did not carry an address and this browser did not request it. Request a new one.",
  "invalid-session": "The sign-in service answered without a session. Nothing was signed in.",
  "not-authorised": "The sign-in service refused that link. Request a new one.",
  "sign-in-required": "Sign in to issue a pass.",
  "invalid-provider": "That sign-in provider is not supported. Choose Google, Apple or GitHub.",
  "oauth-not-configured":
    "Social sign-in is not configured on this deployment yet (Supabase Auth is missing, or SIWE_SESSION_SECRET is unset). The email link and wallet sign-in still work.",
  "provider-not-configured":
    "That provider has no credentials on this deployment yet. Use another sign-in method for now.",
  "oauth-denied": "The provider did not approve the sign-in. Nothing was signed in.",
  "oauth-state-invalid": "That sign-in request expired or did not start here. Start again.",
  "oauth-code-missing": "The provider returned without a sign-in code. Start again.",
  "oauth-exchange-failed": "The sign-in service refused that code. Start again.",
  "oauth-identity-missing": "The provider answered without an identity record. Nothing was signed in.",
};

export function messageForSignInReason(reason: string): string {
  return SIGN_IN_ERRORS[reason] ?? `Sign-in failed (${reason}). Nothing was changed.`;
}

export interface HandlerOptions {
  env?: AuthEnv;
  fetchImpl?: typeof fetch;
  /** Overridden by tests; the callback defaults to this origin's own /api/auth/callback. */
  redirectTo?: string;
  now?: Date;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

/** A redirect whose `Set-Cookie` is set by us — `Response.redirect` headers are immutable in some runtimes. */
function redirectWithCookie(location: string, cookie?: string): Response {
  const headers: Record<string, string> = { Location: location, "Cache-Control": "no-store" };
  const response = new Response(null, { status: 303, headers });
  if (cookie) response.headers.append("Set-Cookie", cookie);
  return response;
}

function absolute(request: Request, path: string): string {
  return new URL(path, new URL(request.url).origin).toString();
}

/**
 * `POST /api/auth/magic-link`
 *
 * Accepts `{ "email": "..." }`. Rejects a body that is not JSON, an address that cannot exist, and an upstream failure —
 * each by name. The success response contains no address, so a caller cannot use it to confirm one.
 */
export async function handleMagicLinkRequest(request: Request, options: HandlerOptions = {}): Promise<Response> {
  if (request.method !== "POST") {
    return json(405, { ok: false, error: "method-not-allowed", message: "Use POST." }, { Allow: "POST" });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, {
      ok: false,
      error: "invalid-json",
      message: "Send a JSON body with an email address.",
    });
  }
  const email = normaliseEmail((body as { email?: unknown } | null)?.email);
  if (!email) {
    return json(400, { ok: false, error: "invalid-email", message: messageForSignInReason("invalid-email") });
  }
  const redirectTo = options.redirectTo ?? absolute(request, "/api/auth/callback");
  const env = options.env ?? (await runtimeEnv());
  const result = await requestMagicLink(email, { ...options, env, redirectTo });
  if (!result.ok) {
    const failure = result as AuthFailure;
    return json(
      failure.status === 429 ? 429 : failure.reason === "auth-not-configured" ? 503 : 502,
      { ok: false, error: failure.reason, message: messageForSignInReason(failure.reason) },
    );
  }
  return json(200, { ok: true, message: MAGIC_LINK_SENT });
}

/**
 * `GET /api/auth/callback?token_hash=…&type=…`
 *
 * Exchanges the link's token for a session and sets the httpOnly cookie. A bad, reused or missing token redirects to
 * `/signin?error=<code>` with no cookie at all — the page names the reason.
 *
 * `token_hash` is the path Supabase documents for server-side auth, and it is the one this app asks for. `token` + `email`
 * is also accepted for a project whose template still uses the OTP token; `code` (the PKCE flow) is not, because it needs
 * a verifier this app does not yet store, and pretending to support it would fail after the link was clicked.
 */
export async function handleAuthCallback(request: Request, options: HandlerOptions = {}): Promise<Response> {
  if (request.method !== "GET") {
    return json(405, { ok: false, error: "method-not-allowed", message: "Use GET." }, { Allow: "GET" });
  }
  const url = new URL(request.url);
  // Supabase appends this when the link itself was refused (expired, already used).
  if (url.searchParams.get("error") || url.searchParams.get("error_description")) {
    return redirectWithCookie(absolute(request, `/signin?error=${encodeURIComponent("link-rejected")}`));
  }
  const tokenHash = url.searchParams.get("token_hash");
  const token = url.searchParams.get("token");
  const email = url.searchParams.get("email");
  const type = url.searchParams.get("type") ?? undefined;

  const env = options.env ?? (await runtimeEnv());
  const callOptions = { ...options, env };
  let exchange: { ok: true; session: Session } | AuthFailure;
  if (tokenHash) {
    exchange = await verifyMagicLinkHash(tokenHash, { ...callOptions, type });
  } else if (token) {
    if (!email) {
      return redirectWithCookie(absolute(request, `/signin?error=${encodeURIComponent("missing-email")}`));
    }
    exchange = await verifyMagicLink(email, token, callOptions);
  } else {
    return redirectWithCookie(absolute(request, `/signin?error=${encodeURIComponent("missing-token")}`));
  }

  if (!exchange.ok) {
    const reason = encodeURIComponent(exchange.reason);
    return redirectWithCookie(absolute(request, `/signin?error=${reason}`));
  }
  return redirectWithCookie(
    absolute(request, "/dashboard?welcome=1"),
    serializeSessionCookie(exchange.session, process.env.NODE_ENV === "production"),
  );
}

/**
 * `POST /api/auth/from-fragment`
 *
 * The additive half of sign-in. Supabase's default mailer returns the session in the link's URL **fragment**, which the
 * server never receives; the browser reads it once and posts it here. The endpoint proves the access token with
 * `GET /auth/v1/user` and only a 200 that names a uid sets the httpOnly cookie the `token_hash` callback also sets.
 *
 * Any other answer is a 401 with a fixed reason. The request body carries a token, so this function never logs its body,
 * its headers, or the upstream response; the response body carries no token and no address.
 */
export async function handleAuthFromFragment(request: Request, options: HandlerOptions = {}): Promise<Response> {
  if (request.method !== "POST") {
    return json(405, { ok: false, error: "method-not-allowed", message: "Use POST." }, { Allow: "POST" });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { ok: false, error: "invalid-json", message: "Send a JSON body with an access token." });
  }
  const payload = (body ?? {}) as { access_token?: unknown; refresh_token?: unknown };
  const env = options.env ?? (await runtimeEnv());
  const exchange = await sessionFromAccessToken(payload.access_token, payload.refresh_token, { ...options, env });
  if (!exchange.ok) {
    // Only a token Supabase accepted can become a session; every refusal is one status so a caller cannot probe shapes.
    const failure = exchange as AuthFailure;
    return json(
      401,
      { ok: false, error: failure.reason, message: messageForSignInReason(failure.reason) },
      { "Cache-Control": "no-store" },
    );
  }
  return json(
    200,
    { ok: true, message: "Signed in." },
    {
      "Set-Cookie": serializeSessionCookie(exchange.session, process.env.NODE_ENV === "production"),
      "Cache-Control": "no-store",
    },
  );
}

/** `POST /api/auth/sign-out` — clears the cookie and returns to the dashboard. */export function handleSignOut(request: Request): Response {
  if (request.method !== "POST") {
    return json(405, { ok: false, error: "method-not-allowed", message: "Use POST." }, { Allow: "POST" });
  }
  return redirectWithCookie(
    absolute(request, "/dashboard"),
    clearedSessionCookie(process.env.NODE_ENV === "production"),
  );
}
