import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { Session } from "../src/lib/auth.ts";
import { hashEmail } from "../src/lib/auth.ts";
import { buildPkpass, getPass, updatePass, type PassLimitsInput, type UpdateResult } from "../src/lib/passes.ts";

/**
 * Editing an active pass (#1307).
 *
 * The done-when is: an owner can change limits/expiry/payees of an active pass and the next `.pkpass` carries the new
 * values; the update cannot un-revoke a revoked row; another owner's pass cannot be changed. Every test drives the
 * real `updatePass` against a fake PostgREST so the URL filters, the PATCH body and the response checks are the thing
 * under test, not a helper.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
};

const NOW = new Date("2026-12-15T12:00:00.000Z");
const PASS_ID = "11111111-1111-4111-8111-111111111111";

const USER_A: Session = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  accessToken: "token-for-a",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: await hashEmail("a@example.com", ENV.VOUCHGUARD_EMAIL_SALT),
};

const USER_B: Session = {
  userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  accessToken: "token-for-b",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: await hashEmail("b@example.com", ENV.VOUCHGUARD_EMAIL_SALT),
};

const WALLET: Session = {
  userId: "0x9cf6c7eba6546998afa1c1d8a9b124193a7cbe1e",
  accessToken: "",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: null,
  walletAddress: "0x9cf6c7eba6546998afa1c1d8a9b124193a7cbe1e",
};

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: PASS_ID,
    owner_id: USER_A.userId,
    owner_email_hash: USER_A.emailHash,
    max_per_call_usdc: "0.50",
    max_per_day_usdc: "5.00",
    expires_at: "2027-01-01T00:00:00.000Z",
    payees: ["api.vendor-a.example"],
    created_at: "2026-12-01T00:00:00.000Z",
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
  rows: ReturnType<typeof row>[],
  options: { patch?: (call: { url: URL; headers: Record<string, string>; body: string | null }) => Response } = {},
): ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) & { calls: SeenCall[] } {
  const calls: SeenCall[] = [];
  const impl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = typeof init.body === "string" ? init.body : null;
    calls.push({ url: String(input), method, headers, body });
    if (method === "PATCH") {
      if (options.patch) return options.patch({ url, headers, body });
      const idFilter = url.searchParams.get("id") ?? "";
      const id = idFilter.startsWith("eq.") ? idFilter.slice(3) : "";
      const candidate = rows.find((entry) => entry.id === id);
      if (!candidate) return Response.json([]);
      Object.assign(candidate, JSON.parse(body ?? "{}"));
      return Response.json([candidate]);
    }
    return Response.json(rows);
  };
  return Object.assign(impl, { calls });
}

function failure(result: UpdateResult) {
  assert.equal(result.ok, false);
  return result as Extract<UpdateResult, { ok: false }>;
}

const EDIT = {
  maxPerCallUsdc: "0.75",
  maxPerDayUsdc: "10.00",
  expiresAt: "2027-02-15",
  payees: "API.Vendor-B.example, api.vendor-b.example",
};

test("invalid edit input is refused by name before any store call", async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ ...EDIT, maxPerCallUsdc: "0" }, "invalid-amount"],
    [{ ...EDIT, maxPerCallUsdc: "abc" }, "invalid-amount"],
    [{ ...EDIT, maxPerDayUsdc: "0" }, "invalid-amount"],
    [{ ...EDIT, expiresAt: "2020-01-01" }, "invalid-expiry"],
    [{ ...EDIT, expiresAt: "not a date" }, "invalid-expiry"],
    [{ ...EDIT, payees: "" }, "invalid-payees"],
    [{ ...EDIT, payees: ["  "] }, "invalid-payees"],
  ];

  for (const [input, reason] of cases) {
    const fetchImpl = store([row()]);
    const result = await updatePass(USER_A, PASS_ID, input as unknown as PassLimitsInput, { env: ENV, fetchImpl, now: NOW });
    assert.equal(failure(result).reason, reason);
    assert.equal(fetchImpl.calls.length, 0, `${reason} must not touch the store`);
  }
});

test("an owner edits only the four fields, scoped to owner and active row", async () => {
  const fetchImpl = store([row()]);
  const result = await updatePass(
    USER_A,
    PASS_ID,
    {
      ...EDIT,
      // A form cannot choose the owner or resurrect a revoked row; these must be ignored.
      owner_id: USER_B.userId,
      ownerId: USER_B.userId,
      revoked_at: null,
      owner_email_hash: USER_B.emailHash,
    } as unknown as PassLimitsInput,
    { env: ENV, fetchImpl, now: NOW },
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.pass.maxPerCallUsdc, "0.75");
  assert.equal(result.pass.maxPerDayUsdc, "10.00");
  assert.equal(result.pass.expiresAt, "2027-02-15T23:59:59.999Z");
  assert.deepEqual(result.pass.payees, ["api.vendor-b.example"]);

  const patchCall = fetchImpl.calls.find((call) => call.method === "PATCH");
  assert.ok(patchCall, "the update must be a PATCH");
  assert.equal(new URL(patchCall.url).pathname, "/rest/v1/vouchguard_passes");
  const params = new URL(patchCall.url).searchParams;
  assert.equal(params.get("id"), `eq.${PASS_ID}`);
  assert.equal(params.get("owner_id"), `eq.${USER_A.userId}`);
  assert.equal(params.get("revoked_at"), "is.null");
  assert.equal(params.get("expires_at"), `gt.${NOW.toISOString()}`);
  assert.equal(patchCall.headers.Authorization, `Bearer ${USER_A.accessToken}`);
  assert.equal(patchCall.headers.apikey, ENV.VOUCHGUARD_SUPABASE_ANON_KEY);

  const sent = JSON.parse(patchCall.body ?? "{}") as Record<string, unknown>;
  assert.deepEqual(Object.keys(sent).sort(), [
    "expires_at",
    "max_per_call_usdc",
    "max_per_day_usdc",
    "payees",
  ]);
  assert.equal("owner_id" in sent, false);
  assert.equal("revoked_at" in sent, false);
  assert.equal("owner_email_hash" in sent, false);
  assert.equal(sent.max_per_call_usdc, "0.75");
  assert.equal(sent.max_per_day_usdc, "10.00");
  assert.equal(sent.expires_at, "2027-02-15T23:59:59.999Z");
  assert.deepEqual(sent.payees, ["api.vendor-b.example"]);
});

test("another owner's pass cannot be changed, and a cross-owner echo is refused", async () => {
  const fetchImpl = store([row({ owner_id: USER_B.userId, owner_email_hash: USER_B.emailHash })]);
  const theirs = await updatePass(USER_A, PASS_ID, EDIT, { env: ENV, fetchImpl, now: NOW });
  assert.equal(failure(theirs).reason, "not-found");
  assert.equal(fetchImpl.calls.some((call) => call.method === "PATCH"), false);

  // A store that ignored the owner filter and echoed USER_B's row must not be reported as a successful edit.
  const echo = store([row()], {
    patch: () => Response.json([row({ owner_id: USER_B.userId, owner_email_hash: USER_B.emailHash })]),
  });
  const mismatch = await updatePass(USER_A, PASS_ID, EDIT, { env: ENV, fetchImpl: echo, now: NOW });
  assert.equal(failure(mismatch).reason, "edit-refused");
});

test("a revoked row is refused and never receives a PATCH", async () => {
  const fetchImpl = store([row({ revoked_at: "2026-12-10T00:00:00.000Z" })]);
  const result = await updatePass(USER_A, PASS_ID, EDIT, { env: ENV, fetchImpl, now: NOW });
  const refused = failure(result);
  assert.equal(refused.reason, "pass-revoked");
  assert.match(refused.message, /terminal/);
  assert.equal(fetchImpl.calls.some((call) => call.method === "PATCH"), false);
});

test("an expired row is refused and never receives a PATCH", async () => {
  const fetchImpl = store([row({ expires_at: "2026-12-01T00:00:00.000Z" })]);
  const result = await updatePass(USER_A, PASS_ID, EDIT, { env: ENV, fetchImpl, now: NOW });
  assert.equal(failure(result).reason, "pass-expired");
  assert.equal(fetchImpl.calls.some((call) => call.method === "PATCH"), false);
});

test("a row revoked between read and PATCH is refused by the filters and the echo", async () => {
  const concurrent = store([row()], { patch: () => Response.json([]) });
  const zeroRows = await updatePass(USER_A, PASS_ID, EDIT, { env: ENV, fetchImpl: concurrent, now: NOW });
  assert.equal(failure(zeroRows).reason, "pass-not-active");

  const revokedEcho = store([row()], {
    patch: () => Response.json([row({ revoked_at: "2026-12-15T12:00:01.000Z" })]),
  });
  const echoed = await updatePass(USER_A, PASS_ID, EDIT, { env: ENV, fetchImpl: revokedEcho, now: NOW });
  assert.equal(failure(echoed).reason, "pass-revoked");
});

test("a wallet session is refused before touching the store", async () => {
  const fetchImpl = store([row()]);
  const result = await updatePass(WALLET, PASS_ID, EDIT, { env: ENV, fetchImpl, now: NOW });
  assert.equal(failure(result).reason, "not-authorised");
  assert.equal(fetchImpl.calls.length, 0);
});

test("the next .pkpass download carries the updated limits and expiry", async () => {
  const FIXTURE_P12 = Buffer.from(
    readFileSync(join(import.meta.dirname, "fixtures", "pass-signing-test.p12.b64"), "utf8").replace(/\s+/g, ""),
    "base64",
  );
  const SIGNING_ENV = {
    ...ENV,
    APPLE_PASS_P12_BASE64: FIXTURE_P12.toString("base64"),
    APPLE_PASS_P12_PASSWORD: "fixture-pass",
    APPLE_PASS_TYPE_ID: "pass.app.vouchguard",
    APPLE_TEAM_ID: "ZRQ9JYR5S2",
  };

  const rows = [row()];
  const fetchImpl = store(rows);
  const updated = await updatePass(USER_A, PASS_ID, EDIT, { env: ENV, fetchImpl, now: NOW });
  assert.equal(updated.ok, true);

  // The download route reuses getPass then buildPkpass; drive those same two calls after the edit.
  const stored = await getPass(USER_A, PASS_ID, { env: ENV, fetchImpl, now: NOW });
  assert.equal(stored.ok, true);
  if (!stored.ok) return;
  const built = await buildPkpass(stored.pass, { env: SIGNING_ENV });
  assert.equal(built.ok, true);
  if (!built.ok) return;

  const { readZipEntry } = await import("@paystage/pass");
  const passJson = JSON.parse(readZipEntry(built.bytes, "pass.json").toString("utf8")) as {
    expirationDate?: string;
    storeCard?: { primaryFields?: { key: string; value: string }[]; secondaryFields?: { key: string; value: string }[] };
  };
  assert.equal(passJson.expirationDate, "2027-02-15T23:59:59.999Z");
  const fields = [...(passJson.storeCard?.primaryFields ?? []), ...(passJson.storeCard?.secondaryFields ?? [])];
  const byKey = Object.fromEntries(fields.map((field) => [field.key, field.value]));
  assert.equal(byKey.remaining, "$10.00");
  assert.equal(byKey.per_payment, "$0.75");
  assert.equal(byKey.expires, "15 Feb 2027");
});
