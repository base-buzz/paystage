import assert from "node:assert/strict";
import { test } from "node:test";

import type { Session } from "../src/lib/auth.ts";
import {
  issuePass,
  listPasses,
  revokePass,
  setPassCap,
  type PassRow,
} from "../src/lib/passes.ts";
import { computePassUsage } from "../src/lib/settlements.ts";

/**
 * #1079 at the store level: the envelope's fields are written, a cap change is visible on the next read,
 * and a revoke flips the state the evaluator later consults.
 *
 * The fake is a small PostgREST: it keeps one row and applies the PATCH/POST bodies it receives, so the
 * assertions are about the request the app sends and the read that follows, not about a mock's mood.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
};

const USER: Session = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  accessToken: "user-access-token",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: "hash",
};

const NOW = new Date("2026-12-13T12:00:00.000Z");

function row(overrides: Partial<PassRow> = {}): PassRow {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    owner_id: USER.userId,
    owner_email_hash: "hash",
    max_per_call_usdc: "5.00",
    max_per_day_usdc: "10.00",
    max_total_usdc: "50.00",
    expires_at: "2027-01-12T23:59:59.999Z",
    payees: ["0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae"],
    allowed_networks: ["eip155:8453"],
    mandate_serial: null,
    created_at: "2026-12-13T00:00:00.000Z",
    revoked_at: null,
    ...overrides,
  };
}

interface Call {
  method: string;
  url: string;
  body: string | null;
}

function store(seed: PassRow) {
  let current = { ...seed };
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? init.body : null;
    calls.push({ method, url, body });
    if (method === "GET") return Response.json([current]);
    if (method === "PATCH") {
      const patch = JSON.parse(body ?? "{}") as Record<string, unknown>;
      current = { ...current, ...patch } as PassRow;
      return Response.json([current]);
    }
    if (method === "POST") {
      current = JSON.parse(body ?? "{}") as PassRow;
      return Response.json([current]);
    }
    return new Response("{}", { status: 400 });
  }) as typeof fetch;
  return { fetchImpl: impl, calls, current: () => current };
}

test("issuing the operator envelope writes the total cap, the networks and the named payees", async () => {
  const fake = store(row());
  const result = await issuePass(
    USER,
    {
      maxPerCallUsdc: "5.00",
      maxPerDayUsdc: "10.00",
      maxTotalUsdc: "50.00",
      expiresAt: "2027-01-12",
      payees:
        "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE\n0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
      allowedNetworks: "eip155:8453",
    },
    { env: ENV, fetchImpl: fake.fetchImpl, now: NOW },
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.pass.maxTotalUsdc, "50.00");
  assert.deepEqual(result.pass.allowedNetworks, ["eip155:8453"]);
  assert.equal(result.pass.payees.length, 2);
  const body = JSON.parse(fake.calls.at(-1)?.body ?? "{}");
  assert.equal(body.max_total_usdc, "50.00");
  assert.deepEqual(body.allowed_networks, ["eip155:8453"]);
});

test("lowering the cap changes the headroom on the next read", async () => {
  const fake = store(row({ max_total_usdc: "50.00", max_per_day_usdc: "100.00" }));
  const settlements = {
    available: true as const,
    rows: [
      {
        id: "a",
        amountUsdc: "10.000000",
        settledAt: "2026-12-13T09:00:00.000Z",
        payTo: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
        network: "eip155:8453",
      },
    ],
    source: "public.events",
    limitation: "by payee",
  };

  const before = await listPasses(USER, { env: ENV, fetchImpl: fake.fetchImpl, now: NOW });
  assert.equal(before.ok, true);
  if (!before.ok) return;
  const beforeUsage = computePassUsage(before.passes[0]!, settlements, NOW);
  assert.equal(beforeUsage.totalRemainingUsdc, "40.00");

  const lowered = await setPassCap(USER, before.passes[0]!.id, "15.00", {
    env: ENV,
    fetchImpl: fake.fetchImpl,
    now: NOW,
  });
  assert.equal(lowered.ok, true);
  assert.equal(JSON.parse(fake.calls.at(-1)?.body ?? "{}").max_total_usdc, "15.00");

  // The next read is a fresh GET: no cache between the write and the read.
  const after = await listPasses(USER, { env: ENV, fetchImpl: fake.fetchImpl, now: NOW });
  assert.equal(after.ok, true);
  if (!after.ok) return;
  assert.equal(after.passes[0]!.maxTotalUsdc, "15.00");
  const afterUsage = computePassUsage(after.passes[0]!, settlements, NOW);
  assert.equal(afterUsage.totalRemainingUsdc, "5.00");
  assert.equal(afterUsage.headroomUsdc, "5.00");
  assert.notEqual(beforeUsage.headroomUsdc, afterUsage.headroomUsdc);
});

test("revoking writes revoked_at and the next read reports revoked", async () => {
  const fake = store(row());
  const revoked = await revokePass(USER, row().id, { env: ENV, fetchImpl: fake.fetchImpl, now: NOW });
  assert.equal(revoked.ok, true);
  assert.equal(JSON.parse(fake.calls.at(-1)?.body ?? "{}").revoked_at, NOW.toISOString());

  const after = await listPasses(USER, { env: ENV, fetchImpl: fake.fetchImpl, now: NOW });
  assert.equal(after.ok, true);
  if (!after.ok) return;
  assert.equal(after.passes[0]!.status, "revoked");
  assert.equal(after.passes[0]!.revokedAt, NOW.toISOString());
});

test("a project without the #1079 columns still lists passes, with no invented cap", async () => {
  let reads = 0;
  const legacy = {
    id: row().id,
    owner_id: USER.userId,
    owner_email_hash: "hash",
    max_per_call_usdc: "5.00",
    max_per_day_usdc: "10.00",
    expires_at: "2027-01-12T23:59:59.999Z",
    payees: ["0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae"],
    created_at: "2026-12-13T00:00:00.000Z",
    revoked_at: null,
  };
  const fetchImpl = (async () => {
    reads += 1;
    if (reads === 1) {
      return Response.json(
        { code: "42703", message: "column vouchguard_passes.max_total_usdc does not exist" },
        { status: 400, headers: { "content-type": "application/json" } },
      );
    }
    return Response.json([legacy]);
  }) as typeof fetch;

  const result = await listPasses(USER, { env: ENV, fetchImpl, now: NOW });
  assert.equal(reads, 2);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.passes[0]!.maxTotalUsdc, null);
  assert.deepEqual(result.passes[0]!.allowedNetworks, []);
});
