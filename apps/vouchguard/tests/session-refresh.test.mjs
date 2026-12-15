import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import {
  SESSION_COOKIE,
  resolveSession,
  serializeSessionCookie,
  sessionFromCookieValue,
} from "../src/lib/auth.ts";
import { planSessionRefresh, shouldRefreshSession } from "../src/lib/session-refresh.ts";

/**
 * The sign-out mechanism (#1256), proved and then guarded.
 *
 * Supabase rotates refresh tokens. The old reader (`resolveSession`) refreshed in memory and dropped the rotated token,
 * so the *second* refresh — the one an hour later — presented a token the auth service had already retired. This file
 * reproduces that as a failing behaviour first, then drives the middleware's refresh-and-persist path across the same
 * two refreshes. A green run here means: an access-token expiry no longer signs anybody out.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
};

const USER_ID = "11111111-1111-4111-8111-111111111111";

/**
 * A GoTrue that rotates refresh tokens **and retires the old one**, which is the behaviour the defect depended on.
 * A fake that accepted every token would make the bug invisible.
 */
function rotatingAuth() {
  let current = "refresh-1";
  let calls = 0;
  const impl = async (input, init = {}) => {
    const url = String(input);
    if (!url.includes("grant_type=refresh_token")) throw new Error(`unexpected upstream call: ${url}`);
    calls += 1;
    const body = JSON.parse(String(init.body));
    if (body.refresh_token !== current) {
      return new Response(JSON.stringify({ error: "invalid_grant", error_description: "Invalid Refresh Token" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    const next = `refresh-${Number(current.split("-")[1]) + 1}`;
    current = next;
    return new Response(
      JSON.stringify({
        access_token: `access-for-${next}`,
        refresh_token: next,
        expires_in: 3600,
        user: { id: USER_ID, email: "person@example.com" },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  return {
    impl,
    get current() {
      return current;
    },
    get calls() {
      return calls;
    },
  };
}

function expiredCookie(refreshToken = "refresh-1") {
  const serialized = serializeSessionCookie(
    {
      userId: USER_ID,
      accessToken: "access-old",
      refreshToken,
      expiresAt: Date.now() - 5_000,
      emailHash: null,
    },
    false,
  );
  return serialized.slice(`${SESSION_COOKIE}=`.length).split(";")[0];
}

function valueOf(setCookie) {
  const match = new RegExp(`${SESSION_COOKIE}=([^;]*)`).exec(setCookie ?? "");
  return match?.[1] ?? "";
}

beforeEach(() => {
  delete process.env.SIWE_SESSION_SECRET;
});

test("REPRODUCTION: the reader drops the rotated refresh token, so the second refresh signs the holder out", async () => {
  const auth = rotatingAuth();
  const cookie = expiredCookie("refresh-1");

  // First read: expired access token, refresh succeeds and rotates refresh-1 → refresh-2.
  const first = await resolveSession(cookie, { env: ENV, fetchImpl: auth.impl });
  assert.equal(first?.refreshToken, "refresh-2", "the first refresh must return the rotated token");

  // The reader returned it but wrote nothing: the browser still holds refresh-1, which the upstream has retired.
  const second = await resolveSession(cookie, { env: ENV, fetchImpl: auth.impl });
  assert.equal(second, null, "the second read is a silent sign-out — this is the defect");
  assert.equal(auth.current, "refresh-2");
  assert.equal(auth.calls, 2);
});

test("middleware refresh persists the rotated refresh token", async () => {
  const auth = rotatingAuth();
  const plan = await planSessionRefresh(`${SESSION_COOKIE}=${expiredCookie("refresh-1")}`, {
    env: ENV,
    fetchImpl: auth.impl,
    secure: false,
  });

  assert.equal(plan.outcome, "refreshed");
  assert.ok(plan.setCookie, "a refresh must produce a Set-Cookie");
  assert.match(plan.setCookie, new RegExp(`Max-Age=604800`));

  const persisted = sessionFromCookieValue(valueOf(plan.setCookie), true);
  assert.equal(persisted?.refreshToken, "refresh-2", "the rotated token is what goes back to the browser");
  assert.equal(persisted?.accessToken, "access-for-refresh-2");
  assert.ok((persisted?.expiresAt ?? 0) > Date.now() + 3_000_000, "the new hour-long access token is stored");

  // And the request the page renders sees the new value, not the one that arrived.
  assert.equal(plan.cookieValue, valueOf(plan.setCookie));
});

test("a second expiry, an hour later, refreshes again instead of returning null", async () => {
  const auth = rotatingAuth();
  const plan1 = await planSessionRefresh(`${SESSION_COOKIE}=${expiredCookie("refresh-1")}`, {
    env: ENV,
    fetchImpl: auth.impl,
    secure: false,
  });
  const afterFirst = sessionFromCookieValue(plan1.cookieValue, true);
  assert.ok(afterFirst);

  // The next hour: the persisted session is still on disk but its access token has aged out.
  const later = serializeSessionCookie({ ...afterFirst, expiresAt: Date.now() - 1_000 }, false);
  const plan2 = await planSessionRefresh(later.split(";")[0], {
    env: ENV,
    fetchImpl: auth.impl,
    secure: false,
  });

  assert.equal(plan2.outcome, "refreshed", "the second refresh must succeed — the old reader returned null here");
  const afterSecond = sessionFromCookieValue(plan2.cookieValue, true);
  assert.equal(afterSecond?.refreshToken, "refresh-3");
  assert.equal(auth.calls, 2);
});

test("a live access token is not refreshed", async () => {
  const auth = rotatingAuth();
  const live = serializeSessionCookie(
    {
      userId: USER_ID,
      accessToken: "access-live",
      refreshToken: "refresh-9",
      expiresAt: Date.now() + 3_600_000,
      emailHash: null,
    },
    false,
  );
  const plan = await planSessionRefresh(live.split(";")[0], { env: ENV, fetchImpl: auth.impl, secure: false });
  assert.equal(plan.outcome, "unchanged");
  assert.equal(plan.setCookie, null);
  assert.equal(auth.calls, 0, "no upstream call on the hot path");
});

test("an unreachable auth service keeps the token; a refusal clears it", async () => {
  const cookie = `${SESSION_COOKIE}=${expiredCookie()}`;
  const unreachable = await planSessionRefresh(cookie, {
    env: ENV,
    fetchImpl: async () => {
      throw new Error("network down");
    },
    secure: false,
  });
  assert.equal(unreachable.outcome, "deferred", "a network failure must not throw a good token away");
  assert.equal(unreachable.setCookie, null);

  const refused = await planSessionRefresh(cookie, {
    env: ENV,
    fetchImpl: async () => new Response("{}", { status: 400 }),
    secure: false,
  });
  assert.equal(refused.outcome, "cleared", "a token the service has retired is cleared, not retried forever");
  assert.match(refused.setCookie ?? "", /Max-Age=0/);
});

test("a wallet session never calls Supabase; an expired one is cleared", async () => {
  const address = "0x1111111111111111111111111111111111111111";
  const wallet = (expiresAt) =>
    serializeSessionCookie(
      { userId: address, accessToken: "", refreshToken: null, expiresAt, emailHash: null, walletAddress: address },
      false,
    ).split(";")[0];
  const never = async () => {
    throw new Error("a wallet session must never call Supabase refresh");
  };

  const live = await planSessionRefresh(wallet(Date.now() + 3_600_000), { env: ENV, fetchImpl: never, secure: false });
  assert.equal(live.outcome, "unchanged");

  const expired = await planSessionRefresh(wallet(Date.now() - 1), { env: ENV, fetchImpl: never, secure: false });
  assert.equal(expired.outcome, "cleared");
  assert.match(expired.setCookie ?? "", /Max-Age=0/);
});


test("the routes that write vg_session are skipped, so two Set-Cookie headers cannot race", () => {
  for (const path of ["/api/auth/sign-out", "/api/auth/callback", "/api/siwe/verify"]) {
    assert.equal(shouldRefreshSession(path), false, `${path} owns the cookie`);
  }
  for (const path of ["/dashboard", "/signin", "/api/ask", "/dashboard/passes/x"]) {
    assert.equal(shouldRefreshSession(path), true, `${path} should refresh`);
  }
});
