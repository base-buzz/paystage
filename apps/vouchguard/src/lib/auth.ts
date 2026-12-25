/**
 * Supabase Auth magic links, over REST (#607).
 *
 * Why magic link and not GitHub OAuth, and why REST and not `@supabase/supabase-js`: the decision and the reversal cost
 * are written down in `docs/plan/vouchguard-auth.md`. The short version is that Supabase is already the database, it
 * sends the mail on its own SMTP, and the Worker already holds an anon key — so sign-in costs no new dependency, no new
 * provider and no new credential.
 *
 * Three rules this file exists to keep:
 *   1. **an address is never stored or returned in the clear.** It is lower-cased, validated, sent to Supabase, and the
 *      only thing kept is a salted SHA-256 (`hashEmail`). The sign-in response says the same sentence for every address.
 *   2. **a token is never logged and never echoed.** No `console.*` call in this file touches an email, a token or a
 *      cookie value; failures are codes, not payloads.
 *   3. **a session is a server-held fact.** It lives in an httpOnly, `sameSite=lax` cookie; the browser cannot read it,
 *      and `getSession()` is the only reader.
 */

export const SESSION_COOKIE = "vg_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
/** Supabase access tokens are short-lived; a refreshed session is kept for the same week as the cookie. */

export type AuthEnv = Record<string, string | undefined>;

export interface AuthConfig {
  url: string;
  /** Always the anon/publishable key. A service-role key on a public path is refused below. */
  key: string;
}

/**
 * Prefer VouchGuard's own names, then the repo-wide ones, then the brand site's `SURVEY_*` secrets that this Worker is
 * already deployed with. That fallback is deliberate: #607 could then ship without the operator creating a credential.
 */
export function readAuthConfig(env: AuthEnv): AuthConfig | null {
  const url = (
    env.VOUCHGUARD_SUPABASE_URL ??
    env.SUPABASE_URL ??
    env.NEXT_PUBLIC_SUPABASE_URL ??
    env.SURVEY_SUPABASE_URL ??
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const key =
    env.VOUCHGUARD_SUPABASE_ANON_KEY ??
    env.SUPABASE_ANON_KEY ??
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    env.SURVEY_SUPABASE_ANON_KEY ??
    "";
  if (!url || !key) return null;
  // A public route must never be able to carry a service key, whatever the environment says.
  if (isServiceRoleKey(key)) return null;
  return { url, key };
}

/** The salt an email hash is peppered with. Falls back to the site's existing IP salt, so no new secret is required. */
export function readEmailSalt(env: AuthEnv): string | null {
  const salt = (env.VOUCHGUARD_EMAIL_SALT ?? env.SURVEY_IP_SALT ?? "").trim();
  return salt.length > 0 ? salt : null;
}

/** Read the JWT's role without verifying it — enough to refuse a service-role key by name. */
export function isServiceRoleKey(key: string): boolean {
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { role?: unknown };
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

/**
 * Lower-case, trim, and accept only something that can be an address. `null` means "the caller must be told, by name,
 * that nothing was sent" — never "assume it was fine".
 */
export function normaliseEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  // Control characters and whitespace never belong in an address; a newline is also how a header gets injected.
  if (/[\s\u0000-\u001f\u007f]/.test(email)) return null;
  if ((email.match(/@/g) ?? []).length !== 1) return null;
  const [local, domain] = email.split("@");
  if (!local || !domain) return null;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return null;
  if (!domain.includes(".")) return null;
  // Every domain label starts and ends alphanumeric; a trailing dot or an empty label is not a host.
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain)) return null;
  return email;
}

