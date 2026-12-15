import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  SESSION_COOKIE,
  hashEmail,
  sessionFromCookieValue,
} from "../src/lib/auth.ts";
import { handleAuthFromFragment } from "../src/lib/auth-handlers.ts";
import { fragmentErrorMessage, parseAuthFragment } from "../src/lib/fragment-auth.ts";

/**
 * The implicit-flow magic link, tested against a fake GoTrue.
 *
 * Supabase's default mailer cannot be templated, so the link comes back with the session in the URL fragment and the
 * server-side callback only ever sees `missing-token`. These tests pin the two halves of the fix: parsing the fragment
 * without trusting it, and refusing every token Supabase would not accept.
 *
 * The negative assertions are the ones that matter: a refused token never becomes a cookie, a token never appears in an
 * error body, and no `console.*` call in the new code can print one.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
};

const ORIGIN = "https://vouchguard.test";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const ACCESS = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMTExIn0.c2lnbmF0dXJlLXZhbHVl";
const REFRESH = "v1_refresh-token-value-123456";

interface SeenCall {
  url: string;
  method: string;
  authorization: string | null;
}

function fakeSupabase(handler: (call: SeenCall) => Response) {
  const calls: SeenCall[] = [];
  const impl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const call: SeenCall = {
      url: String(input),
      method: init.method ?? "GET",
      authorization: headers.Authorization ?? headers.authorization ?? null,
    };
    calls.push(call);
    return handler(call);
  };
  return { calls, fetchImpl: impl as typeof fetch };
}

function fragmentRequest(token: string = ACCESS): Request {
  return new Request(`${ORIGIN}/api/auth/from-fragment`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ access_token: token, refresh_token: REFRESH }),
  });
}

function cookieValue(headers: Headers): string | null {
  const header = headers.get("set-cookie");
  if (!header) return null;
  const match = header.match(new RegExp(`${SESSION_COOKIE}=([^;]*)`));
  return match ? match[1] : null;
}

function captureConsole<T>(fn: () => Promise<T>): Promise<{ value: T; printed: string; calls: number }> {
  const levels = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const original = new Map<string, (...args: unknown[]) => void>();
  const printed: unknown[][] = [];
  for (const level of levels) {
    original.set(level, console[level] as (...args: unknown[]) => void);
    (console as unknown as Record<string, (...args: unknown[]) => void>)[level] = (...args: unknown[]) => {
      printed.push(args);
    };
  }
  return fn().then(
    (value) => {
      for (const level of levels) (console as unknown as Record<string, unknown>)[level] = original.get(level);
      return { value, printed: JSON.stringify(printed), calls: printed.length };
    },
    (error: unknown) => {
      for (const level of levels) (console as unknown as Record<string, unknown>)[level] = original.get(level);
      throw error;
    },
  );
}

/* ------------------------------------------------------------------ fragment parsing ----------------------------- */

test("a valid implicit-flow fragment parses into an access token and a refresh token", () => {
  const parsed = parseAuthFragment(
    `#access_token=${ACCESS}&refresh_token=${REFRESH}&expires_in=3600&token_type=bearer&type=magiclink`,
  );
  assert.equal(parsed.kind, "tokens");
  if (parsed.kind !== "tokens") return;
  assert.equal(parsed.accessToken, ACCESS);
  assert.equal(parsed.refreshToken, REFRESH);

  // The hash marker is optional: the parser accepts the raw fragment too.
  const noHash = parseAuthFragment(`access_token=${ACCESS}`);
  assert.equal(noHash.kind, "tokens");
});

test("a fragment with no token is not an error, and an odd anchor is left alone", () => {
  for (const value of ["", "#", "#section-2", "#welcome", null, undefined]) {
    assert.deepEqual(parseAuthFragment(value), { kind: "none" }, `expected ${String(value)} to be no-op`);
  }
});

test("a missing access_token is named, not guessed", () => {
  for (const fragment of [
    "#access_token=",
    "#refresh_token=" + REFRESH,
    `#type=magiclink&refresh_token=${REFRESH}`,
  ]) {
    const parsed = parseAuthFragment(fragment);
    assert.equal(parsed.kind, "error");
    if (parsed.kind !== "error") return;
    assert.equal(parsed.reason, "missing-token");
  }
});

test("a malformed fragment is refused instead of forwarded", () => {
  for (const fragment of [
    "#access_token", // parameter name with no value
    "#access_token=%E0%A4%A", // an encoding that cannot be a token
    "#access_token=short", // too short to be a token
    "#access_token=has%20a%20space",
    "#access_token=ok&access_token=", // the last value wins and it is empty
  ]) {
    const parsed = parseAuthFragment(fragment);
    assert.equal(parsed.kind, "error", `expected ${fragment} to be refused`);
    if (parsed.kind !== "error") return;
    assert.ok(["invalid-token", "missing-token"].includes(parsed.reason));
  }
});

test("a fragment that carries Supabase's own error is a refused link", () => {
  for (const fragment of [
    "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
    "#error=access_denied",
    "#error_code=otp_expired",
  ]) {
    const parsed = parseAuthFragment(fragment);
    assert.equal(parsed.kind, "error");
    if (parsed.kind !== "error") return;
    assert.equal(parsed.reason, "link-rejected");
    // The provider's description is never passed through.
    assert.equal(fragmentErrorMessage(parsed.reason).includes("Email"), false);
  }
});

