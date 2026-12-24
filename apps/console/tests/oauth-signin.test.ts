import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONSOLE_OAUTH_STATE_COOKIE,
  handleConsoleOAuthCallback,
  handleConsoleOAuthStart,
} from "@/lib/oauth";
import { parseConsoleSession } from "@/lib/oauth-session";
import { authorizeSiftRequest } from "@/lib/sift-auth";
import { SIWE_SESSION_COOKIE, SIWE_SESSION_COOKIE as SESSION_COOKIE, seal } from "@/lib/siwe/session";
import { GET as sessionRoute } from "@/app/api/auth/session/route";
import { OAUTH_PROVIDERS } from "@paystage/siwe/oauth";

const SECRET = "oauth-test-signing-secret-0123456789abcdef";
const SUPABASE = "https://project.supabase.test";
const ANON = "anon-key-for-test";

const ENV = {
  SIWE_SESSION_SECRET: SECRET,
  NEXT_PUBLIC_SUPABASE_URL: SUPABASE,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON,
};

function headersList(headers: Headers): string[] {
  const withGetter = headers as Headers & { getSetCookie?: () => string[] };
  return typeof withGetter.getSetCookie === "function" ? withGetter.getSetCookie() : [headers.get("set-cookie") ?? ""];
}

function cookieFrom(headers: Headers, name: string): string | null {
  for (const header of headersList(headers)) {
    const match = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(header ?? "");
    if (match) return decodeURIComponent(match[1] ?? "");
  }
  return null;
}

function identityFor(provider: string) {
  return {
    userEmail: `${provider}.operator@example.com`,
    subject: `${provider}-subject-123`,
    userId: `00000000-0000-4000-8000-00000000000${provider === "google" ? "1" : provider === "apple" ? "2" : "3"}`,
  };
}