/** Salted SHA-256 over `salt:address`. The address itself never leaves this function. */
export async function hashEmail(email: string, salt: string): Promise<string> {
  if (!email) throw new Error("hashEmail: an address is required");
  if (!salt) throw new Error("hashEmail: a salt is required");
  const bytes = new TextEncoder().encode(`${salt}:${email.trim().toLowerCase()}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface Session {
  userId: string;
  accessToken: string;
  refreshToken: string | null;
  /** Epoch milliseconds, from Supabase's `expires_in`. */
  expiresAt: number;
  /** Salted hash only — never the address. `null` when no salt is configured or the session is a wallet one. */
  emailHash: string | null;
  /**
   * Present only for a wallet (SIWE) session (#1256): the lower-cased address that signed. A wallet session has no
   * Supabase access token — its subject is the address, and `lib/passes.ts` reads that holder's rows through a
   * narrowly-scoped RPC rather than with a user JWT.
   */
  walletAddress?: string | null;
}

interface GoTrueSessionPayload {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  user?: { id?: unknown; email?: unknown } | null;
}

export async function sessionFromPayload(payload: unknown, salt: string | null): Promise<Session | null> {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as GoTrueSessionPayload;
  if (typeof body.access_token !== "string" || body.access_token.length === 0) return null;
  const userId = body.user?.id;
  if (typeof userId !== "string" || userId.length === 0) return null;
  const expiresIn = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3600;
  const email = typeof body.user?.email === "string" ? body.user!.email : null;
  const emailHash = email && salt ? await hashEmail(email, salt) : null;
  return {
    userId,
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
    expiresAt: Date.now() + expiresIn * 1000,
    emailHash,
  };
}

/* ------------------------------------------------------------------ cookie value ---------------------------------- */

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value: string): string | null {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/** The cookie carries the session, base64url-encoded so no quote or separator can break the header. */
export function serializeSessionCookie(session: Session, secure = process.env.NODE_ENV === "production"): string {
  const value = base64UrlEncode(
    JSON.stringify({
      v: 1,
      userId: session.userId,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      expiresAt: session.expiresAt,
      emailHash: session.emailHash,
      ...(session.walletAddress ? { walletAddress: session.walletAddress } : {}),
    }),
  );
  const attributes = [
    `${SESSION_COOKIE}=${value}`,
    "Path=/",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

export function clearedSessionCookie(secure = process.env.NODE_ENV === "production"): string {
  const attributes = [`${SESSION_COOKIE}=`, "Path=/", "Max-Age=0", "HttpOnly", "SameSite=Lax"];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

/**
 * Parse a cookie value without trusting it. Every field is checked; a malformed or expired cookie is `null`, never a
 * half-session. There is no signature to verify because the token inside is validated by Supabase on first use.
 */
export function sessionFromCookieValue(value: string | undefined | null, allowExpired = false): Session | null {
  if (!value) return null;
  const decoded = base64UrlDecode(value);
  if (!decoded) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const body = parsed as Record<string, unknown>;
  if (body.v !== 1) return null;
  if (typeof body.userId !== "string" || body.userId.length === 0) return null;
  if (typeof body.accessToken !== "string") return null;
  const walletAddress =
    typeof body.walletAddress === "string" && /^0x[0-9a-f]{40}$/.test(body.walletAddress)
      ? body.walletAddress
      : null;
  // A wallet session has no Supabase token; every other session must carry one.
  if (!walletAddress && body.accessToken.length === 0) return null;
  if (typeof body.expiresAt !== "number" || !Number.isFinite(body.expiresAt)) return null;
  if (!allowExpired && (body.expiresAt as number) <= Date.now()) return null;
  return {
    userId: body.userId,
    accessToken: body.accessToken,
    refreshToken: typeof body.refreshToken === "string" ? body.refreshToken : null,
    expiresAt: body.expiresAt,
    emailHash: typeof body.emailHash === "string" ? body.emailHash : null,
    ...(walletAddress ? { walletAddress } : {}),
  };
}

/* ------------------------------------------------------------------ upstream calls ------------------------------- */

export type AuthFailure = { ok: false; reason: string; status?: number };
export type AuthSuccess = { ok: true };

function failure(reason: string, status?: number): AuthFailure {
  return status === undefined ? { ok: false, reason } : { ok: false, reason, status };
}

function reasonForStatus(status: number): string {
  if (status === 429) return "rate-limited";
  if (status === 400 || status === 422) return "link-rejected";
  if (status === 401 || status === 403) return "not-authorised";
  return `auth-service-${status}`;
}

export interface AuthCallOptions {
  env?: AuthEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
}

/**
 * `POST /auth/v1/otp`. The same success sentence is returned for every address that parses — this function does not
 * disclose whether an account existed, because it never asks.
 */
export async function requestMagicLink(emailInput: unknown, options: AuthCallOptions & { redirectTo?: string } = {}): Promise<AuthSuccess | AuthFailure> {
  const email = normaliseEmail(emailInput);
  if (!email) return failure("invalid-email");
  const env = options.env ?? process.env;
  const config = readAuthConfig(env);
  if (!config) return failure("auth-not-configured");
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = new URL(`${config.url}/auth/v1/otp`);
  if (options.redirectTo) url.searchParams.set("redirect_to", options.redirectTo);
  try {
    const response = await fetchImpl(url.toString(), {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ email, create_user: true }),
      cache: "no-store",
    });
    if (!response.ok) return failure(reasonForStatus(response.status), response.status);
    return { ok: true };
  } catch {
    return failure("auth-unreachable");
  }
}

/**
 * `POST /auth/v1/verify` with `token_hash` — the server-side magic-link exchange Supabase documents for SSR. The link's
 * `type` is `magiclink` for an email OTP and `email` for a confirmation link; both are accepted, nothing else is.
 */
export async function verifyMagicLinkHash(tokenHashInput: unknown, options: AuthCallOptions & { type?: string } = {}): Promise<{ ok: true; session: Session } | AuthFailure> {
  const tokenHash = typeof tokenHashInput === "string" ? tokenHashInput.trim() : "";
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(tokenHash)) return failure("invalid-token");
  const type = options.type === "email" ? "email" : "magiclink";
  const env = options.env ?? process.env;
  const config = readAuthConfig(env);
  if (!config) return failure("auth-not-configured");
  const salt = readEmailSalt(env);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/auth/v1/verify`, {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ type, token_hash: tokenHash }),
      cache: "no-store",
    });
    if (!response.ok) return failure(reasonForStatus(response.status), response.status);
    const session = await sessionFromPayload(await response.json(), salt);
    // A 200 with no session is not a success — it is a shape this app does not accept.
    if (!session) return failure("invalid-session");
    return { ok: true, session };
  } catch {
    return failure("auth-unreachable");
  }
}

