import assert from "node:assert/strict";
import { test } from "node:test";

import { hashEmail } from "../src/lib/auth.ts";
import {
  PASSES_TABLE,
  issuePass,
  listPasses,
  type IssueResult,
  type ListResult,
  type StoreFailure,
} from "../src/lib/passes.ts";

/**
 * The pass store's diagnostic contract (#607).
 *
 * The operator's report was "The pass store refused the write" with no reason, and the read said "could not be read".
 * The live store was answering `400 · 42703 · column … owner_email does not exist` and `400 · PGRST204 · Could not find
 * the 'owner_email' column …`; the app threw both away. These tests pin the two things that stop the next round of
 * guesswork: the failure carries the upstream status and code, and the request names only the deployed columns.
 *
 * The access path stays the user-JWT path: a live probe on 2026-12-12 showed the anon/publishable key does not change
 * the answer (both returned 200 with the user's bearer token), so the service role is neither used nor needed.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
};

const USER = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  accessToken: "user-access-token",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: await hashEmail("a@example.com", ENV.VOUCHGUARD_EMAIL_SALT),
};

const OTHER = {
  userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  accessToken: "other-access-token",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: await hashEmail("b@example.com", ENV.VOUCHGUARD_EMAIL_SALT),
};

const NOW = new Date("2026-12-12T09:00:00.000Z");

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    owner_id: USER.userId,
    owner_email_hash: USER.emailHash,
    max_per_call_usdc: "0.50",
    max_per_day_usdc: "5.00",
    expires_at: "2027-01-01T00:00:00.000Z",
    payees: ["api.vendor-a.example"],
    created_at: "2026-12-11T00:00:00.000Z",
    revoked_at: null,
    ...overrides,
  };
}

interface SeenCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

function store(
  answer: (call: { method: string; body: string | null }) => Response,
): ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) & { calls: SeenCall[] } {
  const calls: SeenCall[] = [];
  const impl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({
      url: String(input),
      method: init.method ?? "GET",
      headers,
      body: typeof init.body === "string" ? init.body : null,
    });
    return answer({ method: init.method ?? "GET", body: typeof init.body === "string" ? init.body : null });
  };
  return Object.assign(impl, { calls });
}

function postgrestError(status: number, code: string, message: string): Response {
  return Response.json(
    { code, details: null, hint: null, message },
    { status, headers: { "content-type": "application/json" } },
  );
}

function failure(result: ListResult | IssueResult): StoreFailure {
  assert.equal(result.ok, false);
  return result as StoreFailure;
}

test("a read failure carries the upstream status and error code", async () => {
  const fetchImpl = store(() => postgrestError(403, "42501", "permission denied for table vouchguard_passes"));
  const result = await listPasses(USER, { env: ENV, fetchImpl, now: NOW });

  const detail = failure(result);
  assert.equal(detail.reason, "not-authorised");
  assert.equal(detail.status, 403);
  assert.equal(detail.code, "42501");
  assert.equal(detail.detail, "403 · 42501 · permission denied for table vouchguard_passes");
  // The fixed sentence is still the primary line; the detail is the secondary one.
  assert.match(detail.message, /Sign in again/);
});

test("a write failure carries the upstream status and error code", async () => {
  const fetchImpl = store(() =>
    postgrestError(400, "PGRST204", "Could not find the 'owner_email' column of 'vouchguard_passes' in the schema cache"),
  );
  const result = await issuePass(
    USER,
    { maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl, now: NOW },
  );

  const detail = failure(result);
  assert.equal(detail.reason, "write-refused");
  assert.equal(detail.status, 400);
  assert.equal(detail.code, "PGRST204");
  assert.equal(
    detail.detail,
    "400 · PGRST204 · Could not find the 'owner_email' column of 'vouchguard_passes' in the schema cache",
  );
});

test("a non-JSON failure still carries the status", async () => {
  const fetchImpl = store(() => new Response("bad gateway", { status: 502 }));
  const detail = failure(await listPasses(USER, { env: ENV, fetchImpl, now: NOW }));
  assert.equal(detail.reason, "store-unreachable");
  assert.equal(detail.status, 502);
  assert.equal(detail.code, null);
  assert.equal(detail.detail, "502");
});

test("a write is refused when the session has no userId, before any request", async () => {
  const fetchImpl = store(() => Response.json([]));
  const result = await issuePass(
    { ...USER, userId: "" },
    { maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl, now: NOW },
  );

  const detail = failure(result);
  assert.equal(detail.reason, "sign-in-required");
  assert.equal(fetchImpl.calls.length, 0);
});

test("the owner filter is in the read query string and the write body", async () => {
  const fetchImpl = store(() => Response.json([]));
  await listPasses(USER, { env: ENV, fetchImpl, now: NOW });
  await issuePass(
    USER,
    { maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl, now: NOW },
  );

  const [read, write] = fetchImpl.calls;
  const url = new URL(read.url);
  assert.equal(url.pathname, `/rest/v1/${PASSES_TABLE}`);
  assert.equal(url.searchParams.get("owner_id"), `eq.${USER.userId}`);
  assert.equal(write.method, "POST");
  assert.equal(JSON.parse(write.body ?? "{}").owner_id, USER.userId);
});

test("the user-JWT path is kept: the anon key plus the user's bearer, never a service role", async () => {
  const fetchImpl = store(() => Response.json([]));
  await listPasses(USER, { env: ENV, fetchImpl, now: NOW });

  const [read] = fetchImpl.calls;
  assert.equal(read.headers.apikey, ENV.VOUCHGUARD_SUPABASE_ANON_KEY);
  assert.equal(read.headers.apikey.includes("service_role"), false);
  assert.equal(read.headers.Authorization, `Bearer ${USER.accessToken}`);
});

test("rows returned for another owner are filtered out on read and refused on write", async () => {
  const readFetch = store(() => Response.json([row(), row({ id: "other", owner_id: OTHER.userId })]));
  const listed = await listPasses(USER, { env: ENV, fetchImpl: readFetch, now: NOW });
  assert.equal(listed.ok, true);
  if (!listed.ok) return;
  assert.deepEqual(listed.passes.map((pass) => pass.id), ["11111111-1111-4111-8111-111111111111"]);

  const writeFetch = store(() => Response.json([row({ id: "other", owner_id: OTHER.userId })], { status: 201 }));
  const written = await issuePass(
    USER,
    { maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl: writeFetch, now: NOW },
  );
  assert.equal(failure(written).reason, "write-refused");
});

test("the request names the deployed columns, not the ones that produced 42703/PGRST204", async () => {
  const fetchImpl = store(() => Response.json([]));
  await listPasses(USER, { env: ENV, fetchImpl, now: NOW });
  const select = new URL(fetchImpl.calls[0].url).searchParams.get("select") ?? "";
  assert.match(select, /owner_email_hash/);
  assert.equal(select.includes("owner_email,"), false);
  assert.equal(select.includes("pass_bytes"), false);
  // #1038: the credential is stored on the row but never selected on the dashboard's user-JWT path.
  assert.equal(select.includes("authentication_token"), false);

  const writeFetch = store(() => Response.json([row()], { status: 201 }));
  await issuePass(
    USER,
    { maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl: writeFetch, now: NOW },
  );
  const sent = JSON.parse(writeFetch.calls[0].body ?? "{}") as Record<string, unknown>;
  assert.equal(sent.owner_email_hash, USER.emailHash);
  assert.equal("owner_email" in sent, false);
  assert.equal("pass_bytes" in sent, false);
  assert.equal(JSON.stringify(sent).includes("a@example.com"), false);
  // #1038: every issued pass is minted with a per-pass Wallet web-service token, at or above the 16-char floor.
  assert.equal(typeof sent.authentication_token, "string");
  assert.ok(String(sent.authentication_token).length >= 16);
});