function fakeSupabase(overrides: { enabled?: Record<string, boolean> } = {}) {
  const calls: { url: string; body: unknown }[] = [];
  const tokenRequests: unknown[] = [];
  const enabled = overrides.enabled ?? { google: true, apple: true, github: true };
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url === `${SUPABASE}/auth/v1/settings`) {
      return new Response(JSON.stringify({ external: enabled }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url === `${SUPABASE}/auth/v1/token?grant_type=pkce`) {
      tokenRequests.push(body);
      const provider = currentProvider;
      const identity = identityFor(provider);
      return new Response(
        JSON.stringify({
          access_token: `access-${provider}`,
          refresh_token: `refresh-${provider}`,
          expires_in: 3600,
          user: {
            id: identity.userId,
            email: identity.userEmail,
            app_metadata: { provider },
            identities: [
              {
                id: identity.subject,
                provider,
                identity_data: { email: identity.userEmail, full_name: `${provider} operator`, avatar_url: `https://example.com/${provider}.png` },
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  let currentProvider = "";
  return {
    fetchImpl,
    calls,
    tokenRequests,
    setProvider(provider: string) {
      currentProvider = provider;
    },
  };
}

beforeEach(() => {
  vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
  vi.stubEnv("SIFT_OPERATOR_ADDRESSES", "");
  vi.stubEnv("SIFT_OPERATOR_IDENTITIES", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("#1806 console social sign-in (siwg, siwapple, siwgh)", () => {
  for (const provider of OAUTH_PROVIDERS) {
    it(`signs in with ${provider}, sets the same session cookie as SIWE, and passes the operator gate when allowlisted`, async () => {
      const fake = fakeSupabase();
      fake.setProvider(provider);
      const start = await handleConsoleOAuthStart(
        provider,
        new Request(`https://admin.paystage.xyz/api/auth/oauth/${provider}`),
        { env: ENV, fetchImpl: fake.fetchImpl },
      );
      expect(start.status).toBe(303);
      const location = new URL(start.headers.get("location") ?? "");
      expect(location.origin + location.pathname).toBe(`${SUPABASE}/auth/v1/authorize`);
      expect(location.searchParams.get("provider")).toBe(provider);
      expect(location.searchParams.get("redirect_to")).toBe(
        `https://admin.paystage.xyz/api/auth/oauth/${provider}/callback`,
      );
      expect(location.searchParams.get("code_challenge_method")).toBe("s256");
      const stateCookie = cookieFrom(start.headers, CONSOLE_OAUTH_STATE_COOKIE);
      expect(stateCookie).toBeTruthy();
      expect(stateCookie).toContain("v1.");

      // The state is inside the sealed cookie; read it through the same flow by starting again with a known state.
      // Re-run against a deterministic fake state by inspecting the sealed payload via the callback's error path is
      // unnecessary: the callback only needs the state query it was given, which the sealed cookie also carries.
      // Decode the state from the cookie by replaying the start with a wrapper that captures `state` in Location.
      // The auth URL has no state parameter (Supabase generates its own), so use the sealed cookie's state by
      // recalling it from the shared starter: start once more through the library is not needed — parse it here.
      const opened = await import("@paystage/siwe/session").then((m) => m.open(stateCookie!));
      const sealed = JSON.parse(opened!.payload) as { state: string; provider: string; callbackUrl: string; verifier: string };
      expect(sealed.provider).toBe(provider);

      const identity = identityFor(provider);
      const callback = await handleConsoleOAuthCallback(
        provider,
        new Request(
          `https://admin.paystage.xyz/api/auth/oauth/${provider}/callback?code=code-${provider}&state=${encodeURIComponent(sealed.state)}`,
          { headers: { cookie: `${CONSOLE_OAUTH_STATE_COOKIE}=${encodeURIComponent(stateCookie!)}` } },
        ),
        { env: ENV, fetchImpl: fake.fetchImpl },
      );
      expect(callback.status).toBe(303);
      expect(callback.headers.get("location")).toBe("https://admin.paystage.xyz/sift/prospects");
      const sessionCookie = cookieFrom(callback.headers, SESSION_COOKIE);
      expect(sessionCookie).toBeTruthy();
      expect(SESSION_COOKIE).toBe(SIWE_SESSION_COOKIE);

      const tokenRequest = fake.tokenRequests.at(-1) as { auth_code: string; code_verifier: string };
      expect(tokenRequest.auth_code).toBe(`code-${provider}`);
      expect(tokenRequest.code_verifier).toBe(sealed.verifier);
      const { pkceChallenge } = await import("@paystage/siwe/oauth");
      expect(await pkceChallenge(sealed.verifier)).toBe(location.searchParams.get("code_challenge"));

      // The cookie parses into the mapped user/session record.
      const openedSession = await import("@paystage/siwe/session").then((m) => m.open(sessionCookie!));
      const parsed = parseConsoleSession(openedSession!.payload);
      expect(parsed?.kind).toBe("oauth");
      if (parsed?.kind === "oauth") {
        expect(parsed.record.provider).toBe(provider);
        expect(parsed.record.subject).toBe(identity.subject);
        expect(parsed.record.userId).toBe(identity.userId);
        expect(parsed.record.email).toBe(identity.userEmail);
      }

      // Signed-in state probe sees it.
      const probe = await sessionRoute(
        new Request("https://admin.paystage.xyz/api/auth/session", {
          headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessionCookie!)}` },
        }),
      );
      expect(probe.status).toBe(200);
      expect(await probe.json()).toMatchObject({
        signedIn: true,
        kind: "oauth",
        provider,
        subject: identity.subject,
        userId: identity.userId,
      });

      // The dashboard gate accepts the OAuth identity once it is on the allowlist.
      vi.stubEnv("SIFT_OPERATOR_IDENTITIES", `${provider}:${identity.subject}`);
      const auth = await authorizeSiftRequest(
        new Request("https://admin.paystage.xyz/prospects", {
          headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(sessionCookie!)}`, host: "admin.paystage.xyz" },
        }),
      );
      expect(auth.ok).toBe(true);
      if (auth.ok) expect(auth.address).toBeNull();
    });
  }

  it("rejects an OAuth identity that is not on SIFT_OPERATOR_IDENTITIES", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    const record = {
      v: 1,
      kind: "oauth",
      provider: "google",
      subject: "not-allowed",
      userId: "u-1",
      email: "stranger@example.com",
      displayName: null,
      avatarUrl: null,
      iat: Math.floor(Date.now() / 1000),
    };
    const token = await seal(JSON.stringify(record), 3600);
    vi.stubEnv("SIFT_OPERATOR_IDENTITIES", "google:allowed");
    const auth = await authorizeSiftRequest(
      new Request("https://admin.paystage.xyz/prospects", {
        headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}`, host: "admin.paystage.xyz" },
      }),
    );
    expect(auth.ok).toBe(false);
    if (!auth.ok) {
      expect(auth.reason).toBe("not_allowlisted");
      expect(auth.message).toContain("SIFT_OPERATOR_IDENTITIES");
    }
  });

  it("answers a signed-off callback when a provider has no credentials yet, and sets no session cookie", async () => {
    for (const provider of OAUTH_PROVIDERS) {
      const fake = fakeSupabase({ enabled: { google: false, apple: false, github: false } });
      fake.setProvider(provider);
      const start = await handleConsoleOAuthStart(
        provider,
        new Request(`https://admin.paystage.xyz/api/auth/oauth/${provider}`),
        { env: ENV, fetchImpl: fake.fetchImpl },
      );
      expect(start.status).toBe(303);
      expect(start.headers.get("location")).toContain(`/signin?error=provider-not-configured&provider=${provider}`);

      const callback = await handleConsoleOAuthCallback(
        provider,
        new Request(`https://admin.paystage.xyz/api/auth/oauth/${provider}/callback?error=access_denied`, {
          headers: { accept: "application/json" },
        }),
        { env: ENV, fetchImpl: fake.fetchImpl },
      );
      expect(callback.status).toBe(503);
      expect(await callback.json()).toMatchObject({ ok: false, error: "provider-not-configured", provider });
      expect(cookieFrom(callback.headers, SESSION_COOKIE)).toBeNull();
    }
  });

  it("answers oauth-not-configured when Supabase auth settings are absent", async () => {
    const callback = await handleConsoleOAuthCallback(
      "google",
      new Request("https://admin.paystage.xyz/api/auth/oauth/google/callback?code=x&state=y", {
        headers: { accept: "application/json" },
      }),
      { env: { SIWE_SESSION_SECRET: SECRET } },
    );
    expect(callback.status).toBe(503);
    expect(await callback.json()).toMatchObject({ ok: false, error: "oauth-not-configured", provider: "google" });
  });

  it("rejects a callback whose sealed state does not match", async () => {
    const fake = fakeSupabase();
    const start = await handleConsoleOAuthStart(
      "google",
      new Request("https://admin.paystage.xyz/api/auth/oauth/google"),
      { env: ENV, fetchImpl: fake.fetchImpl },
    );
    const stateCookie = cookieFrom(start.headers, CONSOLE_OAUTH_STATE_COOKIE)!;
    const callback = await handleConsoleOAuthCallback(
      "google",
      new Request("https://admin.paystage.xyz/api/auth/oauth/google/callback?code=c&state=wrong-state", {
        headers: { cookie: `${CONSOLE_OAUTH_STATE_COOKIE}=${encodeURIComponent(stateCookie)}`, accept: "application/json" },
      }),
      { env: ENV, fetchImpl: fake.fetchImpl },
    );
    expect(callback.status).toBe(401);
    expect(await callback.json()).toMatchObject({ ok: false, error: "oauth-state-invalid" });
    expect(cookieFrom(callback.headers, SESSION_COOKIE)).toBeNull();
  });
});
