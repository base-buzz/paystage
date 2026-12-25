import { describe, expect, it } from "vitest";
import {
  evaluateMandate,
  evaluateMandateGroup,
  issue,
  networkLine,
  revoke,
  verify,
  type Mandate,
  type MandateScope,
  type Revocation,
} from "../src/index.js";

/**
 * Offline: keys are generated in-process, no network and no fixtures. The private key is passed as a
 * CryptoKey seam for tests; production callers use the PKCS#8 path shared with receipts.
 */

async function keypair(kid = "k-test") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid, use: "sig", alg: "ES256" } };
}

const SCOPE: MandateScope = {
  per_payment: "2.00",
  window_amount: "20.00",
  window_seconds: 86400,
};

const ISSUED = "2026-11-01T00:00:00.000Z";
const EXPIRES = "2026-12-01T00:00:00.000Z";
const NOW = new Date("2026-11-15T12:00:00.000Z");

async function signed(overrides: {
  scope?: MandateScope;
  principal?: string;
  agent?: string;
  expires_at?: string;
  revocable?: boolean;
  serial?: string;
} = {}): Promise<{ mandate: Mandate; keys: Awaited<ReturnType<typeof keypair>> }> {
  const keys = await keypair();
  const mandate = await issue(
    {
      principal: overrides.principal ?? "Northwind Ltd",
      agent: overrides.agent ?? "shopping-agent-7",
      serial: overrides.serial ?? "vch_0123456789abcdefghijkl",
      scope: overrides.scope ?? SCOPE,
      issued_at: ISSUED,
      expires_at: overrides.expires_at ?? EXPIRES,
      revocable: overrides.revocable,
    },
    { privateKey: keys.privateKey, kid: keys.jwk.kid as string, now: new Date(ISSUED) },
  );
  return { mandate, keys };
}

describe("@paystage/mandate — the envelope", () => {
  it("issues a signed mandate and verifies it against the published key", async () => {
    const { mandate, keys } = await signed();

    expect(mandate).toMatchObject({
      v: 1,
      serial: "vch_0123456789abcdefghijkl",
      principal: "Northwind Ltd",
      agent: "shopping-agent-7",
      scope: SCOPE,
      issued_at: ISSUED,
      expires_at: EXPIRES,
      revocable: true,
      kid: "k-test",
    });
    expect(mandate.signature.length).toBeGreaterThan(0);

    const result = await verify(mandate, { keys: [keys.jwk], now: NOW });
    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(result.mandate.serial).toBe(mandate.serial);
  });

  it("refuses to issue a mandate whose agent is its own principal, naming the reason", async () => {
    const keys = await keypair();
    await expect(
      issue(
        {
          principal: "shopping-agent-7",
          agent: "shopping-agent-7",
          scope: SCOPE,
          issued_at: ISSUED,
          expires_at: EXPIRES,
        },
        { privateKey: keys.privateKey, kid: "k-test" },
      ),
    ).rejects.toThrow(/permission slip the agent wrote for itself/);
  });

  it("reports an unsigned mandate as unsigned, never valid", async () => {
    const { mandate, keys } = await signed();
    const { signature: _signature, ...unsigned } = mandate;

    const result = await verify(unsigned, { keys: [keys.jwk], now: NOW });
    expect(result).toMatchObject({ ok: false, status: "unsigned" });
  });

  it("reports a changed scope as tampered", async () => {
    const { mandate, keys } = await signed();
    const tampered = { ...mandate, scope: { ...mandate.scope, per_payment: "200.00" } };

    const result = await verify(tampered, { keys: [keys.jwk], now: NOW });
    expect(result).toMatchObject({ ok: false, status: "tampered" });
    if (!result.ok) expect(result.reason).toMatch(/signature does not match/);
  });

  it("reports an unknown kid as unknown-kid, not as valid or tampered", async () => {
    const { mandate, keys } = await signed();
    const other = await keypair("k-other");

    const result = await verify(mandate, { keys: [other.jwk], now: NOW });
    expect(result).toMatchObject({ ok: false, status: "unknown-kid" });
    if (!result.ok) expect(result.reason).toMatch(/no key with kid "k-test"/);

    // A caller that explicitly pins one key with `jwk` has already chosen it; the kid cannot be
    // "unknown" when there is only one key to check against.
    const bare = { ...keys.jwk } as Record<string, unknown>;
    delete bare.kid;
    const viaBare = await verify(mandate, { jwk: bare, now: NOW });
    expect(viaBare).toMatchObject({ ok: true });
  });

  it("reports a signed mandate past expires_at as expired", async () => {
    const { mandate, keys } = await signed();
    const result = await verify(mandate, { keys: [keys.jwk], now: new Date("2026-12-02T00:00:00.000Z") });
    expect(result).toMatchObject({ ok: false, status: "expired" });
    if (!result.ok) expect(result.reason).toMatch(/expired/);
  });

  it("never throws on a non-object", async () => {
    for (const bad of [null, undefined, 42, "mandate", [], { v: 2 }]) {
      const result = await verify(bad, { now: NOW });
      expect(result.ok).toBe(false);
    }
  });
});

