import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";

import { OAUTH_PROVIDERS } from "@paystage/siwe/oauth";
import {
  SESSION_COOKIE,
  hashEmail,
  sessionFromCookieValue,
} from "../src/lib/auth.ts";
import {
  VOUCHGUARD_OAUTH_STATE_COOKIE,
  handleOAuthCallback,
  handleOAuthStart,
} from "../src/lib/oauth-handlers.ts";

/**
 * #1806 VouchGuard social sign-in (siwg, siwapple, siwgh).
 *
 * Against a fake Supabase GoTrue: each provider's PKCE start and callback sets the SAME `vg_session`
 * cookie as magic-link/SIWE, carrying the mapped Supabase user record; a provider with no credentials
 * answers provider-not-configured and sets no cookie.
 */

const SECRET = "oauth-vouchguard-test-secret-0123456789abcdef";
const SUPABASE = "https://project.supabase.test";
const ANON = "anon-key-for-test";
const SALT = "salt-for-test";

const ENV = {
  SIWE_SESSION_SECRET: SECRET,
  VOUCHGUARD_SUPABASE_URL: SUPABASE,
  VOUCHGUARD_SUPABASE_ANON_KEY: ANON,
  VOUCHGUARD_EMAIL_SALT: SALT,
};

let currentProvider = "google";

function headersList(response) {
  const headers = response.headers;
  return typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [headers.get("set-cookie") ?? ""];
}

function cookieFrom(response, name) {
  for (const header of headersList(response)) {
    const match = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(header ?? "");
    if (match) return decodeURIComponent(match[1] ?? "");
  }
  return null;
}

function identityFor(provider) {
  return {
    email: `${provider}.holder@example.com`,
    subject: `${provider}-subject-42`,
    userId: `11111111-1111-4111-8111-11111111111${provider === "google" ? "1" : provider === "apple" ? "2" : "3"}`,
  };
}

function fakeSupabase({ enabled = { google: true, apple: true, github: true } } = {}) {
  const tokenRequests = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    if (url === `${SUPABASE}/auth/v1/settings`) {
      return Response.json({ external: enabled });
    }
    if (url === `${SUPABASE}/auth/v1/token?grant_type=pkce`) {
      tokenRequests.push(JSON.parse(String(init.body)));
      const identity = identityFor(currentProvider);
      return Response.json({
        access_token: `access-${currentProvider}`,
        refresh_token: `refresh-${currentProvider}`,
        expires_in: 3600,
        user: {
          id: identity.userId,
          email: identity.email,
          app_metadata: { provider: currentProvider },
          identities: [
            {
              id: identity.subject,
              provider: currentProvider,
              identity_data: { email: identity.email, full_name: `${currentProvider} holder` },
            },
          ],
        },
      });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  return { fetchImpl, tokenRequests };
}

before(() => {
  process.env.SIWE_SESSION_SECRET = SECRET;
});

beforeEach(() => {
  process.env.SIWE_SESSION_SECRET = SECRET;
});

for (const provider of OAUTH_PROVIDERS) {
  test(`${provider} sign-in sets the same vg_session cookie as SIWE and maps the OAuth identity`, async () => {
    currentProvider = provider;
    const fake = fakeSupabase();
    const start = await handleOAuthStart(
      provider,
      new Request(`https://vouchguard.test/api/auth/oauth/${provider}`),
      { env: ENV, fetchImpl: fake.fetchImpl, secure: false },
    );
    assert.equal(start.status, 303);
    const location = new URL(start.headers.get("location"));
    assert.equal(`${location.origin}${location.pathname}`, `${SUPABASE}/auth/v1/authorize`);
    assert.equal(location.searchParams.get("provider"), provider);
    assert.equal(location.searchParams.get("redirect_to"), `https://vouchguard.test/api/auth/oauth/${provider}/callback`);
    assert.equal(location.searchParams.get("code_challenge_method"), "s256");
    const stateCookie = cookieFrom(start, VOUCHGUARD_OAUTH_STATE_COOKIE);
    assert.ok(stateCookie);

    // The sealed state cookie holds the state the callback must echo.
    const { open } = await import("@paystage/siwe/session");
    const sealed = JSON.parse((await open(stateCookie)).payload);
    assert.equal(sealed.provider, provider);

    const identity = identityFor(provider);
    const callback = await handleOAuthCallback(
      provider,
      new Request(
        `https://vouchguard.test/api/auth/oauth/${provider}/callback?code=code-${provider}&state=${encodeURIComponent(sealed.state)}`,
        { headers: { cookie: `${VOUCHGUARD_OAUTH_STATE_COOKIE}=${encodeURIComponent(stateCookie)}` } },
      ),
      { env: ENV, fetchImpl: fake.fetchImpl, secure: false },
    );
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.get("location"), "https://vouchguard.test/dashboard?welcome=1");
    assert.equal(fake.tokenRequests.at(-1).auth_code, `code-${provider}`);
    assert.equal(fake.tokenRequests.at(-1).code_verifier, sealed.verifier);

    const sessionCookie = cookieFrom(callback, SESSION_COOKIE);
    assert.ok(sessionCookie, "the OAuth callback must set vg_session");
    const session = sessionFromCookieValue(sessionCookie);
    assert.ok(session, "the vg_session value must parse through the SIWE/magic-link parser");
    assert.equal(session.userId, identity.userId);
    assert.equal(session.emailHash, await hashEmail(identity.email, SALT));
    assert.equal(session.walletAddress, undefined);
    assert.equal(session.accessToken, `access-${provider}`);
  });
}

