/**
 * Sign in with Google / Apple / GitHub (siwg, siwapple, siwgh) over Supabase Auth (#1806).
 *
 * Both the console and VouchGuard already have a Supabase project, and Supabase Auth owns the provider
 * credentials, the callback exchange and the `auth.users` record. This module is the one place that
 * builds the PKCE authorization redirect, verifies the sealed state cookie, exchanges the code for the
 * provider session and maps the returned identity to a user record. Each app then mints its own
 * existing session cookie from that record — the console seals `paystage_siwe_session`, VouchGuard
 * writes `vg_session` — so every door lands in the same signed-in state as SIWE.
 *
 * No provider secret is read or stored in this repo. When a provider is not enabled on the Supabase
 * project (no credentials yet), `/auth/v1/settings` says so and the start/callback answers
 * `provider-not-configured` by name instead of half-starting a flow.
 */
import { open, seal } from "./session.js";

export type OAuthProvider = "google" | "apple" | "github";

export const OAUTH_PROVIDERS: readonly OAuthProvider[] = ["google", "apple", "github"] as const;

export const OAUTH_PROVIDER_LABELS: Record<OAuthProvider, string> = {
  google: "Google",
  apple: "Apple",
  github: "GitHub",
};

export function isOAuthProvider(value: unknown): value is OAuthProvider {
  return typeof value === "string" && (OAUTH_PROVIDERS as readonly string[]).includes(value);
}

/** Ten minutes for a provider round trip — long enough for a consent screen, short enough that a stale state ages out. */
export const OAUTH_STATE_TTL_SECONDS = 600;
export const OAUTH_STATE_VERSION = 1;

export interface SupabaseOAuthConfig {
  url: string;
  /** Always the anon/publishable key. A service-role key must never be used on a public auth path. */
  key: string;
}

export interface OAuthUserRecord {
  /** Stable tenant key: the Supabase `auth.users.id`. */
  userId: string;
  provider: OAuthProvider;
  /** The provider's own subject id (Google `sub`, Apple `sub`, GitHub numeric id), never the session token. */
  subject: string;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface OAuthSessionTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  user: Record<string, unknown>;
}

export type OAuthFailureReason =
  | "invalid-provider"
  | "oauth-not-configured"
  | "provider-not-configured"
  | "auth-unreachable"
  | "oauth-denied"
  | "oauth-state-invalid"
  | "oauth-code-missing"
  | "oauth-exchange-failed"
  | "oauth-identity-missing";

export type OAuthFailure = { ok: false; reason: OAuthFailureReason };
export type OAuthStartResult =
  | { ok: true; redirectUrl: string; stateCookie: string; state: string }
  | OAuthFailure;
export type OAuthCallbackResult =
  | { ok: true; session: OAuthSessionTokens; identity: OAuthUserRecord; next: string }
  | OAuthFailure;

export interface OAuthCallOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: Date;
}

function readEnv(options: OAuthCallOptions | undefined): Record<string, string | undefined> {
  return options?.env ?? process.env;
}