describe("@paystage/mandate — revocation is a separate signed statement", () => {
  it("revokes by signing a statement that names the serial, without touching the mandate", async () => {
    const { mandate, keys } = await signed();
    const before = mandate.signature;

    const revocation = await revoke(mandate, {
      privateKey: keys.privateKey,
      kid: "k-test",
      now: new Date("2026-11-15T00:00:00.000Z"),
      reason: "lost device",
    });

    expect(revocation.serial).toBe(mandate.serial);
    expect(revocation.reason).toBe("lost device");
    expect(mandate.signature).toBe(before);

    const result = await verify(mandate, { keys: [keys.jwk], revocations: [revocation], now: NOW });
    expect(result).toMatchObject({ ok: false, status: "revoked" });
    if (!result.ok) expect(result.reason).toMatch(/revoked at/);

    // The same mandate still verifies when the caller has not seen the revocation.
    expect(await verify(mandate, { keys: [keys.jwk], now: NOW })).toMatchObject({ ok: true });
  });

  it("refuses to read a mandate as live when the matching revocation is not validly signed", async () => {
    const { mandate, keys } = await signed();
    const revocation = await revoke(mandate, {
      privateKey: keys.privateKey,
      kid: "k-test",
      now: new Date("2026-11-15T00:00:00.000Z"),
    });
    const forged: Revocation = { ...revocation, serial: revocation.serial, revoked_at: "2026-11-20T00:00:00.000Z" };

    const result = await verify(mandate, { keys: [keys.jwk], revocations: [forged], now: NOW });
    expect(result).toMatchObject({ ok: false, status: "tampered" });
  });
});

