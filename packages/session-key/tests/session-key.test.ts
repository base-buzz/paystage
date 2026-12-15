import { describe, expect, it } from "vitest";
import type { Mandate } from "@paystage/mandate";
import {
  CAIP2_BASE,
  CAIP2_BASE_SEPOLIA,
  SESSION_KEY_WINDOW_SECONDS,
  sessionKeyDigest,
  sessionKeyFromMandate,
  validateSessionKeySpend,
  validateSessionKeySpendAcrossMandates,
  type SessionKeyPolicy,
  type SessionKeySpend,
} from "../src/index.js";

/**
 * Offline: no chain, no key, no fixture file. These tests prove the *refusal path* — the three ways a
 * session key must say no (over its per-purchase cap, to a payee it does not name, after its expiry)
 * plus the binding fields that make a cap real (network, asset) and the rolling 24h window.
 */

const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const PAYEE = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const OTHER = "0x0000000000000000000000000000000000000001";
const NOW = new Date("2026-11-15T12:00:00.000Z");

function policy(overrides: Partial<SessionKeyPolicy> = {}): SessionKeyPolicy {
  return {
    v: 1,
    account: "0xAFF8896610309d78AFcfbC94530A1Bd9225Ff2ff",
    key: { type: "p256", public_key: `0x${"11".repeat(64)}` },
    per_purchase: "2.00",
    per_24h: "20.00",
    payees: [PAYEE],
    expiry: "2026-12-01T00:00:00.000Z",
    network: CAIP2_BASE_SEPOLIA,
    asset: USDC,
    ...overrides,
  };
}

function spend(overrides: Partial<SessionKeySpend> = {}): SessionKeySpend {
  return {
    amount: "1500000",
    payee: PAYEE,
    asset: USDC,
    network: CAIP2_BASE_SEPOLIA,
    decimals: 6,
    symbol: "USDC",
    ...overrides,
  };
}

describe("@paystage/session-key — what the key refuses", () => {
  it("passes a payment inside the policy", () => {
    const result = validateSessionKeySpend({
      policy: policy(),
      spend: spend(),
      history: [{ amount: "5000000", at: "2026-11-15T10:00:00.000Z" }],
      now: NOW,
    });

    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a spend above per_purchase and names session-key.per-purchase", () => {
    const result = validateSessionKeySpend({ policy: policy(), spend: spend({ amount: "3000000" }), now: NOW });

    expect(result).toMatchObject({ ok: false, rule: "per-purchase" });
    if (!result.ok) {
      expect(result.reason).toContain("session-key.per-purchase");
      expect(result.reason).toMatch(/3 USDC exceeds per_purchase 2\.00 USDC/);
    }
  });

  it("allows a spend exactly at the per_purchase cap (inclusive)", () => {
    const result = validateSessionKeySpend({ policy: policy(), spend: spend({ amount: "2000000" }), now: NOW });
    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a payee not on the list and names session-key.payee", () => {
    const result = validateSessionKeySpend({ policy: policy(), spend: spend({ payee: OTHER }), now: NOW });

    expect(result).toMatchObject({ ok: false, rule: "payee" });
    if (!result.ok) expect(result.reason).toContain("session-key.payee");
  });

  it("refuses an expired key and names session-key.expiry", () => {
    const result = validateSessionKeySpend({
      policy: policy(),
      spend: spend(),
      now: new Date("2026-12-02T00:00:00.000Z"),
    });

    expect(result).toMatchObject({ ok: false, rule: "expiry" });
    if (!result.ok) expect(result.reason).toContain("session-key.expiry");
  });

  it("refuses a payment that would breach the rolling 24h window and names session-key.per-24h", () => {
    const result = validateSessionKeySpend({
      policy: policy(),
      spend: spend(),
      history: [{ amount: "19000000", at: "2026-11-15T10:00:00.000Z" }],
      now: NOW,
    });

    expect(result).toMatchObject({ ok: false, rule: "per-24h" });
    if (!result.ok) expect(result.reason).toContain("session-key.per-24h");
  });

  it("does not count spend outside the window or at its boundary", () => {
    // The window is 86,400s, so a payment exactly at NOW - 86400s is excluded (half-open,
    // matching `evaluateMandate()`).
    const result = validateSessionKeySpend({
      policy: policy(),
      spend: spend({ amount: "2000000" }),
      history: [{ amount: "19000000", at: "2026-11-14T12:00:00.000Z" }],
      now: NOW,
    });

    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a payment on another network and names session-key.network", () => {
    const result = validateSessionKeySpend({ policy: policy(), spend: spend({ network: CAIP2_BASE }), now: NOW });

    expect(result).toMatchObject({ ok: false, rule: "network" });
    if (!result.ok) expect(result.reason).toContain("session-key.network");
  });

  it("refuses a payment in another asset and names session-key.asset", () => {
    const result = validateSessionKeySpend({ policy: policy(), spend: spend({ asset: OTHER }), now: NOW });

    expect(result).toMatchObject({ ok: false, rule: "asset" });
    if (!result.ok) expect(result.reason).toContain("session-key.asset");
  });

  it("denies every payee when the policy lists none, rather than reading 'any payee'", () => {
    const result = validateSessionKeySpend({ policy: policy({ payees: [] }), spend: spend(), now: NOW });

    expect(result).toMatchObject({ ok: false, rule: "payee" });
    if (!result.ok) expect(result.reason).toMatch(/empty payees list/);
  });

  it("compares EVM payees case-insensitively", () => {
    const result = validateSessionKeySpend({
      policy: policy({ payees: [PAYEE.toLowerCase()] }),
      spend: spend(),
      now: NOW,
    });

    expect(result).toMatchObject({ ok: true });
  });

  it("fails closed on an unreadable amount instead of passing", () => {
    const result = validateSessionKeySpend({ policy: policy({ per_purchase: "two" }), spend: spend(), now: NOW });
    expect(result).toMatchObject({ ok: false, rule: "malformed" });
  });

  it("fails closed on an unreadable history timestamp", () => {
    const result = validateSessionKeySpend({
      policy: policy(),
      spend: spend(),
      history: [{ amount: "1", at: "yesterday" }],
      now: NOW,
    });
    expect(result).toMatchObject({ ok: false, rule: "malformed" });
  });

  it("fails closed on an unsupported policy version", () => {
    const result = validateSessionKeySpend({ policy: policy({ v: 2 }), spend: spend(), now: NOW });
    expect(result).toMatchObject({ ok: false, rule: "malformed" });
  });
});

