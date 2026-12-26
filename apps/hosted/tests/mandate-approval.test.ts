import { describe, expect, it } from "vitest";
import { DRAINER_ENTRIES, NON_RECEIVABLE } from "@paystage/preflight";
import { createApp, type AppEnv } from "../src/app.js";
import {
  createMemoryMandateRequestStore,
  createMemoryMandateSpendStore,
  type MandateRequestRecord,
} from "../src/mandate-approval-store.js";
import { createMemoryMandateStore, type MandateStore } from "../src/mandate-store.js";
import type { VerificationKey } from "../src/routes/mandate-mint.js";
import { REVOKED_MESSAGE } from "../src/routes/mandate-approval.js";

/**
 * The one-tap standing approval (#1179).
 *
 * The sequence the row asks for is exercised end to end against the real Hono app and real signed
 * mandates: request → read the approval card → approve → spend without a prompt until the cap is
 * hit → revoke and see the next spend refused immediately. The store is the real in-memory mandate
 * store; the keys are a throwaway P-256 pair generated per run; no network, no database.
 */

const TENANT = "tenant-approval-test";
const KID = "test-approval-key";
const PAYEE = "0x93053f1e7a5efeda532fe69cbbe43cbec3a0f13f";
const HOST = "api.nansen.ai";
const APPROVAL_BASE = "https://vouchguard.app";

const baseEnv: AppEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_NETWORK: "eip155:84532",
  MANDATE_TENANT_ID: TENANT,
};

interface KeyPair {
  privateKey: CryptoKey;
  verificationKey: VerificationKey;
}

async function makeKeyPair(): Promise<KeyPair> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as unknown as Record<string, unknown>;
  return {
    privateKey: pair.privateKey,
    verificationKey: { ...jwk, kid: KID, use: "sig", alg: "ES256" } as unknown as VerificationKey,
  };
}

interface Harness {
  app: ReturnType<typeof createApp>;
  store: MandateStore;
  requestStore: ReturnType<typeof createMemoryMandateRequestStore>;
  spendStore: ReturnType<typeof createMemoryMandateSpendStore>;
  advance(seconds: number): void;
  now(): Date;
}

async function harness(): Promise<Harness> {
  const key = await makeKeyPair();
  const store = createMemoryMandateStore();
  const requestStore = createMemoryMandateRequestStore();
  const spendStore = createMemoryMandateSpendStore();
  let clock = new Date();
  const app = createApp(baseEnv, {
    protect: false,
    mandateStore: store,
    mandateApproval: {
      requestStore,
      spendStore,
      privateKey: key.privateKey,
      kid: KID,
      verificationKeys: async () => [key.verificationKey],
      tenantId: TENANT,
      approvalBase: APPROVAL_BASE,
      now: () => new Date(clock),
    },
  });
  return {
    app,
    store,
    requestStore,
    spendStore,
    advance(seconds: number) {
      clock = new Date(clock.getTime() + seconds * 1000);
    },
    now: () => new Date(clock),
  };
}