describe("@paystage/mandate — the evaluator names the rule that failed", () => {
  const payment = { amount: "1500000", payee: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", decimals: 6, symbol: "USDC" };

  it("passes a payment inside the mandate", async () => {
    const { mandate } = await signed();
    const result = evaluateMandate({
      mandate,
      payment,
      history: [{ amount: "5000000", at: "2026-11-15T10:00:00.000Z" }],
      now: NOW,
    });

    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a payment above per_payment and names mandate.per-payment", async () => {
    const { mandate } = await signed();
    const result = evaluateMandate({
      mandate,
      payment: { ...payment, amount: "3000000" },
      now: NOW,
    });

    expect(result).toEqual(
      expect.objectContaining({
        ok: false,
        rule: "per-payment",
        reason: expect.stringContaining("mandate.per-payment"),
      }),
    );
    if (!result.ok) expect(result.reason).toMatch(/3 USDC exceeds per_payment 2\.00 USDC/);
  });

  it("refuses a payment that would breach the rolling window and names mandate.window", async () => {
    const { mandate } = await signed();
    const result = evaluateMandate({
      mandate,
      payment,
      history: [{ amount: "19000000", at: "2026-11-15T10:00:00.000Z" }],
      now: NOW,
    });

    expect(result).toMatchObject({ ok: false, rule: "window" });
    if (!result.ok) expect(result.reason).toContain("mandate.window");
  });

  it("does not count spend outside the window or at its boundary", async () => {
    const { mandate } = await signed();
    // The window is 86,400s, so a payment exactly at NOW - 86400s is excluded (half-open, matching velocity).
    const result = evaluateMandate({
      mandate,
      payment: { ...payment, amount: "2000000" },
      history: [{ amount: "19000000", at: "2026-11-14T12:00:00.000Z" }],
      now: NOW,
    });

    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a payee outside allowed_payees and names mandate.payee", async () => {
    const { mandate } = await signed({
      scope: { ...SCOPE, allowed_payees: ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"] },
    });
    const result = evaluateMandate({
      mandate,
      payment: { ...payment, payee: "0x0000000000000000000000000000000000000001" },
      now: NOW,
    });

    expect(result).toMatchObject({ ok: false, rule: "payee" });
    if (!result.ok) expect(result.reason).toContain("mandate.payee");
  });

  it("compares EVM allow-list entries case-insensitively", async () => {
    const { mandate } = await signed({
      scope: { ...SCOPE, allowed_payees: ["0x209693bc6afc0c5328ba36faf03c514ef312287c"] },
    });
    const result = evaluateMandate({ mandate, payment, now: NOW });
    expect(result).toMatchObject({ ok: true });
  });

  it("refuses an expired mandate and names mandate.expiry", async () => {
    const { mandate } = await signed();
    const result = evaluateMandate({
      mandate,
      payment,
      now: new Date("2026-12-02T00:00:00.000Z"),
    });

    expect(result).toMatchObject({ ok: false, rule: "expiry" });
    if (!result.ok) expect(result.reason).toContain("mandate.expiry");
  });

  it("refuses a revoked serial and names mandate.revoked", async () => {
    const { mandate, keys } = await signed();
    const revocation = await revoke(mandate, { privateKey: keys.privateKey, kid: "k-test", now: NOW });
    const result = evaluateMandate({ mandate, payment, revocations: [revocation], now: NOW });

    expect(result).toMatchObject({ ok: false, rule: "revoked" });
    if (!result.ok) expect(result.reason).toContain("mandate.revoked");
  });

  it("fails closed on an unreadable scope rather than passing", async () => {
    const { mandate } = await signed();
    const broken = { ...mandate, scope: { ...mandate.scope, per_payment: "two" } };
    const result = evaluateMandate({ mandate: broken, payment, now: NOW });

    expect(result).toMatchObject({ ok: false, rule: "malformed" });
  });
});

describe("@paystage/mandate — the per-day cap holds across mandates, not just within one (#1180)", () => {
  const payment = { amount: "1500000", payee: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", decimals: 6, symbol: "USDC" };
  const serialA = "vch_aaaaaaaaaaaaaaaaaaaaaa";
  const serialB = "vch_bbbbbbbbbbbbbbbbbbbbbb";
  const serialC = "vch_cccccccccccccccccccccc";

  async function twoAndThird() {
    const a = await signed({ serial: serialA });
    const b = await signed({ serial: serialB });
    const c = await signed({ serial: serialC, principal: "Other Ltd" });
    return { a: a.mandate, b: b.mandate, c: c.mandate };
  }

  it("refuses a payment that breaches $20/day only when spend under the sibling mandate is counted", async () => {
    const { a, b } = await twoAndThird();
    // $19.00 was spent under mandate A; mandate B has its own $20 window and no spend of its own.
    const history = [{ serial: serialA, amount: "19000000", at: "2026-11-15T10:00:00.000Z" }];

    // Evaluating B in isolation (its own empty ledger) passes — the defect this group closes.
    expect(
      evaluateMandate({ mandate: b, payment, history: [], now: NOW }),
    ).toMatchObject({ ok: true });

    // Evaluating B with the group's shared ledger counts A's $19 and refuses the $1.50 payment.
    const grouped = evaluateMandateGroup({
      mandate: b,
      group: [a, b],
      payment,
      history,
      now: NOW,
    });
    expect(grouped).toMatchObject({ ok: false, rule: "window" });
    if (!grouped.ok) {
      expect(grouped.reason).toContain("mandate.window");
      expect(grouped.reason).toContain("exceeds window_amount 20.00 USDC");
      expect(grouped.reason).toContain("20.5 USDC");
    }
  });

  it("allows the payment that lands exactly on the shared per-day cap (inclusive)", async () => {
    const { a, b } = await twoAndThird();
    const result = evaluateMandateGroup({
      mandate: b,
      group: [a, b],
      payment: { ...payment, amount: "1000000" },
      history: [{ serial: serialA, amount: "19000000", at: "2026-11-15T10:00:00.000Z" }],
      now: NOW,
    });

    expect(result).toMatchObject({ ok: true });
  });

  it("does not reset the day when a spend falls out of the rolling window", async () => {
    const { a, b } = await twoAndThird();
    const result = evaluateMandateGroup({
      mandate: b,
      group: [a, b],
      payment,
      history: [{ serial: serialA, amount: "19000000", at: "2026-11-14T12:00:00.000Z" }],
      now: NOW,
    });

    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a group that mixes principals, agents or window lengths instead of silently narrowing", async () => {
    const { a, b, c } = await twoAndThird();

    expect(
      evaluateMandateGroup({ mandate: b, group: [a, b, c], payment, history: [], now: NOW }),
    ).toMatchObject({ ok: false, rule: "malformed" });

    const otherAgent = await signed({ serial: serialC, agent: "another-agent" });
    expect(
      evaluateMandateGroup({ mandate: a, group: [a, otherAgent.mandate], payment, history: [], now: NOW }),
    ).toMatchObject({ ok: false, rule: "malformed" });

    const otherWindow = await signed({
      serial: serialC,
      scope: { ...SCOPE, window_seconds: 3600 },
    });
    expect(
      evaluateMandateGroup({ mandate: a, group: [a, otherWindow.mandate], payment, history: [], now: NOW }),
    ).toMatchObject({ ok: false, rule: "malformed" });
  });

  it("refuses history outside the group or a group missing the presented mandate, rather than under-counting", async () => {
    const { a, b } = await twoAndThird();

    expect(
      evaluateMandateGroup({
        mandate: b,
        group: [b],
        payment,
        history: [{ serial: serialA, amount: "19000000", at: "2026-11-15T10:00:00.000Z" }],
        now: NOW,
      }),
    ).toMatchObject({ ok: false, rule: "malformed" });

    expect(
      evaluateMandateGroup({
        mandate: b,
        group: [a],
        payment,
        history: [],
        now: NOW,
      }),
    ).toMatchObject({ ok: false, rule: "malformed" });
  });

  it("still enforces the presented mandate's own per-payment, payee, expiry and revocation rules", async () => {
    const { a, b } = await twoAndThird();
    const group = [a, b];

    expect(
      evaluateMandateGroup({
        mandate: b,
        group,
        payment: { ...payment, amount: "3000000" },
        now: NOW,
      }),
    ).toMatchObject({ ok: false, rule: "per-payment" });

    expect(
      evaluateMandateGroup({
        mandate: b,
        group,
        payment,
        now: new Date("2026-12-02T00:00:00.000Z"),
      }),
    ).toMatchObject({ ok: false, rule: "expiry" });
  });
});

describe("@paystage/mandate — allowed_networks (#1037)", () => {
  it("issues a mandate carrying CAIP-2 ids and verifies them inside the signature", async () => {
    const scope: MandateScope = { ...SCOPE, allowed_networks: ["eip155:8453", "solana:*"] };
    const { mandate, keys } = await signed({ scope });

    expect(mandate.scope.allowed_networks).toEqual(["eip155:8453", "solana:*"]);
    const result = await verify(mandate, { keys: [keys.jwk], now: NOW });
    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(result.mandate.scope.allowed_networks).toEqual(["eip155:8453", "solana:*"]);
  });

  it("labels the plan's networks and prints an empty or absent list as nothing", () => {
    expect(networkLine(["eip155:8453", "solana:*", "eip155:42161", "eip155:137"])).toBe(
      "Base · Solana · Arbitrum One · Polygon PoS",
    );
    expect(networkLine(["eip155:999999"])).toBe("eip155:999999");
    expect(networkLine([])).toBeNull();
    expect(networkLine(undefined)).toBeNull();
  });

  it("refuses a non-CAIP-2 value and an empty list at issue time", async () => {
    await expect(signed({ scope: { ...SCOPE, allowed_networks: ["Base"] } })).rejects.toThrow(/allowed_networks/);
    await expect(signed({ scope: { ...SCOPE, allowed_networks: [] } })).rejects.toThrow(/allowed_networks/);
  });

  it("reports a signed object with an unreadable network list as malformed", async () => {
    const { mandate, keys } = await signed();
    const broken = { ...mandate, scope: { ...mandate.scope, allowed_networks: ["not-a-network"] } };
    const result = await verify(broken, { keys: [keys.jwk], now: NOW });

    expect(result).toMatchObject({ ok: false, status: "malformed" });
    if (!result.ok) expect(result.reason).toContain("allowed_networks");
  });
});