describe("@paystage/session-key — the mandate mapping", () => {
  function mandate(overrides: Partial<Mandate> = {}): Mandate {
    return {
      v: 1,
      serial: "vch_0123456789abcdefghijkl",
      principal: "Northwind Ltd",
      agent: "shopping-agent-7",
      scope: {
        per_payment: "2.00",
        window_amount: "20.00",
        window_seconds: SESSION_KEY_WINDOW_SECONDS,
        allowed_payees: [PAYEE],
      },
      issued_at: "2026-11-01T00:00:00.000Z",
      expires_at: "2026-12-01T00:00:00.000Z",
      revocable: true,
      kid: "k-test",
      signature: "0xdeadbeef",
      ...overrides,
    };
  }

  const options = {
    account: "0xAFF8896610309d78AFcfbC94530A1Bd9225Ff2ff",
    key: { type: "p256" as const, public_key: `0x${"22".repeat(64)}` },
    asset: USDC,
    network: CAIP2_BASE_SEPOLIA,
  };

  it("maps the scope, expiry and payee list field for field", () => {
    const mapped = sessionKeyFromMandate(mandate(), options);

    expect(mapped).toEqual({
      v: 1,
      account: options.account,
      key: options.key,
      per_purchase: "2.00",
      per_24h: "20.00",
      payees: [PAYEE],
      expiry: "2026-12-01T00:00:00.000Z",
      network: CAIP2_BASE_SEPOLIA,
      asset: USDC,
    });
  });

  it("refuses to rescale a mandate window that is not 24h", () => {
    expect(() =>
      sessionKeyFromMandate(
        mandate({ scope: { per_payment: "2.00", window_amount: "20.00", window_seconds: 3600 } }),
        options,
      ),
    ).toThrow(/only carries a 86400s window/);
  });

  it("maps an omitted mandate allow-list to an empty list, which denies every payee", () => {
    const mapped = sessionKeyFromMandate(mandate({ scope: { per_payment: "1.00", window_amount: "5.00", window_seconds: 86_400 } }), options);
    expect(mapped.payees).toEqual([]);
    expect(validateSessionKeySpend({ policy: mapped, spend: spend(), now: NOW })).toMatchObject({
      ok: false,
      rule: "payee",
    });
  });
});

