import assert from "node:assert/strict";
import { test } from "node:test";

import { hashEmail } from "../src/lib/auth.ts";
import {
  PASS_SIGNING_UNAVAILABLE,
  buildPkpass,
  getPass,
  issuePass,
  listPasses,
  messageForPassStoreReason,
  normaliseAmount,
  normalisePayees,
  pkpassReadiness,
  storedPassToRecord,
  toOwnedPass,
} from "../src/lib/passes.ts";

/**
 * The tenant boundary (#607).
 *
 * The row's done-when is that **a second user's pass is absent from the first user's list**, so the fake store here
 * deliberately ignores the `owner_id` query and returns both users' rows. A `listPasses` that trusted the store would
 * fail; the filter inside `listPasses` is what makes the assertion pass. The URL assertion is the first layer, this is
 * the second.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
};

const USER_A = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  accessToken: "token-for-a",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: await hashEmail("a@example.com", ENV.VOUCHGUARD_EMAIL_SALT),
};

const USER_B = {
  userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  accessToken: "token-for-b",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: await hashEmail("b@example.com", ENV.VOUCHGUARD_EMAIL_SALT),
};

const NOW = new Date("2026-12-01T12:00:00.000Z");

function row(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    owner_id: USER_A.userId,
    owner_email_hash: USER_A.emailHash,
    max_per_call_usdc: "0.50",
    max_per_day_usdc: "5.00",
    expires_at: "2027-01-01T00:00:00.000Z",
    payees: ["api.vendor-a.example"],
    created_at: "2026-11-30T00:00:00.000Z",
    revoked_at: null,
    ...overrides,
  };
}

function fakeFetch(rows, { status = 200, insert } = {}) {
  const calls = [];
  const impl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (init.method === "POST") {
      if (status !== 200) return new Response(null, { status });
      const body = typeof insert === "function" ? insert(JSON.parse(init.body)) : [JSON.parse(init.body)];
      return Response.json(body, { status: 201 });
    }
    if (status !== 200) return new Response(null, { status });
    return Response.json(rows);
  };
  impl.calls = calls;
  return impl;
}

test("a second user's pass is absent from the first user's list", async () => {
  // The store ignores the filter on purpose: both users' rows come back.
  const rows = [
    row({ id: "pass-owned-by-a" }),
    row({ id: "pass-owned-by-b", owner_id: USER_B.userId, owner_email_hash: USER_B.emailHash }),
  ];
  const fetchImpl = fakeFetch(rows);
  const result = await listPasses(USER_A, { env: ENV, fetchImpl, now: NOW });

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.passes.map((pass) => pass.id),
    ["pass-owned-by-a"],
  );
  assert.equal(
    result.passes.some((pass) => pass.id === "pass-owned-by-b"),
    false,
    "the other user's pass must not appear",
  );

  // Layer one: the request names the session user and carries that user's token, not the other's.
  const request = new URL(fetchImpl.calls[0].url);
  assert.equal(request.searchParams.get("owner_id"), `eq.${USER_A.userId}`);
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, `Bearer ${USER_A.accessToken}`);
});

test("a store that refuses the session is a named failure, not an empty list", async () => {
  const fetchImpl = fakeFetch([], { status: 403 });
  const result = await listPasses(USER_A, { env: ENV, fetchImpl, now: NOW });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "not-authorised");
  assert.match(messageForPassStoreReason("not-authorised"), /Sign in again/);
});

test("a signed-in user with no passes gets an empty list, not an error", async () => {
  const fetchImpl = fakeFetch([]);
  const result = await listPasses(USER_A, { env: ENV, fetchImpl, now: NOW });
  assert.equal(result.ok, true);
  assert.deepEqual(result.passes, []);
});

test("an expired or revoked row keeps that status in the list", async () => {
  const rows = [
    row({ id: "expired", expires_at: "2026-11-01T00:00:00.000Z" }),
    row({ id: "revoked", revoked_at: "2026-11-20T00:00:00.000Z" }),
    row({ id: "active" }),
  ];
  const fetchImpl = fakeFetch(rows);
  const result = await listPasses(USER_A, { env: ENV, fetchImpl, now: NOW });
  assert.equal(result.ok, true);
  const byId = Object.fromEntries(result.passes.map((pass) => [pass.id, pass.status]));
  assert.deepEqual(byId, { expired: "expired", revoked: "revoked", active: "active" });
});

test("issuing writes the session's owner and only the salted hash of an address", async () => {
  const fetchImpl = fakeFetch([], { insert: (body) => [body] });
  const result = await issuePass(
    USER_A,
    {
      maxPerCallUsdc: "0.50",
      maxPerDayUsdc: "5",
      expiresAt: "2027-01-01",
      payees: "API.Vendor-A.example, api.vendor-a.example",
      // A form cannot be trusted to name an owner; this must be ignored.
      ownerId: USER_B.userId,
      owner_id: USER_B.userId,
    },
    { env: ENV, fetchImpl, now: NOW },
  );

  assert.equal(result.ok, true);
  const [call] = fetchImpl.calls;
  assert.equal(call.init.method, "POST");
  const sent = JSON.parse(call.init.body);
  assert.equal(sent.owner_id, USER_A.userId);
  assert.equal(sent.owner_email_hash, await hashEmail("a@example.com", ENV.VOUCHGUARD_EMAIL_SALT));
  assert.notEqual(sent.owner_email_hash, "a@example.com");
  assert.equal(call.init.body.includes("a@example.com"), false);
  assert.equal(call.init.body.includes(USER_B.userId), false);
  assert.deepEqual(sent.payees, ["api.vendor-a.example"]);
  assert.equal(sent.mandate_serial, null, "the dashboard form names no signed mandate");
  assert.equal(sent.expires_at, "2027-01-01T23:59:59.999Z");
  assert.match(sent.id, /^[0-9a-f-]{36}$/);
  assert.equal(result.pass.status, "active");
});

test("invalid input is refused by name before anything is written", async () => {
  const cases = [
    [{ maxPerCallUsdc: "0", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" }, "invalid-amount"],
    [{ maxPerCallUsdc: "abc", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" }, "invalid-amount"],
    [{ maxPerCallUsdc: "0.5", maxPerDayUsdc: "0", expiresAt: "2027-01-01", payees: "a.example" }, "invalid-amount"],
    [{ maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2020-01-01", payees: "a.example" }, "invalid-expiry"],
    [{ maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "not a date", payees: "a.example" }, "invalid-expiry"],
    [{ maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "" }, "invalid-payees"],
    [{ maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: ["  "] }, "invalid-payees"],
  ];

  for (const [input, reason] of cases) {
    const fetchImpl = fakeFetch([]);
    const result = await issuePass(USER_A, input, { env: ENV, fetchImpl, now: NOW });
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason);
    assert.equal(fetchImpl.calls.length, 0);
  }
});

test("a session with no email hash refuses the write rather than store an address", async () => {
  const fetchImpl = fakeFetch([]);
  const result = await issuePass(
    { ...USER_A, emailHash: null },
    { maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl, now: NOW },
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "email-hash-unavailable");
  assert.match(result.message, /salt/);
  assert.equal(fetchImpl.calls.length, 0);
});

test("a write refused by the store, or echoed for another owner, is not a pass", async () => {
  const refused = fakeFetch([], { status: 403 });
  const denied = await issuePass(
    USER_A,
    { maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl: refused, now: NOW },
  );
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, "not-authorised");

  const echo = fakeFetch([], { insert: () => [row({ id: "someone-else", owner_id: USER_B.userId })] });
  const mismatch = await issuePass(
    USER_A,
    { maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl: echo, now: NOW },
  );
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, "write-refused");
});

test("no signing secrets means a named refusal, not a fabricated pass", async () => {
  const readiness = pkpassReadiness({});
  assert.equal(readiness.ready, false);
  assert.match(readiness.reason, /APPLE_PASS_P12_BASE64/);
  assert.match(readiness.reason, /APPLE_PASS_P12_PASSWORD/);
  assert.match(readiness.reason, /APPLE_PASS_TYPE_ID/);
  assert.match(readiness.reason, /APPLE_TEAM_ID/);
  assert.match(readiness.reason, /The row is real; the card is not/);

  const built = await buildPkpass(row(), { env: {} });
  assert.equal(built.ok, false);
  assert.match(built.reason, /could not be built/);
  assert.match(PASS_SIGNING_UNAVAILABLE, /card could not be built/);
  assert.match(PASS_SIGNING_UNAVAILABLE, /row is real/);
});

test("getPass is owner-scoped and 404s a serial this session cannot see", async () => {
  const rows = [
    row({ id: "mine" }),
    row({ id: "theirs", owner_id: USER_B.userId, owner_email_hash: USER_B.emailHash }),
  ];
  const fetchImpl = fakeFetch(rows);
  const mine = await getPass(USER_A, "mine", { env: ENV, fetchImpl, now: NOW });
  assert.equal(mine.ok, true);
  if (mine.ok) assert.equal(mine.pass.id, "mine");

  const theirs = await getPass(USER_A, "theirs", { env: ENV, fetchImpl, now: NOW });
  assert.equal(theirs.ok, false);
  if (!theirs.ok) assert.equal(theirs.reason, "not-found");
});

test("amounts and payees are normalised, not coerced", () => {
  assert.equal(normaliseAmount("0.50"), "0.50");
  assert.equal(normaliseAmount(5), "5");
  assert.equal(normaliseAmount("0.0000001"), null);
  assert.equal(normaliseAmount("1e3"), null);
  assert.deepEqual(normalisePayees("A.example\nb.example,A.example"), ["a.example", "b.example"]);
  assert.equal(normalisePayees(Array.from({ length: 21 }, (_, i) => `h${i}.example`)), null);
});

const WALLET = {
  userId: "0x9cf6c7eba6546998afa1c1d8a9b124193a7cbe1e",
  accessToken: "",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: null,
  walletAddress: "0x9cf6c7eba6546998afa1c1d8a9b124193a7cbe1e",
};
const WALLET_ENV = { ...ENV, VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY: "service-key-for-test" };

test("a wallet session issues a pass held by the signing wallet, ignoring a posted holder", async () => {
  const fetchImpl = fakeFetch([], { insert: (body) => [body] });
  const result = await issuePass(
    WALLET,
    {
      maxPerCallUsdc: "0.50",
      maxPerDayUsdc: "5",
      expiresAt: "2027-01-01",
      payees: "api.vendor-a.example",
      holderAddress: "0x1111111111111111111111111111111111111111",
    },
    { env: WALLET_ENV, fetchImpl, now: NOW },
  );
  assert.equal(result.ok, true);
  const [call] = fetchImpl.calls;
  const sent = JSON.parse(call.init.body);
  assert.equal(sent.owner_id, null);
  assert.equal(sent.owner_email_hash, null);
  assert.equal(sent.holder_address, WALLET.walletAddress);
  assert.equal(call.init.headers.Authorization, "Bearer service-key-for-test");
  assert.equal(call.init.headers.apikey, "service-key-for-test");
});

test("a wallet session without the service key is refused by name before anything is written", async () => {
  const fetchImpl = fakeFetch([]);
  const result = await issuePass(
    WALLET,
    { maxPerCallUsdc: "0.5", maxPerDayUsdc: "5", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl, now: NOW },
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "wallet-issuing-not-configured");
  assert.equal(fetchImpl.calls.length, 0);
});

/**
 * #937: a row that records a signed mandate must print that mandate's serial on the card.
 * The old card printed the row's UUID, and `paystage.xyz/m/<uuid>` answers "malformed" — a
 * verification link that cannot resolve is worse than no link.
 */