test("a provider with no credentials answers a signed-off callback and sets no session cookie", async () => {
  for (const provider of OAUTH_PROVIDERS) {
    const fake = fakeSupabase({ enabled: { google: false, apple: false, github: false } });
    const start = await handleOAuthStart(
      provider,
      new Request(`https://vouchguard.test/api/auth/oauth/${provider}`),
      { env: ENV, fetchImpl: fake.fetchImpl, secure: false },
    );
    assert.equal(start.status, 303);
    assert.match(start.headers.get("location"), new RegExp(`/signin\\?error=provider-not-configured&provider=${provider}`));

    const callback = await handleOAuthCallback(
      provider,
      new Request(`https://vouchguard.test/api/auth/oauth/${provider}/callback?error=access_denied`, {
        headers: { accept: "application/json" },
      }),
      { env: ENV, fetchImpl: fake.fetchImpl, secure: false },
    );
    assert.equal(callback.status, 503);
    assert.deepEqual(
      { ok: (await callback.json()).ok, error: "provider-not-configured", provider },
      { ok: false, error: "provider-not-configured", provider },
    );
    assert.equal(cookieFrom(callback, SESSION_COOKIE), null);
  }
});

test("missing Supabase auth config answers oauth-not-configured", async () => {
  const callback = await handleOAuthCallback(
    "google",
    new Request("https://vouchguard.test/api/auth/oauth/google/callback?code=x&state=y", {
      headers: { accept: "application/json" },
    }),
    { env: { SIWE_SESSION_SECRET: SECRET }, secure: false },
  );
  assert.equal(callback.status, 503);
  const body = await callback.json();
  assert.equal(body.error, "oauth-not-configured");
  assert.equal(cookieFrom(callback, SESSION_COOKIE), null);
});

test("a mismatched OAuth state is refused and sets no cookie", async () => {
  const fake = fakeSupabase();
  const start = await handleOAuthStart(
    "google",
    new Request("https://vouchguard.test/api/auth/oauth/google"),
    { env: ENV, fetchImpl: fake.fetchImpl, secure: false },
  );
  const stateCookie = cookieFrom(start, VOUCHGUARD_OAUTH_STATE_COOKIE);
  const callback = await handleOAuthCallback(
    "google",
    new Request("https://vouchguard.test/api/auth/oauth/google/callback?code=c&state=wrong", {
      headers: { cookie: `${VOUCHGUARD_OAUTH_STATE_COOKIE}=${encodeURIComponent(stateCookie)}`, accept: "application/json" },
    }),
    { env: ENV, fetchImpl: fake.fetchImpl, secure: false },
  );
  assert.equal(callback.status, 401);
  assert.equal((await callback.json()).error, "oauth-state-invalid");
  assert.equal(cookieFrom(callback, SESSION_COOKIE), null);
});
