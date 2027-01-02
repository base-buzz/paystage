import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { PassRecord, PassSource } from "../src/pass-authorisation.js";

/**
 * #667: the intel402 data routes accept a VouchGuard pass as an authorisation layer
 * above x402. The pass carries the limits; the call is refused by the pass when the
 * route costs more than the per-purchase cap, the pass has expired, it was revoked,
 * or the merchant is not on its allowlist.
 *
 * Everything here is offline: the pass store is an in-memory object and the
 * facilitator client is mocked, so a pass call must never reach `verify` or `settle`.
 */

const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const PAYER = "0x00000000000000000000000000000000000000A1";
const TX_HASH = `0x${"ab".repeat(32)}`;

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

function mockFacilitatorClient() {
  return {
    getSupported: vi.fn().mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
    }),
    verify: vi.fn().mockResolvedValue({ isValid: true, payer: PAYER }),
    settle: vi.fn().mockResolvedValue({
      success: true,
      transaction: TX_HASH,
      network: "eip155:84532",
      payer: PAYER,
    }),
  };
}

/**
 * The default pass is live at the run, not on a calendar date.
 *
 * This fixture used to hardcode `2027-01-01T00:00:00.000Z`. It passed at 2027-01-01T00:00Z, and from that minute
 * the middleware refused every default pass as `pass_expired` before any cap or allowlist check could run — seven
 * assertions failed with a calendar, not a regression. A fixture that expires is a test that lies. The *expired*
 * pass case below keeps its fixed 2020 date on purpose: there the past date is the scenario being tested, not a
 * stand-in for "still live".
 */
const LIVE_PASS_EXPIRY = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

function pass(overrides: Partial<PassRecord> = {}): PassRecord {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    maxPerCallUsdc: "0.03",
    maxPerDayUsdc: "1.00",
    expiresAt: LIVE_PASS_EXPIRY,
    revokedAt: null,
    payees: ["api.paystage.xyz"],
    todayUsageAtomic: "0",
    ...overrides,
  };
}

function sourceFor(passes: PassRecord[]): PassSource & { lookup: ReturnType<typeof vi.fn> } {
  const lookup = vi.fn(async (id: string) => {
    const found = passes.find((entry) => entry.id === id);
    return { ok: true as const, pass: found ?? null };
  });
  return { lookup };
}

function appWith(passSource: PassSource | null, facilitator = mockFacilitatorClient()) {
  const app = createApp(baseEnv, { facilitatorClient: facilitator, passSource });
  return { app, facilitator };
}

const PASS_HEADER = "x-vouchguard-pass";

describe("intel402 pass-authorised call", () => {
  it("allows a call under the per-purchase cap and the receipt names the pass and cap", async () => {
    const store = sourceFor([pass({ maxPerCallUsdc: "0.03" })]);
    const { app, facilitator } = appWith(store);

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    const raw = await res.clone().json();
    expect(res.status, JSON.stringify(raw)).toBe(200);
    const body = raw as {
      receipt: {
        authorisation: string;
        pass_id: string;
        per_purchase_cap_usdc: string;
        amount_usdc: string;
        merchant: string;
        quote: { amountAtomic: string; amountUsdc: string; payee: string; resource: string; network: string | null };
        authorised_at: string;
        tx?: string;
      };
    };
    expect(body.receipt.authorisation).toBe("vouchguard_pass");
    expect(body.receipt.pass_id).toBe(pass().id);
    expect(body.receipt.per_purchase_cap_usdc).toBe("0.03");
    expect(body.receipt.amount_usdc).toBe("0.02");
    expect(body.receipt.merchant).toBe("api.paystage.xyz");
    // #1904: the authorisation receipt joins to the 402 quote it faced.
    expect(body.receipt.quote).toEqual({
      amountAtomic: "20000",
      amountUsdc: "0.02",
      payee: "api.paystage.xyz",
      resource: "/v1/intel402/seller",
      network: "eip155:84532",
    });
    expect(Number.isFinite(Date.parse(body.receipt.authorised_at))).toBe(true);
    // No money moved and no settlement rail was touched.
    expect(body.receipt.tx).toBeUndefined();
    expect(facilitator.verify).not.toHaveBeenCalled();
    expect(facilitator.settle).not.toHaveBeenCalled();
    // The pass was read by its token, once.
    expect(store.lookup).toHaveBeenCalledWith(pass().id);
  });

  it("refuses a call over the per-purchase cap with a readable reason from the pass", async () => {
    const store = sourceFor([pass({ maxPerCallUsdc: "0.02" })]);
    const { app, facilitator } = appWith(store);

    const res = await app.request("/v1/intel402/category?c=data", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as {
      error: string;
      reason: string;
      cap_usdc: string;
      amount_usdc: string;
      quote: { amountAtomic: string; amountUsdc: string; payee: string; resource: string; network: string | null };
    };
    expect(body.error).toBe("pass_cap_exceeded");
    expect(body.reason).toBe(
      "the /v1/intel402/category route costs $0.03, which is over this pass's $0.02 per-purchase cap; no call was authorised.",
    );
    expect(body.cap_usdc).toBe("0.02");
    expect(body.amount_usdc).toBe("0.03");
    // The refusal records the 402 it saw; it does not replace it with a cheaper quote.
    expect(body.quote).toEqual({
      amountAtomic: "30000",
      amountUsdc: "0.03",
      payee: "api.paystage.xyz",
      resource: "/v1/intel402/category",
      network: "eip155:84532",
    });
    expect(facilitator.verify).not.toHaveBeenCalled();
    expect(facilitator.settle).not.toHaveBeenCalled();
  });

  it("refuses an expired pass before the handler runs", async () => {
    const store = sourceFor([pass({ expiresAt: "2020-01-01T00:00:00.000Z" })]);
    const { app } = appWith(store);

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body.error).toBe("pass_expired");
    expect(body.reason).toContain("expired at 2020-01-01T00:00:00.000Z");
    expect(body.reason).toContain("cannot authorise a call");
  });

  it("refuses an unreadable expiry instead of treating the pass as live", async () => {
    const store = sourceFor([pass({ expiresAt: "not-a-date" })]);
    const { app } = appWith(store);

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body.error).toBe("pass_malformed");
    expect(body.reason).toContain("expiry this service cannot read");
  });

  it("refuses a revoked pass before the handler runs", async () => {
    const store = sourceFor([pass({ revokedAt: "2026-12-01T00:00:00.000Z" })]);
    const { app } = appWith(store);

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body.error).toBe("pass_revoked");
    expect(body.reason).toContain("revoked at 2026-12-01T00:00:00.000Z");
  });

  it("refuses a merchant that is not on the pass allowlist, even under the cap", async () => {
    const store = sourceFor([pass({ payees: ["api.vendor.example"] })]);
    const { app } = appWith(store);

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body.error).toBe("pass_payee_not_allowed");
    expect(body.reason).toContain("api.paystage.xyz is not in pass");
  });

  it("refuses an unknown pass token rather than treating it as valid", async () => {
    const { app } = appWith(sourceFor([]));

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: "not-a-pass" },
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body.error).toBe("pass_unknown");
    expect(body.reason).toBe("no VouchGuard pass matches this token; no call was authorised.");
  });

  it("leaves a request with an x402 payment signature on the settlement rail", async () => {
    const store = sourceFor([pass()]);
    const { app, facilitator } = appWith(store);
    // A malformed payment header is enough to prove the pass layer did not claim the call:
    // the x402 middleware answers before settlement, and the pass store is never read.
    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id, "payment-signature": "not-a-payment" },
    });
    expect(res.status).toBe(402);
    expect(store.lookup).not.toHaveBeenCalled();
    expect(facilitator.settle).not.toHaveBeenCalled();
  });
});

