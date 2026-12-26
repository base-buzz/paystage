import assert from "node:assert/strict";
import { test } from "node:test";

import { hashEmail } from "../src/lib/auth.ts";
import {
  NO_MANDATE_SERIAL,
  issuePass,
  normaliseMandateSerial,
  normaliseNetworks,
  normaliseOptionalAmount,
} from "../src/lib/passes.ts";
import { getPassArtifact } from "../src/lib/pass-artifacts.ts";
import {
  NO_CHARGES_SENTENCE,
  readPassLedger,
  summariseLimitRespected,
} from "../src/lib/pass-ledger.ts";

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY: "service-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
  VOUCHGUARD_API_BASE: "https://api.paystage.test",
};
const USER = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  accessToken: "token-for-a",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: await hashEmail("a@example.com", ENV.VOUCHGUARD_EMAIL_SALT),
};
const NOW = new Date("2026-12-01T12:00:00.000Z");
const MANDATE = "vch_0123456789abcdefghij_KL";

function passRow(overrides = {}) {
  return {
    id: "pass-1",
    owner_id: USER.userId,
    owner_email: USER.emailHash,
    max_per_call_usdc: "0.50",
    max_per_day_usdc: "5.00",
    max_total_usdc: null,
    expires_at: "2027-01-01T00:00:00.000Z",
    payees: ["api.vendor-a.example"],
    allowed_networks: [],
    mandate_serial: NO_MANDATE_SERIAL,
    created_at: "2026-11-30T00:00:00.000Z",
    revoked_at: null,
    pass_bytes: null,
    ...overrides,
  };
}

test("a new pass records no mandate as null, and a mandate serial is validated", async () => {
  assert.equal(normaliseMandateSerial(undefined), NO_MANDATE_SERIAL);
  assert.equal(normaliseMandateSerial(MANDATE), MANDATE);
  assert.equal(normaliseMandateSerial("vch-ABC"), null, "a short code is not a capability");
  assert.equal(normaliseMandateSerial("not-a-serial"), null);
  assert.deepEqual(normaliseNetworks("eip155:8453, eip155:8453"), ["eip155:8453"]);
  assert.equal(normaliseNetworks("chain-1"), null);
  assert.deepEqual(normaliseOptionalAmount(""), { ok: true, value: null });
  assert.deepEqual(normaliseOptionalAmount("1.00"), { ok: true, value: "1.00" });

  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const body = JSON.parse(init.body ?? "{}");
    return Response.json([{ ...passRow(), ...body }], { status: 201 });
  };
  const issued = await issuePass(
    USER,
    {
      maxPerCallUsdc: "0.50",
      maxPerDayUsdc: "5.00",
      expiresAt: "2027-01-01",
      payees: "a.example",
      mandateSerial: MANDATE,
      allowedNetworks: "eip155:8453",
    },
    { env: ENV, fetchImpl, now: NOW },
  );
  assert.equal(issued.ok, true);
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.mandate_serial, MANDATE);
  assert.deepEqual(sent.allowed_networks, ["eip155:8453"]);
  assert.equal(issued.pass.mandateSerial, MANDATE);

  const defaulted = await issuePass(
    USER,
    { maxPerCallUsdc: "0.50", maxPerDayUsdc: "5.00", expiresAt: "2027-01-01", payees: "a.example" },
    { env: ENV, fetchImpl, now: NOW },
  );
  assert.equal(defaulted.ok, true);
  // Main's #937 migration records no mandate as NULL; the explicit marker is only accepted on read.
  assert.equal(JSON.parse(calls[1].init.body).mandate_serial, null);

  let refusedCalls = 0;
  const bad = await issuePass(
    USER,
    { maxPerCallUsdc: "0.50", maxPerDayUsdc: "5.00", expiresAt: "2027-01-01", payees: "a.example", mandateSerial: "vch-ABC" },
    { env: ENV, fetchImpl: async () => { refusedCalls += 1; return Response.json([]); }, now: NOW },
  );
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, "invalid-mandate-serial");
  assert.equal(refusedCalls, 0);
});