test("a mandate-backed row points its QR at the mandate serial, not the row id", () => {
  const owned = toOwnedPass(row({ id: "row-uuid", mandate_serial: "vch_0123456789abcdefghijkl" }), NOW);
  const record = storedPassToRecord(owned);
  assert.equal(record.serial, "vch_0123456789abcdefghijkl");
  assert.equal(owned.mandateSerial, "vch_0123456789abcdefghijkl");
});

test("a form-issued row keeps the row id and is honestly marked as having no mandate", () => {
  const owned = toOwnedPass(row({ id: "row-uuid", mandate_serial: null }), NOW);
  assert.equal(owned.mandateSerial, null);
  assert.equal(storedPassToRecord(owned).serial, "row-uuid");
});

test("a stored pass reads agent_label with YOUR AGENT as the fallback and keeps its payees", () => {
  const base = {
    id: "11111111-1111-4111-8111-111111111111",
    maxPerCallUsdc: "0.50",
    maxPerDayUsdc: "5.00",
    expiresAt: "2027-01-01T00:00:00.000Z",
    payees: ["api.vendor-a.example", "api.vendor-b.example", "api.vendor-c.example"],
    createdAt: "2026-12-11T00:00:00.000Z",
    revokedAt: null,
    status: "active",
  };
  const unlabelled = storedPassToRecord(base);
  assert.equal(unlabelled.agentLabel, "YOUR AGENT");
  assert.equal(unlabelled.agent, "YOUR AGENT");
  assert.deepEqual(unlabelled.payees, base.payees);

  const labelled = storedPassToRecord({ ...base, agentLabel: "research-bot-01" });
  assert.equal(labelled.agentLabel, "research-bot-01");
  assert.equal(labelled.agent, "research-bot-01");
});

test("the Worker bundles every vault pass asset, not just the old five", async () => {
  const { PASS_ASSETS_BASE64 } = await import("../src/lib/pass-assets.generated.ts");
  const expected = [
    "icon", "icon2x", "icon3x",
    "logo", "logo2x",
    "strip", "strip2x",
    "background", "background2x", "background3x",
  ];
  for (const key of expected) {
    assert.equal(typeof PASS_ASSETS_BASE64[key], "string", `missing generated asset ${key}`);
    assert.ok(PASS_ASSETS_BASE64[key].length > 20, `${key} is too short to be a PNG`);
    assert.equal(Buffer.from(PASS_ASSETS_BASE64[key], "base64").subarray(0, 4).toString("hex"), "89504e47");
  }
});