function jsonRequest(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function createRequest(
  app: ReturnType<typeof createApp>,
  overrides: Record<string, unknown> = {},
): Promise<Response> {
  return app.request(
    "/v1/mandate/request",
    jsonRequest("POST", {
      counterparty: HOST,
      amount: "0.02",
      purpose: "Company registry lookup for the Q4 supplier review",
      agent: "research-teammate",
      principal: "Northwind Ltd",
      ...overrides,
    }),
  );
}

async function approvedSerial(app: ReturnType<typeof createApp>, overrides: Record<string, unknown> = {}) {
  const created = await createRequest(app, overrides);
  expect(created.status).toBe(201);
  const createdBody = (await created.json()) as { id: string; approval_url: string };
  const approved = await app.request(`/v1/mandate/request/${createdBody.id}/approve`, {
    method: "POST",
  });
  expect(approved.status).toBe(200);
  const body = (await approved.json()) as Record<string, any>;
  return { id: createdBody.id, approvalUrl: createdBody.approval_url, serial: body.mandate.serial as string, body };
}

describe("#1179 — the one-tap standing approval", () => {
  it("an agent requests a mandate by describing the purchase, and the card shows cap, period and the seller board row", async () => {
    const { app } = await harness();

    const res = await createRequest(app);
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;

    expect(body.status).toBe("pending");
    expect(body.approval_url).toBe(`${APPROVAL_BASE}/approve/${body.id}`);
    expect(body.id).toMatch(/^mreq_[A-Za-z0-9_-]{22,64}$/);
    expect(body.purpose).toBe("Company registry lookup for the Q4 supplier review");
    expect(body.counterparty_host).toBe(HOST);
    expect(body.payee).toBe(PAYEE);
    expect(body.amount).toBe("0.02");
    // Omitted cap/period get a visible default: 100 identical asks, for 24 hours.
    expect(body.cap).toBe("2.00");
    expect(body.period_seconds).toBe(86_400);
    expect(body.approve_available).toBe(true);

    // The seller board row is built from the shipped registry and deny lists.
    expect(body.seller.host).toBe(HOST);
    expect(body.seller.payee).toBe(PAYEE);
    expect(body.seller.verified_payee).toBe(true);
    expect(body.seller.verified_payee_note).toContain("Verified payee");
    expect(body.seller.deny_list.state).toBe("no_match");
    expect(body.seller.deny_list.hard_deny).toBe(false);
    expect(body.seller.board_url).toBe(`https://402board.com/seller/${PAYEE}`);
    expect(Number.isNaN(Date.parse(body.seller.checked_at))).toBe(false);
    expect(body.seller.checked_at).toBe(body.created_at);

    const read = await app.request(`/v1/mandate/request/${body.id}`);
    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toContain("no-store");
    const readBody = (await read.json()) as Record<string, any>;
    expect(readBody.status).toBe("pending");
    expect(readBody.cap).toBe("2.00");
    expect(readBody.period_seconds).toBe(86_400);
    expect(readBody.seller.verified_payee).toBe(true);
  });

  it("one tap approves with the visible cap and period, issuing a real signed mandate", async () => {
    const { app, store } = await harness();

    const created = await createRequest(app, { cap: "1.99", period_seconds: 3_600 });
    const createdBody = (await created.json()) as Record<string, any>;
    const approved = await app.request(`/v1/mandate/request/${createdBody.id}/approve`, {
      method: "POST",
    });
    expect(approved.status).toBe(200);
    const body = (await approved.json()) as Record<string, any>;
    expect(body.status).toBe("approved");
    expect(body.cap).toBe("1.99");
    expect(body.period_seconds).toBe(3_600);
    expect(body.approve_available).toBe(false);
    expect(body.revoke_available).toBe(true);
    expect(body.status_message).toContain("Approved");
    expect(body.mandate.serial).toMatch(/^vch_[A-Za-z0-9_-]{22,64}$/);

    // The public read sees the same scope the card displayed.
    const publicRead = await app.request(`/v1/mandate/${body.mandate.serial}`);
    expect(publicRead.status).toBe(200);
    const mandate = (await publicRead.json()) as Record<string, any>;
    expect(mandate.status).toBe("active");
    expect(mandate.scope.per_payment).toBe("0.02");
    expect(mandate.scope.window_amount).toBe("1.99");
    expect(mandate.scope.window_seconds).toBe(3_600);
    expect(mandate.verdict_for_seller).toBe("trust");
    expect(mandate.principal.display).toBe("Northwind Ltd");
    expect(Date.parse(mandate.scope.expires_at) - Date.parse(mandate.as_of)).toBeGreaterThan(3_500_000);
    expect(Date.parse(mandate.scope.expires_at) - Date.parse(mandate.as_of)).toBeLessThanOrEqual(3_600_000);

    // The stored signed envelope binds the one counterparty and nothing else.
    const stored = await store.getEnvelope(body.mandate.serial);
    expect(stored).not.toBeNull();
    expect(stored?.envelope.scope.allowed_payees).toEqual([PAYEE]);
    expect(stored?.state).toBe("active");

    // A double-tap is idempotent: the same serial comes back, not a second mandate.
    const again = await app.request(`/v1/mandate/request/${createdBody.id}/approve`, { method: "POST" });
    expect(again.status).toBe(200);
    expect(((await again.json()) as Record<string, any>).mandate.serial).toBe(body.mandate.serial);
  });

  it("the next identical purchase settles with no prompt, and the hundredth is refused when the cap is hit", async () => {
    const { app, spendStore } = await harness();
    const { serial } = await approvedSerial(app, { cap: "1.99", period_seconds: 86_400 });

    let lastBody: Record<string, any> = {};
    for (let purchase = 1; purchase <= 99; purchase += 1) {
      const res = await app.request(
        `/v1/mandate/${serial}/spend`,
        jsonRequest("POST", { amount: "0.02" }),
      );
      expect(res.status, `purchase ${purchase} should settle`).toBe(200);
      lastBody = (await res.json()) as Record<string, any>;
    }
    expect(lastBody.ok).toBe(true);
    expect(lastBody.settled).toBe(true);
    expect(lastBody.amount).toBe("0.02");
    expect(lastBody.window_spent).toBe("1.98");
    expect(lastBody.window_remaining).toBe("0.01");
    expect((await spendStore.list(serial)).length).toBe(99);

    // 99 × 0.02 = 1.98 under a 1.99 ceiling: the hundredth would make 2.00 > 1.99.
    const hundredth = await app.request(
      `/v1/mandate/${serial}/spend`,
      jsonRequest("POST", { amount: "0.02" }),
    );
    expect(hundredth.status).toBe(403);
    const refused = (await hundredth.json()) as Record<string, any>;
    expect(refused.ok).toBe(false);
    expect(refused.error).toBe("mandate_spend_refused");
    expect(refused.rule).toBe("window");
    expect(refused.reason).toContain("window_amount 1.99");
    expect((await spendStore.list(serial)).length).toBe(99);
  });

  it("defaults the cap to 100 × amount, so the next hundred identical asks are covered and the 101st is refused", async () => {
    const { app } = await harness();
    const { serial, body } = await approvedSerial(app);
    expect(body.cap).toBe("2.00");
    for (let purchase = 1; purchase <= 100; purchase += 1) {
      const res = await app.request(`/v1/mandate/${serial}/spend`, jsonRequest("POST", { amount: "0.02" }));
      expect(res.status, `purchase ${purchase} should settle`).toBe(200);
    }
    const over = await app.request(`/v1/mandate/${serial}/spend`, jsonRequest("POST", { amount: "0.02" }));
    expect(over.status).toBe(403);
    expect(((await over.json()) as Record<string, any>).rule).toBe("window");
  });

  it("refuses a per-payment overage and a different payee with the rule that fired", async () => {
    const { app, spendStore } = await harness();
    const { serial } = await approvedSerial(app, { amount: "0.02", cap: "1.00" });

    const tooMuch = await app.request(
      `/v1/mandate/${serial}/spend`,
      jsonRequest("POST", { amount: "0.05" }),
    );
    expect(tooMuch.status).toBe(403);
    const tooMuchBody = (await tooMuch.json()) as Record<string, any>;
    expect(tooMuchBody.rule).toBe("per-payment");
    expect(tooMuchBody.reason).toContain("per_payment 0.02");

    const otherPayee = await app.request(
      `/v1/mandate/${serial}/spend`,
      jsonRequest("POST", { amount: "0.02", payee: "0x1111111111111111111111111111111111111111" }),
    );
    expect(otherPayee.status).toBe(403);
    const otherBody = (await otherPayee.json()) as Record<string, any>;
    expect(otherBody.rule).toBe("payee");
    expect((await spendStore.list(serial)).length).toBe(0);
  });

  it("a revoke is effective immediately and says so, on the card, the public read and the next spend", async () => {
    const { app, spendStore } = await harness();
    const { id, serial } = await approvedSerial(app, { cap: "1.99" });

    const first = await app.request(`/v1/mandate/${serial}/spend`, jsonRequest("POST", { amount: "0.02" }));
    expect(first.status).toBe(200);

    const revoked = await app.request(`/v1/mandate/request/${id}/revoke`, { method: "POST" });
    expect(revoked.status).toBe(200);
    const revokedBody = (await revoked.json()) as Record<string, any>;
    expect(revokedBody.status).toBe("revoked");
    expect(revokedBody.status_message).toBe(REVOKED_MESSAGE);
    expect(revokedBody.status_message).toContain("Revoked");
    expect(revokedBody.status_message).toContain("no longer pay");
    expect(revokedBody.revoke_available).toBe(false);
    expect(revokedBody.approve_available).toBe(false);
    expect(Date.parse(revokedBody.mandate.revoked_at)).not.toBeNaN();

    const card = await app.request(`/v1/mandate/request/${id}`);
    const cardBody = (await card.json()) as Record<string, any>;
    expect(cardBody.status).toBe("revoked");
    expect(cardBody.status_message).toBe(REVOKED_MESSAGE);

    const publicRead = await app.request(`/v1/mandate/${serial}`);
    const publicBody = (await publicRead.json()) as Record<string, any>;
    expect(publicBody.status).toBe("revoked");
    expect(publicBody.verdict_for_seller).toBe("do_not_trust");

    const next = await app.request(`/v1/mandate/${serial}/spend`, jsonRequest("POST", { amount: "0.02" }));
    expect(next.status).toBe(403);
    const nextBody = (await next.json()) as Record<string, any>;
    expect(nextBody.rule).toBe("revoked");
    expect(nextBody.reason).toContain("revoked");
    // The refused purchase added nothing to the ledger.
    expect((await spendStore.list(serial)).length).toBe(1);

    // Revoking again is idempotent and keeps the first timestamp.
    const again = await app.request(`/v1/mandate/request/${id}/revoke`, { method: "POST" });
    expect(again.status).toBe(200);
    const againBody = (await again.json()) as Record<string, any>;
    expect(againBody.already_revoked).toBe(true);
    expect(againBody.mandate.revoked_at).toBe(revokedBody.mandate.revoked_at);
  });

  it("fails closed at expiry: a request link expires and a mandate period ends", async () => {
    const { app, advance } = await harness();

    // A pending request expires after its link TTL and cannot be approved late.
    const created = await createRequest(app, { cap: "1.00" });
    const createdBody = (await created.json()) as Record<string, any>;
    advance(86_400 + 1);
    const expiredCard = await app.request(`/v1/mandate/request/${createdBody.id}`);
    const expiredBody = (await expiredCard.json()) as Record<string, any>;
    expect(expiredBody.status).toBe("expired");
    expect(expiredBody.approve_available).toBe(false);
    const lateApprove = await app.request(`/v1/mandate/request/${createdBody.id}/approve`, { method: "POST" });
    expect(lateApprove.status).toBe(409);
    expect(((await lateApprove.json()) as Record<string, any>).error).toBe("mandate_request_expired");

    // An approved mandate stops paying when its period ends.
    const { serial } = await approvedSerial(app, { cap: "1.00", period_seconds: 60 });
    const settled = await app.request(`/v1/mandate/${serial}/spend`, jsonRequest("POST", { amount: "0.02" }));
    expect(settled.status).toBe(200);
    advance(61);
    const expiredSpend = await app.request(`/v1/mandate/${serial}/spend`, jsonRequest("POST", { amount: "0.02" }));
    expect(expiredSpend.status).toBe(403);
    const expiredSpendBody = (await expiredSpend.json()) as Record<string, any>;
    expect(expiredSpendBody.rule).toBe("expiry");
  });

  it("shows a deny-listed seller and refuses to approve that counterparty", async () => {
    const { app, requestStore } = await harness();
    const drainer = DRAINER_ENTRIES[0]?.address;
    expect(drainer).toBeDefined();

    const created = await createRequest(app, { counterparty: drainer, payee: undefined });
    expect(created.status).toBe(201);
    const card = (await created.json()) as Record<string, any>;
    expect(card.seller.deny_list.state).toBe("known_drainer");
    expect(card.seller.deny_list.hard_deny).toBe(true);
    expect(card.seller.deny_list.label).toContain("Known-drainer");
    expect(card.approve_available).toBe(false);
    expect(card.status_message).toContain("blocked");

    const approve = await app.request(`/v1/mandate/request/${card.id}/approve`, { method: "POST" });
    expect(approve.status).toBe(409);
    const body = (await approve.json()) as Record<string, any>;
    expect(body.error).toBe("mandate_counterparty_denied");
    expect(body.detail).toContain("Known-drainer");
    const stuck = await requestStore.get(card.id);
    expect(stuck?.mandate_serial).toBeNull();
    expect(stuck?.status).toBe("pending");

    const sink = await createRequest(app, { counterparty: NON_RECEIVABLE[0], payee: undefined });
    const sinkCard = (await sink.json()) as Record<string, any>;
    expect(sinkCard.seller.deny_list.state).toBe("non_receivable");
    expect(sinkCard.seller.deny_list.hard_deny).toBe(true);
  });

  it("shows an unverified host honestly and accepts an explicit payee for it", async () => {
    const { app } = await harness();

    const noPayee = await createRequest(app, { counterparty: "unprobed.example" });
    expect(noPayee.status).toBe(400);
    const noPayeeBody = (await noPayee.json()) as Record<string, any>;
    expect(noPayeeBody.field).toBe("payee");

    const explicit = await createRequest(app, {
      counterparty: "unprobed.example",
      payee: "0x2222222222222222222222222222222222222222",
    });
    expect(explicit.status).toBe(201);
    const card = (await explicit.json()) as Record<string, any>;
    expect(card.seller.verified_payee).toBe(false);
    expect(card.seller.verified_payee_note).toContain("No verified-payee registry row");
    expect(card.payee).toBe("0x2222222222222222222222222222222222222222");
    expect(card.seller.deny_list.state).toBe("no_match");

    // A supplied payee that disagrees with the registry is not vouched for by the registry row.
    const mismatch = await createRequest(app, {
      counterparty: HOST,
      payee: "0x3333333333333333333333333333333333333333",
    });
    expect(mismatch.status).toBe(201);
    const mismatchCard = (await mismatch.json()) as Record<string, any>;
    expect(mismatchCard.seller.verified_payee).toBe(false);
    expect(mismatchCard.seller.verified_payee_note).toContain("different payee");
  });

  it("names the invalid field on a malformed request and fails closed when storage is not configured", async () => {
    const { app } = await harness();

    const missingPurpose = await createRequest(app, { purpose: "  " });
    expect(missingPurpose.status).toBe(400);
    expect(((await missingPurpose.json()) as Record<string, any>).field).toBe("purpose");

    const badAmount = await createRequest(app, { amount: "0" });
    expect(badAmount.status).toBe(400);
    expect(((await badAmount.json()) as Record<string, any>).field).toBe("amount");

    const capBelow = await createRequest(app, { amount: "0.05", cap: "0.01" });
    expect(capBelow.status).toBe(400);
    expect(((await capBelow.json()) as Record<string, any>).field).toBe("cap");

    const badPeriod = await createRequest(app, { period_seconds: 0 });
    expect(badPeriod.status).toBe(400);
    expect(((await badPeriod.json()) as Record<string, any>).field).toBe("period_seconds");

    const sameIdentity = await createRequest(app, { agent: "Same", principal: "same" });
    expect(sameIdentity.status).toBe(400);
    expect(((await sameIdentity.json()) as Record<string, any>).field).toBe("agent");

    const badId = await app.request("/v1/mandate/request/not-an-id");
    expect(badId.status).toBe(400);
    expect(((await badId.json()) as Record<string, any>).field).toBe("id");

    const missing = await app.request("/v1/mandate/request/mreq_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(missing.status).toBe(404);

    // A deployment with no Supabase bindings has no request or spend store: fail closed, not in-memory.
    const unconfigured = createApp(
      { PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD" },
      { protect: false },
    );
    const res = await unconfigured.request(
      "/v1/mandate/request",
      jsonRequest("POST", { counterparty: HOST, amount: "0.02", purpose: "Lookup" }),
    );
    expect(res.status).toBe(503);
    expect(((await res.json()) as Record<string, any>).error).toBe("mandate_approval_not_configured");
  });
});

describe("#1179 — the seller board row derivation", () => {
  it("persists the seller row with its checked_at and re-reads it from the shipped lists on the card", async () => {
    const { app, requestStore } = await harness();
    const created = await createRequest(app);
    const body = (await created.json()) as Record<string, any>;
    const stored = (await requestStore.get(body.id)) as MandateRequestRecord;
    expect(stored.seller.verified_payee).toBe(true);
    expect(stored.seller.deny_list.state).toBe("no_match");
    expect(stored.seller.checked_at).toBe(body.seller.checked_at);

    // Poison the stored row as if a list changed: the GET re-reads the shipped lists, so the card
    // never shows a stale clean verdict for an address that is now denied.
    stored.seller = {
      ...stored.seller,
      verified_payee: false,
      deny_list: {
        state: "known_drainer",
        hard_deny: true,
        label: "Known-drainer list match — do not pay",
        detail: "poisoned row",
      },
    };
    await requestStore.update(stored);
    const read = await app.request(`/v1/mandate/request/${body.id}`);
    const readBody = (await read.json()) as Record<string, any>;
    expect(readBody.seller.deny_list.state).toBe("no_match");
    expect(readBody.seller.deny_list.hard_deny).toBe(false);
    expect(readBody.seller.verified_payee).toBe(true);
    expect(readBody.approve_available).toBe(true);
  });
});
