import assert from "node:assert/strict";
import { test } from "node:test";

import type { Session } from "../src/lib/auth.ts";
import {
  NO_EVM_PAYEE_REASON,
  computePassUsage,
  readPassSettlements,
  settlementsQuery,
  type SettlementRow,
} from "../src/lib/settlements.ts";

/**
 * #1079: spend, settled calls and headroom are recomputed from settlements on the server.
 *
 * The tests drive the pure computation and the PostgREST read seam. The read query is asserted to name
 * the source it actually uses (`public.events` by payee) and never a `mandate_serial` column this base
 * does not have — the "do not invent a join" requirement.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
};

const SESSION: Session = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  accessToken: "user-access-token",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: "hash",
};

const NOW = new Date("2026-12-13T12:00:00.000Z");

const PASS = {
  maxPerCallUsdc: "5.00",
  maxPerDayUsdc: "10.00",
  maxTotalUsdc: "50.00",
  expiresAt: "2027-01-12T23:59:59.999Z",
  payees: ["0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae"],
  allowedNetworks: ["eip155:8453"],
  createdAt: "2026-12-10T00:00:00.000Z",
};

function settled(overrides: Partial<SettlementRow> = {}): SettlementRow {
  return {
    id: "evt-1",
    amountUsdc: "5.000000",
    settledAt: "2026-12-13T09:00:00.000Z",
    payTo: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
    network: "eip155:8453",
    ...overrides,
  };
}

function read(rows: SettlementRow[]) {
  return { available: true as const, rows, source: "public.events", limitation: "by payee" };
}

test("spend total, settled-call count and both remaining windows are computed from settlements", () => {
  const usage = computePassUsage(PASS, read([
    settled({ id: "a", amountUsdc: "5.00", settledAt: "2026-12-13T09:00:00.000Z" }),
    settled({ id: "b", amountUsdc: "3.00", settledAt: "2026-12-13T06:00:00.000Z" }),
    // Before today's UTC day: counts toward the lifetime total and the call count, not the daily window.
    settled({ id: "c", amountUsdc: "2.00", settledAt: "2026-12-12T06:00:00.000Z" }),
  ]), NOW);

  assert.equal(usage.available, true);
  assert.equal(usage.spentTotalUsdc, "10.00");
  assert.equal(usage.spent24hUsdc, "8.00");
  assert.equal(usage.settledCalls, 3);
  assert.equal(usage.totalRemainingUsdc, "40.00");
  assert.equal(usage.dailyRemainingUsdc, "2.00");
  // Headroom is the tighter of the two: one more call may settle $2.00 today.
  assert.equal(usage.headroomUsdc, "2.00");
});

test("the daily window is the fixed UTC day the guard enforces, not a rolling 24 hours", () => {
  // NOW is 12:00 UTC. A settlement at 23:30 the previous UTC day is only 12.5 hours old — inside a
  // rolling 24h window — but the guard has already renewed it at 00:00 UTC, so the dashboard must not
  // count it in today's spend either.
  const usage = computePassUsage(PASS, read([
    settled({ id: "prev-evening", amountUsdc: "3.00", settledAt: "2026-12-12T23:30:00.000Z" }),
    settled({ id: "just-after-midnight", amountUsdc: "2.00", settledAt: "2026-12-13T00:00:00.000Z" }),
    settled({ id: "before-noon", amountUsdc: "1.00", settledAt: "2026-12-13T11:59:59.000Z" }),
  ]), NOW);

  assert.equal(usage.spentTotalUsdc, "6.00");
  assert.equal(usage.spent24hUsdc, "3.00");
  assert.equal(usage.dailyRemainingUsdc, "7.00");
  assert.equal(usage.totalRemainingUsdc, "44.00");
  assert.equal(usage.headroomUsdc, "7.00");

  // One second before the next UTC midnight the same rows still count, and at midnight the window renews.
  const beforeMidnight = computePassUsage(PASS, read([
    settled({ id: "today", amountUsdc: "4.00", settledAt: "2026-12-13T23:59:59.000Z" }),
  ]), new Date("2026-12-13T23:59:59.999Z"));
  assert.equal(beforeMidnight.spent24hUsdc, "4.00");

  const afterMidnight = computePassUsage(PASS, read([
    settled({ id: "today", amountUsdc: "4.00", settledAt: "2026-12-13T23:59:59.000Z" }),
  ]), new Date("2026-12-14T00:00:00.000Z"));
  assert.equal(afterMidnight.spent24hUsdc, "0.00");
  assert.equal(afterMidnight.spentTotalUsdc, "4.00");
  assert.equal(afterMidnight.dailyRemainingUsdc, "10.00");
});

test("lowering the cap changes the headroom on the next read", () => {
  const rows = [settled({ amountUsdc: "10.00" })];
  const before = computePassUsage(PASS, read(rows), NOW);
  const after = computePassUsage({ ...PASS, maxTotalUsdc: "15.00" }, read(rows), NOW);

  assert.equal(before.totalRemainingUsdc, "40.00");
  assert.equal(before.headroomUsdc, "0.00"); // the 24h window ($10 cap, $10 spent) is already the tighter limit
  // Use a daily cap that leaves room so the lifetime cap is the binding one.
  const roomy = computePassUsage({ ...PASS, maxPerDayUsdc: "100.00" }, read(rows), NOW);
  const lowered = computePassUsage({ ...PASS, maxPerDayUsdc: "100.00", maxTotalUsdc: "15.00" }, read(rows), NOW);
  assert.equal(roomy.totalRemainingUsdc, "40.00");
  assert.equal(roomy.headroomUsdc, "40.00");
  assert.equal(lowered.totalRemainingUsdc, "5.00");
  assert.equal(lowered.headroomUsdc, "5.00");
  assert.notEqual(roomy.headroomUsdc, lowered.headroomUsdc);
});

test("a settled amount is never clamped by a client or by the cap", () => {
  // If the page did arithmetic from the caps, $99 spent would have become $50. It must not.
  const usage = computePassUsage(PASS, read([settled({ amountUsdc: "99.00" })]), NOW);
  assert.equal(usage.spentTotalUsdc, "99.00");
  assert.equal(usage.settledCalls, 1);
  assert.equal(usage.totalRemainingUsdc, "0.00");
  assert.equal(usage.headroomUsdc, "0.00");
});

test("a pass with no EVM payee says spend is not attributable instead of showing zero", () => {
  const usage = computePassUsage(
    { ...PASS, payees: ["api.vendor-a.example"] },
    { available: false, reason: NO_EVM_PAYEE_REASON, source: "public.events", limitation: "by payee" },
    NOW,
  );
  assert.equal(usage.available, false);
  assert.equal(usage.spentTotalUsdc, null);
  assert.equal(usage.headroomUsdc, null);
  assert.match(String(usage.reason), /no EVM payee/);
});

test("the events query names the payee source and never a mandate_serial column", () => {
  const query = settlementsQuery(["0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae"], PASS.createdAt);
  assert.match(query, /decision=eq\.settled/);
  assert.match(query, /network=eq\.eip155:8453/);
  assert.match(query, /pay_to\.ilike/);
  assert.match(query, /ts=gte/);
  assert.doesNotMatch(query, /mandate_serial/);
});

test("the read sends the settlement query and maps exact decimal strings", async () => {
  let seenUrl = "";
  const fetchImpl = (async (input: RequestInfo | URL) => {
    seenUrl = String(input);
    return Response.json([
      { id: "a", amount_usdc: "5.000000", ts: "2026-12-13T09:00:00.000Z", pay_to: "0x1b22", network: "eip155:8453" },
      { id: "b", amount_usdc: "0.500000", ts: "2026-12-13T10:00:00.000Z", pay_to: "0x1b22", network: "eip155:8453" },
    ]);
  }) as typeof fetch;

  const read = await readPassSettlements(SESSION, PASS, { env: ENV, fetchImpl });
  assert.equal(read.available, true);
  if (read.available) {
    assert.equal(read.rows.length, 2);
    assert.equal(read.rows[0]?.amountUsdc, "5.000000");
    assert.match(read.source, /public\.events/);
  }
  assert.match(seenUrl, /\/rest\/v1\/events\?/);
  assert.match(seenUrl, /pay_to\.ilike/);
  assert.doesNotMatch(seenUrl, /mandate_serial/);

  const usage = computePassUsage(PASS, read, NOW);
  assert.equal(usage.spentTotalUsdc, "5.50");
  assert.equal(usage.settledCalls, 2);
});

test("a failed read is not a zero", async () => {
  const fetchImpl = (async () => new Response("{}", { status: 500 })) as typeof fetch;
  const read = await readPassSettlements(SESSION, PASS, { env: ENV, fetchImpl });
  assert.equal(read.available, false);
  const usage = computePassUsage(PASS, read, NOW);
  assert.equal(usage.spentTotalUsdc, null);
  assert.equal(usage.settledCalls, 0);
  assert.match(String(usage.reason), /500/);
});