/** `POST /auth/v1/verify` with the six-digit-style `token` and the address it was sent to. */
export async function verifyMagicLink(emailInput: unknown, tokenInput: unknown, options: AuthCallOptions = {}): Promise<{ ok: true; session: Session } | AuthFailure> {
  const email = normaliseEmail(emailInput);
  const token = typeof tokenInput === "string" ? tokenInput.trim() : "";
  if (!email) return failure("invalid-email");
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(token)) return failure("invalid-token");
  const env = options.env ?? process.env;
  const config = readAuthConfig(env);
  if (!config) return failure("auth-not-configured");
  const salt = readEmailSalt(env);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/auth/v1/verify`, {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ type: "magiclink", email, token }),
      cache: "no-store",
    });
    if (!response.ok) return failure(reasonForStatus(response.status), response.status);
    const session = await sessionFromPayload(await response.json(), salt);
    if (!session) return failure("invalid-session");
    return { ok: true, session };
  } catch {
    return failure("auth-unreachable");
  }
}

/**
 * The implicit-flow exchange: the link put the session in the URL fragment, so the browser already holds a
 * Supabase access token and the server never saw a `token_hash`.
 *
 * The access token is proven by asking Supabase for the user it belongs to — `GET /auth/v1/user` with the bearer token.
 * Only a 200 that carries a `uid` becomes a session here; any other answer is a named failure. The token itself is never
 * logged, echoed, or put in an error: the failure reasons are the same codes the callback uses.
 *
 * The refresh token, when the browser supplies one, is carried inside the same httpOnly session cookie as the
 * `token_hash` path (`serializeSessionCookie`) — it is never a cookie of its own, never readable by page script, and
 * never in a URL. Without it the session would end when the hour-long access token does.
 *
 * `expiresAt` prefers the JWT's own `exp` (decoded, not trusted — Supabase has just verified the token) so the cookie
 * refreshes when the token actually ages out rather than an hour after the click.
 */
export async function sessionFromAccessToken(
  accessTokenInput: unknown,
  refreshTokenInput: unknown,
  options: AuthCallOptions = {},
): Promise<{ ok: true; session: Session } | AuthFailure> {
  const accessToken = typeof accessTokenInput === "string" ? accessTokenInput.trim() : "";
  if (!/^[A-Za-z0-9._~+/=-]{16,4096}$/.test(accessToken)) return failure("invalid-token");
  const env = options.env ?? process.env;
  const config = readAuthConfig(env);
  if (!config) return failure("auth-not-configured");
  const salt = readEmailSalt(env);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!response.ok) return failure(reasonForStatus(response.status), response.status);
    const user = (await response.json()) as { id?: unknown; email?: unknown } | null;
    const userId = user?.id;
    if (typeof userId !== "string" || userId.length === 0) return failure("invalid-session");
    const email = typeof user?.email === "string" ? user.email : null;
    const refreshToken =
      typeof refreshTokenInput === "string" && /^[A-Za-z0-9._~+/=-]{8,4096}$/.test(refreshTokenInput.trim())
        ? refreshTokenInput.trim()
        : null;
    return {
      ok: true,
      session: {
        userId,
        accessToken,
        refreshToken,
        expiresAt: jwtExpiry(accessToken) ?? Date.now() + 3600_000,
        emailHash: email && salt ? await hashEmail(email, salt) : null,
      },
    };
  } catch {
    return failure("auth-unreachable");
  }
}

/** The `exp` claim in epoch milliseconds, or `null`. Used only to time the next refresh; it is not a verification. */
function jwtExpiry(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return null;
    const millis = payload.exp * 1000;
    return millis > Date.now() ? millis : null;
  } catch {
    return null;
  }
}

/** Exchange a refresh token for a new session. Used by `getSession()` when the access token has aged out. */
export async function refreshSession(refreshTokenInput: unknown, options: AuthCallOptions = {}): Promise<{ ok: true; session: Session } | AuthFailure> {
  const refreshToken = typeof refreshTokenInput === "string" ? refreshTokenInput.trim() : "";
  if (!refreshToken) return failure("no-refresh-token");
  const env = options.env ?? process.env;
  const config = readAuthConfig(env);
  if (!config) return failure("auth-not-configured");
  const salt = readEmailSalt(env);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
    });
    if (!response.ok) return failure(reasonForStatus(response.status), response.status);
    const session = await sessionFromPayload(await response.json(), salt);
    if (!session) return failure("invalid-session");
    return { ok: true, session };
  } catch {
    return failure("auth-unreachable");
  }
}

/** A session whose subject is a wallet, not a Supabase user (#1256). It has no Supabase tokens by design. */
export function walletSession(address: string, nowMs = Date.now()): Session {
  return {
    userId: address,
    accessToken: "",
    refreshToken: null,
    expiresAt: nowMs + SESSION_MAX_AGE_SECONDS * 1000,
    emailHash: null,
    walletAddress: address,
  };
}

/**
 * The session a cookie value resolves to, without reading a request jar.
 *
 * **This is the function the sign-out bug lived in** (#1256). It refreshes an expired Supabase access token through
 * `refreshSession` and returns the refreshed session — but it cannot write a cookie, so the rotated `refresh_token` is
 * discarded. Supabase rotates refresh tokens: the next process to refresh with the old one is refused, and the reader
 * returns `null`. Two calls across one expiry are enough to lose a signed-in holder. `lib/session-refresh.ts` is the
 * writer that fixes it; this function stays as the reader of last resort.
 *
 * Wallet sessions do not refresh: their lifetime is the cookie's `Max-Age`.
 */
export async function resolveSession(
  cookieValue: string | undefined | null,
  options: AuthCallOptions & { nowMs?: number } = {},
): Promise<Session | null> {
  const nowMs = options.nowMs ?? Date.now();
  // Expiry is checked below rather than in the parser: an expired access token is refreshed, not treated as no session.
  const session = sessionFromCookieValue(cookieValue, true);
  if (!session) return null;
  if (session.walletAddress) return session.expiresAt > nowMs ? session : null;
  if (session.expiresAt > nowMs + 30_000) return session;
  if (!session.refreshToken) return null;
  const env = options.env ?? (await (await import("./runtime-env.ts")).runtimeEnv());
  const refreshed = await refreshSession(session.refreshToken, {
    env,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  return refreshed.ok ? refreshed.session : null;
}

/**
 * The session for the current request, or `null`.
 *
 * Called from server components and server actions. The cookie is read through `next/headers` — imported lazily so this
 * module can be unit-tested, and so nothing here depends on a rendered request. Middleware (`lib/session-refresh.ts`)
 * refreshes-and-persists before a render, so this normally sees a fresh cookie. When it does not, the refresh still
 * happens here and is still in memory only — the writer is middleware, never a render.
 */
export async function getSession(): Promise<Session | null> {
  const { cookies } = await import("next/headers");
  const jar = await cookies();
  return resolveSession(jar.get(SESSION_COOKIE)?.value);
}