describe("intel402 pass 24-hour (UTC day) cap", () => {
  it("allows a call when today's usage plus the call is under the per-UTC-day cap", async () => {
    const store = sourceFor([
      pass({ todayUsageAtomic: "10000", maxPerDayUsdc: "1.00" }),
    ]);
    const { app } = appWith(store);

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { receipt: { pass_id: string } };
    expect(body.receipt.pass_id).toBe(pass().id);
  });

  it("refuses a call that would exceed the per-UTC-day cap with a readable reason", async () => {
    const store = sourceFor([
      pass({ todayUsageAtomic: "990000", maxPerDayUsdc: "1.00" }),
    ]);
    const { app } = appWith(store);

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; reason: string; cap_usdc: string };
    expect(body.error).toBe("pass_day_cap_exceeded");
    expect(body.reason).toContain("per-UTC-day cap");
    expect(body.cap_usdc).toBe("1.00");
  });

  it("refuses when the ledger is silent (todayUsageAtomic is null) rather than allowing without a guard", async () => {
    const store = sourceFor([pass({ todayUsageAtomic: null as unknown as string })]);
    const { app } = appWith(store);

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body.error).toBe("pass_day_usage_unavailable");
  });

  it("refuses an unreadable usage string instead of reading it as zero", async () => {
    const store = sourceFor([pass({ todayUsageAtomic: "not-a-number", maxPerDayUsdc: "1.00" })]);
    const { app } = appWith(store);

    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", {
      method: "POST",
      headers: { [PASS_HEADER]: pass().id },
    });

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("pass_malformed");
  });
});

describe("intel402 approved payees", () => {
  it("lists the data endpoints as approved payees with a cap", async () => {
    const approved = (await import("../../../data/payees/intel402-approved.json")).default as Array<{
      payee: string;
      per_purchase_cap_usdc: string;
      endpoints: Array<{ method: string; path: string; price_usdc: string }>;
    }>;
    const merchant = approved[0];
    expect(merchant?.payee).toBe("api.paystage.xyz");
    expect(merchant?.per_purchase_cap_usdc).toBe("0.03");
    expect(merchant?.endpoints).toEqual([
      { method: "POST", path: "/v1/intel402/seller", price_usdc: "0.02" },
      { method: "POST", path: "/v1/intel402/category", price_usdc: "0.03" },
      { method: "POST", path: "/v1/intel402/cost", price_usdc: "0.01" },
    ]);
    // Every advertised endpoint is one the pass layer prices; a list that names a
    // route the middleware does not know would be a merchant an agent cannot use.
    const { INTEL402_PASS_PAYEE } = await import("../src/pass-authorisation.js");
    expect(INTEL402_PASS_PAYEE).toBe(merchant?.payee);
  });
});