/* ------------------------------------------------------------------ endpoint ------------------------------------- */

test("a token Supabase would not accept is a 401 with no cookie and no token echoed", async () => {
  for (const status of [400, 401, 403, 422, 500]) {
    const { calls, fetchImpl } = fakeSupabase(() => new Response(null, { status }));
    const response = await handleAuthFromFragment(fragmentRequest(), { env: ENV, fetchImpl });
    const body = (await response.json()) as { ok: boolean; error: string; message: string };

    assert.equal(response.status, 401);
    assert.equal(body.ok, false);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(JSON.stringify(body).includes(ACCESS), false);
    assert.equal(JSON.stringify(body).includes(REFRESH), false);

    // It was Supabase's bearer endpoint that answered, once.
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://project.supabase.test/auth/v1/user");
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].authorization, `Bearer ${ACCESS}`);
  }
});

test("a 200 without a uid is refused rather than turned into a session", async () => {
  const { fetchImpl } = fakeSupabase(() => Response.json({ email: "person@example.com" }));
  const response = await handleAuthFromFragment(fragmentRequest(), { env: ENV, fetchImpl });
  const body = (await response.json()) as { error: string };
  assert.equal(response.status, 401);
  assert.equal(body.error, "invalid-session");
  assert.equal(response.headers.get("set-cookie"), null);
});

test("a token Supabase accepts sets the same httpOnly session cookie the token_hash path sets", async () => {
  const { calls, fetchImpl } = fakeSupabase(() =>
    Response.json({ id: USER_ID, email: "Person@Example.com" }),
  );
  const response = await handleAuthFromFragment(fragmentRequest(), { env: ENV, fetchImpl });
  const body = (await response.json()) as { ok: boolean };
  const header = response.headers.get("set-cookie");

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(JSON.stringify(body).includes(ACCESS), false);
  assert.ok(header, "a valid token must set a cookie");
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Path=\//);
  assert.equal(header.toLowerCase().includes("person"), false);
  assert.equal(header.toLowerCase().includes("example.com"), false);

  const session = sessionFromCookieValue(cookieValue(response.headers));
  assert.ok(session, "the cookie must parse back into a session");
  assert.equal(session.userId, USER_ID);
  assert.equal(session.accessToken, ACCESS);
  assert.equal(session.emailHash, await hashEmail("person@example.com", ENV.VOUCHGUARD_EMAIL_SALT));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].authorization, `Bearer ${ACCESS}`);
});

test("the endpoint requires POST and a JSON body, and never reads a token from a query string", async () => {
  const { calls, fetchImpl } = fakeSupabase(() => new Response(null, { status: 401 }));
  const get = await handleAuthFromFragment(
    new Request(`${ORIGIN}/api/auth/from-fragment?access_token=${ACCESS}`, { method: "GET" }),
    { env: ENV, fetchImpl },
  );
  assert.equal(get.status, 405);

  const bad = await handleAuthFromFragment(
    new Request(`${ORIGIN}/api/auth/from-fragment`, { method: "POST", body: "not json" }),
    { env: ENV, fetchImpl },
  );
  assert.equal(bad.status, 400);
  assert.equal(calls.length, 0);
});

/* ------------------------------------------------------------------ provenance ----------------------------------- */

test("neither the success nor the failure path prints a token", async () => {
  const accepted = await captureConsole(async () => {
    const { fetchImpl } = fakeSupabase(() => Response.json({ id: USER_ID, email: "person@example.com" }));
    return handleAuthFromFragment(fragmentRequest(), { env: ENV, fetchImpl });
  });
  assert.equal(accepted.calls, 0, `the accept path printed: ${accepted.printed}`);
  assert.equal(accepted.printed.includes(ACCESS), false);
  assert.equal(accepted.printed.includes(REFRESH), false);

  const refused = await captureConsole(async () => {
    const { fetchImpl } = fakeSupabase(() => new Response(null, { status: 401 }));
    return handleAuthFromFragment(fragmentRequest(), { env: ENV, fetchImpl });
  });
  assert.equal(refused.calls, 0, `the refusal path printed: ${refused.printed}`);
  assert.equal(refused.printed.includes(ACCESS), false);
  assert.equal(refused.printed.includes(REFRESH), false);
});

test("no console.* call in the new or touched files can print token material (fs scan)", () => {
  const appRoot = fileURLToPath(new URL("..", import.meta.url));
  const files = [
    "src/lib/fragment-auth.ts",
    "src/lib/auth.ts",
    "src/lib/auth-handlers.ts",
    "src/components/fragment-signin.tsx",
    "src/app/api/auth/from-fragment/route.ts",
    "src/app/signin/page.tsx",
  ];
  for (const relative of files) {
    const source = readFileSync(join(appRoot, relative), "utf8");
    const consoleCalls = source.match(/console\s*\.\s*[A-Za-z]+\s*\([\s\S]{0,400}?\)/g) ?? [];
    for (const call of consoleCalls) {
      assert.equal(
        /token|access|refresh|hash/i.test(call),
        false,
        `${relative}: a console call mentions token material`,
      );
    }
    assert.equal(/\bdocument\s*\.\s*cookie\b/.test(source), false, `${relative}: must not write document.cookie`);
  }
});