test("a hosted mandates.state = revoked makes the next pass fetch return voided=1", async () => {
  const calls = [];
  const fetchImpl = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/rest/v1/vouchguard_passes")) {
      return Response.json([passRow({ mandate_serial: MANDATE })]);
    }
    if (url.includes(`/v1/mandate/${MANDATE}`)) {
      return Response.json({
        serial: MANDATE,
        status: "revoked",
        scope: { per_payment: "0.50", window_amount: "5.00", window_seconds: 86400, expires_at: "2027-01-01T00:00:00.000Z" },
        principal: { display: "Northwind Ltd", assertion: "self" },
        verdict_for_seller: "do_not_trust",
        as_of: NOW.toISOString(),
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const result = await getPassArtifact("pass-1", { env: ENV, fetchImpl, now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.artifact.voided, 1);
  assert.equal(result.artifact.mandateStatus, "revoked");
  assert.equal(result.artifact.status, "revoked");
  assert.equal(result.artifact.mandateSerial, MANDATE);
  assert.equal(calls.some((url) => url.includes(`/v1/mandate/${MANDATE}`)), true);
});

test("a pass with no mandate is unaffected and does not fetch a mandate", async () => {
  const calls = [];
  const fetchImpl = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/rest/v1/vouchguard_passes")) {
      return Response.json([passRow({ mandate_serial: NO_MANDATE_SERIAL })]);
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const result = await getPassArtifact("pass-1", { env: ENV, fetchImpl, now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.artifact.voided, 0);
  assert.equal(result.artifact.mandateSerial, null);
  assert.equal(result.artifact.mandateStatus, null);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /select=/);
  assert.equal(calls[0].includes("pass_bytes"), false, "the artifact query reads only deployed columns");
});

test("an active linked mandate leaves the pass unvoided, and a revoked pass rows voids it", async () => {
  const activeFetch = async (input) => {
    const url = String(input);
    if (url.includes("/rest/v1/vouchguard_passes")) return Response.json([passRow({ mandate_serial: MANDATE })]);
    return Response.json({ serial: MANDATE, status: "active" });
  };
  const active = await getPassArtifact("pass-1", { env: ENV, fetchImpl: activeFetch, now: NOW });
  assert.equal(active.ok, true);
  assert.equal(active.artifact.voided, 0);

  const revokedFetch = async (input) => {
    const url = String(input);
    if (url.includes("/rest/v1/vouchguard_passes")) {
      return Response.json([passRow({ mandate_serial: NO_MANDATE_SERIAL, revoked_at: "2026-11-30T10:00:00.000Z" })]);
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const revoked = await getPassArtifact("pass-1", { env: ENV, fetchImpl: revokedFetch, now: NOW });
  assert.equal(revoked.ok, true);
  assert.equal(revoked.artifact.voided, 1);
  assert.equal(revoked.artifact.status, "revoked");
});

test("limit respected: four allowed charges at remaining $0.00, fifth refused by window, $0.50 single refused by per-call", () => {
  const pass = { id: "pass-1", maxPerCallUsdc: "0.25", maxPerDayUsdc: "1.00" };
  const at = (minute) => new Date(Date.UTC(2026, 11, 1, 12, minute, 0)).toISOString();
  const entries = [
    { passId: "pass-1", at: at(1), amountAtomic: "250000", outcome: "allowed", payee: "api.vendor-a.example", requestId: "req-1", quote: { amountAtomic: "250000", payee: "api.vendor-a.example", resource: "https://api.vendor-a.example/data", network: "eip155:8453" } },
    { passId: "pass-1", at: at(2), amountAtomic: "250000", outcome: "allowed", payee: "api.vendor-a.example", requestId: "req-2" },
    { passId: "pass-1", at: at(3), amountAtomic: "250000", outcome: "allowed", payee: "api.vendor-a.example", requestId: "req-3" },
    { passId: "pass-1", at: at(4), amountAtomic: "250000", outcome: "allowed", payee: "api.vendor-a.example", requestId: "req-4" },
    { passId: "pass-1", at: at(5), amountAtomic: "250000", outcome: "refused", payee: "api.vendor-a.example", rule: "pass.per_day_cap", requestId: "req-5" },
    { passId: "pass-1", at: at(6), amountAtomic: "500000", outcome: "refused", payee: "api.vendor-a.example", rule: "pass.per_call_cap", requestId: "req-6", quote: { amountAtomic: "500000", payee: "api.vendor-a.example", resource: "https://api.vendor-a.example/data", network: "eip155:8453" } },
  ];
  const summary = summariseLimitRespected(pass, entries, new Date(at(10)), 6);
  assert.equal(summary.charges.length, 4);
  assert.equal(summary.windowTotalUsdc, "1.00");
  assert.equal(summary.perDayCapUsdc, "1.00");
  assert.equal(summary.remainingHeadroomUsdc, "0.00");
  assert.match(summary.sentence, /remaining \$0\.00/);
  assert.equal(summary.noChargesRecorded, false);
  assert.deepEqual(summary.refusals.map((row) => row.rule), ["pass.per_day_cap", "pass.per_call_cap"]);
  assert.equal(summary.charges[0].requestId, "req-1");
  // #1904: the 402 quote stays on the charge and on the refusal.
  assert.equal(summary.charges[0].quote?.amountAtomic, "250000");
  assert.equal(summary.charges[0].quote?.resource, "https://api.vendor-a.example/data");
  assert.equal(summary.refusals[1].quote?.amountAtomic, "500000");
});

test("limit respected: the window is the fixed UTC day, so a charge before midnight is not in today's headroom", () => {
  // Read at 00:30 UTC on 2 December. A charge at 23:30 on 1 December is one hour old, inside a rolling
  // 24h, but the guard renewed the cap at midnight; the summary must renew with it (#1827).
  const pass = { id: "pass-1", maxPerCallUsdc: "0.25", maxPerDayUsdc: "1.00" };
  const entries = [
    { passId: "pass-1", at: "2026-12-01T23:30:00.000Z", amountAtomic: "800000", outcome: "allowed" },
    { passId: "pass-1", at: "2026-12-02T00:10:00.000Z", amountAtomic: "200000", outcome: "allowed" },
  ];
  const summary = summariseLimitRespected(pass, entries, new Date("2026-12-02T00:30:00.000Z"), 6);
  assert.equal(summary.windowStart, "2026-12-02T00:00:00.000Z");
  assert.equal(summary.windowEnd, "2026-12-03T00:00:00.000Z");
  assert.equal(summary.windowTotalUsdc, "0.20");
  assert.equal(summary.remainingHeadroomUsdc, "0.80");
  assert.deepEqual(summary.charges.map((row) => row.amountUsdc), ["0.20"]);
});

test("a serial with no charges says no charges recorded, never $0 spent", () => {
  const summary = summariseLimitRespected(
    { id: "pass-empty", maxPerCallUsdc: "0.25", maxPerDayUsdc: "1.00" },
    [],
    NOW,
  );
  assert.equal(summary.noChargesRecorded, true);
  assert.equal(summary.sentence, NO_CHARGES_SENTENCE);
  assert.match(summary.sentence, /no charges recorded/);
  assert.equal(summary.sentence.includes("$0 spent"), false);
  assert.equal(summary.sentence.includes("$0"), false);
});

test("readPassLedger reads the ledger rows from the store", async () => {
  const calls = [];
  const fetchImpl = async (input) => {
    const url = String(input);
    calls.push(url);
    return Response.json([
      {
        pass_id: "pass-1",
        at: NOW.toISOString(),
        amount_atomic: "250000",
        outcome: "allowed",
        payee: "a.example",
        request_id: "req-1",
        quote: { amountAtomic: "250000", payee: "a.example", resource: "https://a.example/data", network: "eip155:8453" },
      },
    ]);
  };
  const result = await readPassLedger("pass-1", { env: ENV, fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].amountAtomic, "250000");
  // #1904: the read keeps the 402 join instead of dropping it at the store boundary.
  assert.equal(result.entries[0].quote?.resource, "https://a.example/data");
  assert.equal(result.entries[0].quote?.network, "eip155:8453");
  assert.match(calls[0], /vouchguard_pass_ledger/);
  assert.match(calls[0], /pass_id=eq\.pass-1/);
  assert.match(calls[0], /quote/);
});