function readSealedSecret(options: OAuthCallOptions | undefined): boolean {
  const secret = readEnv(options)?.SIWE_SESSION_SECRET;
  return typeof secret === "string" && secret.length > 0;
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomPkceToken(bytes = 32): string {
  const value = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(value);
  return base64url(value);
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

/** The state cookie is sealed with the same HMAC key as the session cookies (no new secret). */
interface SealedOAuthState {
  v: number;
  provider: OAuthProvider;
  state: string;
  verifier: string;
  callbackUrl: string;
  next: string;
}

function sealOAuthState(payload: SealedOAuthState): Promise<string> {
  return seal(JSON.stringify(payload), OAUTH_STATE_TTL_SECONDS);
}

async function openOAuthState(token: string, expectedProvider: OAuthProvider, expectedState: string): Promise<SealedOAuthState | null> {
  let opened: { payload: string; exp: number } | null;
  try {
    opened = await open(token);
  } catch {
    return null;
  }
  if (!opened) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(opened.payload) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const body = parsed as Partial<SealedOAuthState>;
  if (body.v !== OAUTH_STATE_VERSION) return null;
  if (body.provider !== expectedProvider) return null;
  if (typeof body.state !== "string" || typeof body.verifier !== "string") return null;
  if (typeof body.callbackUrl !== "string" || typeof body.next !== "string") return null;
  if (!constantTimeEqual(body.state, expectedState)) return null;
  return body as SealedOAuthState;
}

/** Refuse a redirect target that could leave this origin. */
export function safeReturnPath(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const path = value.trim();
  if (!path.startsWith("/") || path.startsWith("//") || /[\s\u0000-\u001f\u007f]/.test(path)) return fallback;
  return path;
}

function readProviderEnabled(settings: unknown, provider: OAuthProvider): boolean {
  if (!settings || typeof settings !== "object") return false;
  const external = (settings as { external?: unknown }).external;
  if (!external || typeof external !== "object") return false;
  return (external as Record<string, unknown>)[provider] === true;
}

async function providerEnabled(
  config: SupabaseOAuthConfig,
  provider: OAuthProvider,
  options: OAuthCallOptions | undefined,
): Promise<{ ok: true } | OAuthFailure> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/auth/v1/settings`, {
      method: "GET",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!response.ok) return { ok: false, reason: "auth-unreachable" };
    const settings = (await response.json()) as unknown;
    if (!readProviderEnabled(settings, provider)) return { ok: false, reason: "provider-not-configured" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "auth-unreachable" };
  }
}

export interface BeginOAuthInput {
  provider: unknown;
  config: SupabaseOAuthConfig | null;
  requestUrl: string;
  callbackPath: string;
  successPath: string;
  next?: unknown;
  options?: OAuthCallOptions;
}

/**
 * Build the provider redirect and the sealed state cookie. The cookie carries the PKCE verifier and the
 * callback URL, so the callback cannot be steered to another provider or origin.
 */
export async function beginOAuth(input: BeginOAuthInput): Promise<OAuthStartResult> {
  if (!isOAuthProvider(input.provider)) return { ok: false, reason: "invalid-provider" };
  const provider = input.provider;
  if (!input.config) return { ok: false, reason: "oauth-not-configured" };
  if (!readSealedSecret(input.options)) return { ok: false, reason: "oauth-not-configured" };

  const enabled = await providerEnabled(input.config, provider, input.options);
  if (!enabled.ok) return enabled;

  const origin = new URL(input.requestUrl).origin;
  const callbackUrl = new URL(input.callbackPath, origin).toString();
  const state = randomPkceToken(24);
  const verifier = randomPkceToken(32);
  const challenge = await pkceChallenge(verifier);
  const next = safeReturnPath(input.next, input.successPath);

  let stateCookie: string;
  try {
    stateCookie = await sealOAuthState({
      v: OAUTH_STATE_VERSION,
      provider,
      state,
      verifier,
      callbackUrl,
      next,
    });
  } catch {
    return { ok: false, reason: "oauth-not-configured" };
  }

  const authorize = new URL(`${input.config.url}/auth/v1/authorize`);
  authorize.searchParams.set("provider", provider);
  authorize.searchParams.set("redirect_to", callbackUrl);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "s256");

  return { ok: true, redirectUrl: authorize.toString(), stateCookie, state };
}

function normaliseOAuthEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  if (/[\s\u0000-\u001f\u007f]/.test(email)) return null;
  return email.includes("@") ? email : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Map Supabase's returned user to one stable record. The provider subject comes from the matching
 * `identities[]` entry, falling back to the Supabase user id; email/name/avatar are read from the
 * provider's identity data and never from an unverified query parameter.
 */
export function mapOAuthIdentity(provider: OAuthProvider, user: unknown): OAuthUserRecord | null {
  if (!user || typeof user !== "object") return null;
  const body = user as Record<string, unknown>;
  const userId = stringValue(body.id);
  if (!userId) return null;

  const identities = Array.isArray(body.identities) ? body.identities : [];
  const matching = identities.find((entry) => {
    if (!entry || typeof entry !== "object") return false;
    return (entry as Record<string, unknown>).provider === provider;
  }) as Record<string, unknown> | undefined;
  const identityData =
    matching && matching.identity_data && typeof matching.identity_data === "object"
      ? (matching.identity_data as Record<string, unknown>)
      : {};
  const metadata =
    body.user_metadata && typeof body.user_metadata === "object"
      ? (body.user_metadata as Record<string, unknown>)
      : {};

  const subject = stringValue(matching?.id) ?? stringValue(identityData.sub) ?? userId;
  const email =
    normaliseOAuthEmail(identityData.email) ??
    normaliseOAuthEmail(body.email) ??
    normaliseOAuthEmail(metadata.email);
  const displayName =
    stringValue(identityData.full_name) ??
    stringValue(identityData.name) ??
    stringValue(metadata.full_name) ??
    stringValue(metadata.name) ??
    stringValue(metadata.user_name) ??
    stringValue(identityData.user_name);
  const avatarUrl = stringValue(identityData.avatar_url) ?? stringValue(metadata.avatar_url);

  return { userId, provider, subject, email, displayName, avatarUrl };
}

function tokenPayloadToSession(payload: unknown): OAuthSessionTokens | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as Record<string, unknown>;
  const accessToken = stringValue(body.access_token);
  if (!accessToken) return null;
  const user = body.user;
  if (!user || typeof user !== "object") return null;
  const expiresIn = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3600;
  return {
    accessToken,
    refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
    expiresIn,
    user: user as Record<string, unknown>,
  };
}

export interface CompleteOAuthInput {
  provider: unknown;
  config: SupabaseOAuthConfig | null;
  code: string | null;
  state: string | null;
  stateCookie: string | null;
  providerError?: string | null;
  options?: OAuthCallOptions;
}

/**
 * Verify the sealed state, exchange the authorization code with Supabase Auth's PKCE grant, and map
 * the provider identity to a user record. Every failure is a named code; no token is ever echoed.
 */
export async function completeOAuth(input: CompleteOAuthInput): Promise<OAuthCallbackResult> {
  if (!isOAuthProvider(input.provider)) return { ok: false, reason: "invalid-provider" };
  const provider = input.provider;
  if (!input.config) return { ok: false, reason: "oauth-not-configured" };
  if (!readSealedSecret(input.options)) return { ok: false, reason: "oauth-not-configured" };

  const enabled = await providerEnabled(input.config, provider, input.options);
  if (!enabled.ok) return enabled;

  if (input.providerError) return { ok: false, reason: "oauth-denied" };
  if (!input.stateCookie) return { ok: false, reason: "oauth-state-invalid" };
  if (!input.state || !input.code) return { ok: false, reason: input.state ? "oauth-code-missing" : "oauth-state-invalid" };

  const opened = await openOAuthState(input.stateCookie, provider, input.state);
  if (!opened) return { ok: false, reason: "oauth-state-invalid" };

  const fetchImpl = input.options?.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${input.config.url}/auth/v1/token?grant_type=pkce`, {
      method: "POST",
      headers: {
        apikey: input.config.key,
        Authorization: `Bearer ${input.config.key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ auth_code: input.code, code_verifier: opened.verifier }),
      cache: "no-store",
    });
    if (!response.ok) {
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        return { ok: false, reason: "oauth-exchange-failed" };
      }
      return { ok: false, reason: "auth-unreachable" };
    }
    const session = tokenPayloadToSession((await response.json()) as unknown);
    if (!session) return { ok: false, reason: "oauth-exchange-failed" };
    const identity = mapOAuthIdentity(provider, session.user);
    if (!identity) return { ok: false, reason: "oauth-identity-missing" };
    return { ok: true, session, identity, next: opened.next };
  } catch {
    return { ok: false, reason: "auth-unreachable" };
  }
}

/** The state cookie name for an app: one prefix so two apps on one browser never share a half-flow. */
export function oauthStateCookieName(prefix: "paystage" | "vg"): string {
  return `${prefix}_oauth_state`;
}