describe("@paystage/session-key — the per-day cap holds across mandates, not just within one (#1180)", () => {
  const options = {
    account: "0xAFF8896610309d78AFcfbC94530A1Bd9225Ff2ff",
    key: { type: "p256" as const, public_key: `0x${"22".repeat(64)}` },
    asset: USDC,
    network: CAIP2_BASE_SEPOLIA,
  };

  function mandateFor(overrides: Partial<Mandate> = {}): Mandate {
    return {
      v: 1,
      serial: "vch_aaaaaaaaaaaaaaaaaaaaaa",
      principal: "Northwind Ltd",
      agent: "shopping-agent-7",
      scope: {
        per_payment: "2.00",
        window_amount: "20.00",
        window_seconds: SESSION_KEY_WINDOW_SECONDS,
        allowed_payees: [PAYEE],
      },
      issued_at: "2026-11-01T00:00:00.000Z",
      expires_at: "2026-12-01T00:00:00.000Z",
      revocable: true,
      kid: "k-test",
      signature: "0xdeadbeef",
      ...overrides,
    };
  }

  function twoMandates(): [Mandate, Mandate] {
    return [
      mandateFor(),
      // A second mandate for the same principal, agent and account. It differs (payees/expiry) so it
      // installs as a distinct session-key policy; two identical policies would collapse to one digest.
      mandateFor({
        serial: "vch_bbbbbbbbbbbbbbbbbbbbbb",
        scope: {
          per_payment: "2.00",
          window_amount: "20.00",
          window_seconds: SESSION_KEY_WINDOW_SECONDS,
          allowed_payees: [PAYEE, OTHER],
        },
        expires_at: "2026-12-15T00:00:00.000Z",
      }),
    ];
  }

  it("counts spend under a sibling mandate's policy against the shared 24h window", () => {
    const [first, second] = twoMandates();
    const policyA = sessionKeyFromMandate(first, options);
    const policyB = sessionKeyFromMandate(second, options);
    const sharedHistory = [{ amount: "19000000", at: "2026-11-15T10:00:00.000Z" }];

    // B has no spend of its own, so an isolated check passes — the defect this group check closes.
    expect(validateSessionKeySpend({ policy: policyB, spend: spend(), now: NOW })).toMatchObject({ ok: true });

    // With the account-wide history, $19.00 under A leaves $1.00 and the $1.50 spend is refused.
    const grouped = validateSessionKeySpendAcrossMandates({
      policies: [policyA, policyB],
      policy: policyB,
      spend: spend(),
      history: sharedHistory,
      now: NOW,
    });
    expect(grouped).toMatchObject({ ok: false, rule: "per-24h" });
    if (!grouped.ok) {
      expect(grouped.reason).toContain("session-key.per-24h");
      expect(grouped.reason).toContain("20.5 USDC");
      expect(grouped.reason).toContain("per_24h 20.00 USDC");
    }
  });

  it("allows the payment that lands exactly on the shared cap (inclusive)", () => {
    const [first, second] = twoMandates();
    const policyA = sessionKeyFromMandate(first, options);
    const policyB = sessionKeyFromMandate(second, options);

    const result = validateSessionKeySpendAcrossMandates({
      policies: [policyA, policyB],
      policy: policyB,
      spend: spend({ amount: "1000000" }),
      history: [{ amount: "19000000", at: "2026-11-15T10:00:00.000Z" }],
      now: NOW,
    });
    expect(result).toMatchObject({ ok: true });
  });

  it("does not reset when a spend leaves the rolling window", () => {
    const [first, second] = twoMandates();
    const policyA = sessionKeyFromMandate(first, options);
    const policyB = sessionKeyFromMandate(second, options);

    const result = validateSessionKeySpendAcrossMandates({
      policies: [policyA, policyB],
      policy: policyB,
      spend: spend(),
      history: [{ amount: "19000000", at: "2026-11-14T12:00:00.000Z" }],
      now: NOW,
    });
    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a policy set that mixes accounts, assets or agent keys rather than sharing one budget", () => {
    const [first, second] = twoMandates();
    const policyA = sessionKeyFromMandate(first, options);
    const policyB = sessionKeyFromMandate(second, options);

    expect(
      validateSessionKeySpendAcrossMandates({
        policies: [policyA, policy({ account: "0x0000000000000000000000000000000000000001" })],
        policy: policyA,
        spend: spend(),
        now: NOW,
      }),
    ).toMatchObject({ ok: false, rule: "malformed" });

    expect(
      validateSessionKeySpendAcrossMandates({
        policies: [policyA, policy({ asset: OTHER })],
        policy: policyA,
        spend: spend(),
        now: NOW,
      }),
    ).toMatchObject({ ok: false, rule: "malformed" });

    expect(
      validateSessionKeySpendAcrossMandates({
        policies: [policyA, policy({ key: { type: "eoa", address: OTHER } })],
        policy: policyA,
        spend: spend(),
        now: NOW,
      }),
    ).toMatchObject({ ok: false, rule: "malformed" });

    expect(
      validateSessionKeySpendAcrossMandates({
        policies: [policyA, policyB],
        policy: policyA,
        spend: spend(),
        now: NOW,
      }),
    ).toMatchObject({ ok: true });
  });
});

describe("@paystage/session-key — the digest binds the policy", () => {
  it("is stable for the same policy and changes when a cap changes", async () => {
    const a = await sessionKeyDigest(policy());
    const b = await sessionKeyDigest(policy());
    const c = await sessionKeyDigest(policy({ per_purchase: "3.00" }));

    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });
});
