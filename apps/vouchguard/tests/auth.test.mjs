import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SESSION_COOKIE,
  clearedSessionCookie,
  hashEmail,
  normaliseEmail,
  readAuthConfig,
  refreshSession,
  requestMagicLink,
  serializeSessionCookie,
  sessionFromCookieValue,
  verifyMagicLinkHash,
} from "../src/lib/auth.ts";
import {
  MAGIC_LINK_SENT,
  handleAuthCallback,
  handleMagicLinkRequest,
  handleSignOut,
} from "../src/lib/auth-handlers.ts";

/**
 * The sign-in contract (#607), tested against a fake GoTrue rather than a live project.
 *
 * The assertions that matter are the negative ones: an address never appears in a response, a bad token never becomes a
 * session, and a refused callback never sets a cookie. A passing test here is evidence the failure path names its reason.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
};

const ORIGIN = "https://vouchguard.test";
const ADDRESS = "Person@Example.com";

function fakeFetch(handler) {
  const calls = [];
  const impl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init, calls.length);
  };
  impl.calls = calls;
  return impl;
}

function okSession(overrides = {}) {
  return {
    access_token: "access-token-value",
    refresh_token: "refresh-token-value",
    expires_in: 3600,
    user: { id: "11111111-1111-4111-8111-111111111111", email: ADDRESS },
    ...overrides,
  };
}

function cookieValue(headers) {
  const header = headers.get("set-cookie");
  if (!header) return null;
  const match = header.match(new RegExp(`${SESSION_COOKIE}=([^;]*)`));
  return match ? match[1] : null;
}

test("an address that cannot exist is refused, and no request is made", async () => {
  for (const bad of [
    "not-an-email",
    "",
    "   ",
    "two@@example.com",
    "no-domain@localhost",
    "a b@example.com",
    "a@example.com\nbcc:x@example.com",
    null,
    42,
  ]) {
    const fetchImpl = fakeFetch(() => new Response(null, { status: 200 }));
    const result = await requestMagicLink(bad, { env: ENV, fetchImpl });
    assert.equal(result.ok, false, `expected ${JSON.stringify(bad)} to be refused`);
    assert.equal(result.reason, "invalid-email");
    assert.equal(fetchImpl.calls.length, 0);
    assert.equal(JSON.stringify(result).includes("example.com"), false);
  }
});

test("the magic-link response is the same sentence for every address and never repeats it", async () => {
  const fetchImpl = fakeFetch(() => new Response(null, { status: 200 }));
  const request = new Request(`${ORIGIN}/api/auth/magic-link`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: ADDRESS }),
  });
  const response = await handleMagicLinkRequest(request, { env: ENV, fetchImpl });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.message, MAGIC_LINK_SENT);
  assert.equal(JSON.stringify(body).toLowerCase().includes("person"), false);
  assert.equal(JSON.stringify(body).toLowerCase().includes("example.com"), false);

  // The upstream call carries the lower-cased address exactly once, and asks Supabase to create the user.
  assert.equal(fetchImpl.calls.length, 1);
  assert.match(fetchImpl.calls[0].url, /^https:\/\/project\.supabase\.test\/auth\/v1\/otp\?redirect_to=/);
  const sent = JSON.parse(fetchImpl.calls[0].init.body);
  assert.equal(sent.email, "person@example.com");
  assert.equal(sent.create_user, true);
  const redirect = new URL(fetchImpl.calls[0].url).searchParams.get("redirect_to");
  assert.equal(redirect, `${ORIGIN}/api/auth/callback`);
});

test("an invalid address is a named 400, not a quiet success", async () => {
  const fetchImpl = fakeFetch(() => new Response(null, { status: 200 }));
  const request = new Request(`${ORIGIN}/api/auth/magic-link`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "nope" }),
  });
  const response = await handleMagicLinkRequest(request, { env: ENV, fetchImpl });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.error, "invalid-email");
  assert.match(body.message, /Nothing was sent/);
  assert.equal(fetchImpl.calls.length, 0);
});

test("a rate-limited upstream is reported as rate-limited, without the address", async () => {
  const fetchImpl = fakeFetch(() => new Response(null, { status: 429 }));
  const request = new Request(`${ORIGIN}/api/auth/magic-link`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: ADDRESS }),
  });
  const response = await handleMagicLinkRequest(request, { env: ENV, fetchImpl });
  const body = await response.json();
  assert.equal(response.status, 429);
  assert.equal(body.error, "rate-limited");
  assert.match(body.message, /Too many/);
  assert.equal(JSON.stringify(body).toLowerCase().includes("example.com"), false);
});

test("a bad token is refused and the token is never echoed", async () => {
  const reject = async () => {
    let seen = "";
    const fetchImpl = fakeFetch(() => {
      seen = "called";
      return new Response(null, { status: 400 });
    });
    const result = await verifyMagicLinkHash("bad_token_123456", { env: ENV, fetchImpl });
    assert.equal(seen, "called");
    assert.equal(result.ok, false);
    assert.equal(result.reason, "link-rejected");
    assert.equal(JSON.stringify(result).includes("bad_token_123456"), false);
  };
  await reject();

  for (const malformed of ["", "x", "has spaces", "a/b+c="]) {
    const fetchImpl = fakeFetch(() => new Response(null, { status: 200 }));
    const result = await verifyMagicLinkHash(malformed, { env: ENV, fetchImpl });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "invalid-token");
    assert.equal(fetchImpl.calls.length, 0);
  }
});

test("the callback redirects a bad token to a named error and sets no cookie", async () => {
  const fetchImpl = fakeFetch(() => new Response(null, { status: 400 }));
  const request = new Request(`${ORIGIN}/api/auth/callback?token_hash=abcdef123456&type=email`);
  const response = await handleAuthCallback(request, { env: ENV, fetchImpl });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), `${ORIGIN}/signin?error=link-rejected`);
  assert.equal(response.headers.get("set-cookie"), null);
});

test("the callback names a missing token instead of guessing", async () => {
  const fetchImpl = fakeFetch(() => new Response(null, { status: 200 }));
  const response = await handleAuthCallback(new Request(`${ORIGIN}/api/auth/callback`), {
    env: ENV,
    fetchImpl,
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), `${ORIGIN}/signin?error=missing-token`);
  assert.equal(fetchImpl.calls.length, 0);
});

test("a good link sets an httpOnly, sameSite=lax cookie and never exposes the address", async () => {
  const fetchImpl = fakeFetch(() => Response.json(okSession()));
  const response = await handleAuthCallback(
    new Request(`${ORIGIN}/api/auth/callback?token_hash=abcdef123456&type=email`),
    { env: ENV, fetchImpl },
  );

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), `${ORIGIN}/dashboard?welcome=1`);
  const header = response.headers.get("set-cookie");
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Path=\//);
  assert.equal(header.toLowerCase().includes("person"), false);
  assert.equal(header.toLowerCase().includes("example.com"), false);

  const session = sessionFromCookieValue(cookieValue(response.headers));
  assert.ok(session, "the cookie must parse back into a session");
  assert.equal(session.userId, "11111111-1111-4111-8111-111111111111");
  assert.equal(session.emailHash, await hashEmail("person@example.com", ENV.VOUCHGUARD_EMAIL_SALT));
  assert.equal(session.emailHash.length, 64);
});

test("an expired access token is refreshed, and a refused refresh is named", async () => {
  const fetchImpl = fakeFetch(() => Response.json(okSession({ access_token: "new-access" })));
  const refreshed = await refreshSession("refresh-token-value", { env: ENV, fetchImpl });
  assert.equal(refreshed.ok, true);
  assert.equal(refreshed.session.accessToken, "new-access");
  assert.match(fetchImpl.calls[0].url, /\/auth\/v1\/token\?grant_type=refresh_token$/);
  assert.equal(JSON.parse(fetchImpl.calls[0].init.body).refresh_token, "refresh-token-value");

  const refused = await refreshSession("old", {
    env: ENV,
    fetchImpl: fakeFetch(() => new Response(null, { status: 401 })),
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "not-authorised");
  assert.equal((await refreshSession("", { env: ENV })).reason, "no-refresh-token");
});

test("a garbage or expired cookie is no session", () => {
  assert.equal(sessionFromCookieValue(undefined), null);
  assert.equal(sessionFromCookieValue(""), null);
  assert.equal(sessionFromCookieValue("not-base64-json"), null);
  assert.equal(sessionFromCookieValue(Buffer.from('{"v":1}').toString("base64url")), null);

  const expired = {
    userId: "11111111-1111-4111-8111-111111111111",
    accessToken: "at",
    refreshToken: null,
    expiresAt: Date.now() - 1000,
    emailHash: null,
  };
  const cookie = serializeSessionCookie(expired, false).split(";")[0].split("=").slice(1).join("=");
  assert.equal(sessionFromCookieValue(cookie), null);
  // ...but the refresh path may read it: an expired access token is not an expired session.
  assert.equal(sessionFromCookieValue(cookie, true)?.userId, expired.userId);
});

test("sign-out clears both doors' cookies with Max-Age=0", async () => {
  const response = await handleSignOut(
    new Request(`${ORIGIN}/api/auth/sign-out`, { method: "POST" }),
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), `${ORIGIN}/dashboard`);
  const cookies = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  assert.ok(cookies.some((header) => /^vg_session=;/.test(header) && /Max-Age=0/.test(header)), "email cookie cleared");
  assert.ok(
    cookies.some((header) => /^vg_siwe_session=;/.test(header) && /Max-Age=0/.test(header)),
    "wallet cookie cleared",
  );
  assert.match(clearedSessionCookie(false), /Max-Age=0/);
});

test("a service-role key is refused as configuration", () => {
  const payload = Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url");
  const serviceKey = `header.${payload}.signature`;
  assert.equal(readAuthConfig({ ...ENV, VOUCHGUARD_SUPABASE_ANON_KEY: serviceKey }), null);
  assert.ok(readAuthConfig(ENV));
});

test("email normalisation is exact about what it accepts", () => {
  assert.equal(normaliseEmail("  Person@Example.COM "), "person@example.com");
  assert.equal(normaliseEmail("a.b+tag@sub.example.co.uk"), "a.b+tag@sub.example.co.uk");
  assert.equal(normaliseEmail("a@example.com."), null);
  assert.equal(normaliseEmail("a@-example.com"), null);
  assert.equal(normaliseEmail("a@example..com"), null);
});

test("hashEmail is salted, deterministic and never returns the address", async () => {
  const one = await hashEmail("person@example.com", "salt-a");
  const two = await hashEmail("person@example.com", "salt-b");
  assert.equal(one.length, 64);
  assert.match(one, /^[0-9a-f]{64}$/);
  assert.notEqual(one, two);
  assert.equal(one.includes("person"), false);
});
