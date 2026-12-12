import { describe, expect, it, vi } from "vitest";
import { issue, type Mandate, type MandateScope } from "@paystage/mandate";
import { evaluateBeforeCreation, paystageClientHook, type ClientHookOptions } from "../src/client-hook.js";
import { guardFetch } from "../src/index.js";
import { MANDATE_REASON_CODES } from "../src/mandate-step-up.js";

/**
 * #1041 — a policy `step_up` naming `pre_signed_allowance` lets the client present a mandate, and the
 * guard verifies it with `@paystage/mandate` and checks the challenge against its scope before paying.
 *
 * Every test here is offline: the signer is an in-process P-256 key, the mandate is issued by the real
 * package, and the only network is none. The refusals are asserted by their stable code, and the
 * "never signs" tests count a signer that the guard must not reach.
 */

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const OTHER_ASSET = "0x2222222222222222222222222222222222222222";
const PAY_TO = "0x1111111111111111111111111111111111111111";
const OTHER_PAY_TO = "0x3333333333333333333333333333333333333333";

const policy = {
  version: 1,
  max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  allowed_pay_to: [PAY_TO],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
  // Only the answer under test: a review must be answered by the pre-signed allowance, not by
  // `onReview` (whose default is `pay`).
  step_up: {
    amount_above: { value: "0.01", asset: "USDC", decimals: 6 },
    answers: ["pre_signed_allowance"],
  },
};

const ctx = (overrides: { amount?: string; payTo?: string; asset?: string; network?: string } = {}) => {
  const requirements = {
    scheme: "exact",
    network: overrides.network ?? "eip155:8453",
    amount: overrides.amount ?? "20000", // 0.02 USDC — above the step_up threshold, under the cap
    asset: overrides.asset ?? USDC,
    payTo: overrides.payTo ?? PAY_TO,
    maxTimeoutSeconds: 300,
  };
  return {
    paymentRequired: { x402Version: 2, accepts: [requirements] },
    selectedRequirements: requirements,
  };
};

async function keypair(kid = "k-test") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid, use: "sig", alg: "ES256" } };
}

type Keys = Awaited<ReturnType<typeof keypair>>;

const SCOPE: MandateScope = {
  per_payment: "0.05",
  window_amount: "1.00",
  window_seconds: 86400,
  allowed_payees: [PAY_TO],
};

async function signed(
  keys: Keys,
  scope: MandateScope = SCOPE,
  expires_at = "2035-01-01T00:00:00.000Z",
  issued_at = "2026-01-01T00:00:00.000Z",
): Promise<Mandate> {
  return issue(
    {
      principal: "Northwind Ltd",
      agent: "shopping-agent-7",
      scope,
      serial: "vch_0123456789abcdefghijkl",
      issued_at,
      expires_at,
    },
    { privateKey: keys.privateKey, kid: keys.jwk.kid as string, now: new Date(issued_at) },
  );
}

function options(mandate: Mandate | undefined, keys: Keys, extra: Partial<ClientHookOptions> = {}): ClientHookOptions {
  return {
    policy,
    onVerdict: extra.onVerdict,
    ...(mandate === undefined
      ? {}
      : { mandate: mandate as never, mandateKeys: [keys.jwk] as never }),
    ...extra,
  };
}

function reasonOf(out: Awaited<ReturnType<typeof evaluateBeforeCreation>>): string {
  return out && "reason" in out ? out.reason : "";
}

/** A fake x402 client whose signer is counted: an aborted hook must never reach it. */
function countingClient(options: ClientHookOptions) {
  const hook = paystageClientHook(options);
  let signerCalls = 0;
  return {
    get signerCalls() {
      return signerCalls;
    },
    async createPayload(context: unknown) {
      const outcome = (await hook(context)) as { abort?: boolean; reason?: string } | undefined;
      if (outcome?.abort) return { aborted: true, reason: outcome.reason };
      signerCalls += 1;
      return { aborted: false, reason: null };
    },
  };
}

function challenge(amount = "20000"): Response {
  const body = {
    x402Version: 2,
    resource: { url: "https://api.example.com/paid" },
    accepts: [{ scheme: "exact", network: "eip155:8453", amount, asset: USDC, payTo: PAY_TO, maxTimeoutSeconds: 300 }],
  };
  return new Response("{}", {
    status: 402,
    headers: { "payment-required": btoa(JSON.stringify(body)) },
  });
}

const paidOk = () => new Response("paid", { status: 200 });

describe("pre_signed_allowance step-up (#1041)", () => {
  it("pays when a signed, in-scope mandate answers the step-up", async () => {
    const keys = await keypair();
    const mandate = await signed(keys);
    const verdicts: Array<{ verdict: string; reasonCodes: string[] }> = [];

    const out = await evaluateBeforeCreation(ctx(), options(mandate, keys, {
      onVerdict: (v) => verdicts.push({ verdict: v.verdict, reasonCodes: v.reasonCodes }),
    }));

    expect(out).toBeUndefined();
    expect(verdicts.at(-1)?.verdict).toBe("pay");
    expect(verdicts.at(-1)?.reasonCodes.join(" ")).toContain(MANDATE_REASON_CODES.answered);
  });

  it("refuses a tampered signature and never reaches the signer", async () => {
    const keys = await keypair();
    const other = await keypair(); // same kid, different key: the signature does not match
    const mandate = await signed(keys);
    const client = countingClient(options(mandate, other));

    const result = await client.createPayload(ctx());

    expect(result).toMatchObject({ aborted: true });
    expect(result.reason).toContain(MANDATE_REASON_CODES.signatureInvalid);
    expect(client.signerCalls).toBe(0);
  });

  it("refuses a payee outside the mandate's allowed_payees", async () => {
    const keys = await keypair();
    const mandate = await signed(keys, { ...SCOPE, allowed_payees: [OTHER_PAY_TO] });

    const out = await evaluateBeforeCreation(ctx(), options(mandate, keys));

    expect(reasonOf(out)).toContain(MANDATE_REASON_CODES.payeeMismatch);
  });

  it("refuses an amount above the mandate's per_payment ceiling", async () => {
    const keys = await keypair();
    const mandate = await signed(keys, { ...SCOPE, per_payment: "0.001" });

    const out = await evaluateBeforeCreation(ctx(), options(mandate, keys));

    expect(reasonOf(out)).toContain(MANDATE_REASON_CODES.amountMismatch);
  });

  it("refuses an asset the policy did not pre-authorise, with its own reason", async () => {
    const keys = await keypair();
    const mandate = await signed(keys);

    const out = await evaluateBeforeCreation(ctx({ asset: OTHER_ASSET }), options(mandate, keys));

    expect(reasonOf(out)).toContain(MANDATE_REASON_CODES.assetMismatch);
  });

  it("refuses a network the policy did not pre-authorise, with its own reason", async () => {
    const keys = await keypair();
    const mandate = await signed(keys);

    const out = await evaluateBeforeCreation(ctx({ network: "eip155:84532" }), options(mandate, keys));

    expect(reasonOf(out)).toContain(MANDATE_REASON_CODES.networkMismatch);
  });

  it("refuses an expired mandate", async () => {
    const keys = await keypair();
    const mandate = await signed(keys, SCOPE, "2020-01-01T00:00:00.000Z", "2019-01-01T00:00:00.000Z");

    const out = await evaluateBeforeCreation(ctx(), options(mandate, keys));

    expect(reasonOf(out)).toContain(MANDATE_REASON_CODES.expired);
  });

  it("refuses a payment that pushes the mandate's rolling window over its amount", async () => {
    const keys = await keypair();
    const mandate = await signed(keys, { ...SCOPE, window_amount: "0.025" });

    const out = await evaluateBeforeCreation(ctx(), {
      ...options(mandate, keys),
      mandateSpend: [{ amount: "20000", at: new Date().toISOString() }],
    });

    expect(reasonOf(out)).toContain(MANDATE_REASON_CODES.windowExceeded);
  });

  it("refuses when the step-up offers pre_signed_allowance but no mandate is supplied", async () => {
    const keys = await keypair();
    const client = countingClient(options(undefined, keys));

    const result = await client.createPayload(ctx());

    expect(result).toMatchObject({ aborted: true });
    expect(result.reason).toContain(MANDATE_REASON_CODES.missing);
    expect(client.signerCalls).toBe(0);
  });

  it("refuses rather than guessing when no key was supplied to check the signature", async () => {
    const keys = await keypair();
    const mandate = await signed(keys);

    const out = await evaluateBeforeCreation(ctx(), { policy, mandate: mandate as never });

    expect(reasonOf(out)).toContain(MANDATE_REASON_CODES.unverifiable);
  });

  it("guardFetch never calls wrap when the mandate's signature does not verify", async () => {
    const keys = await keypair();
    const other = await keypair();
    const mandate = await signed(keys);
    const wrap = vi.fn(() => async () => paidOk());

    const guarded = guardFetch(async () => challenge() as never, {
      policy,
      mandate: mandate as never,
      mandateKeys: [other.jwk] as never,
      wrap: wrap as never,
    });
    const res = await guarded("https://api.example.com/paid");

    expect(res.status).toBe(402);
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(res.headers.get("x-paystage-reason-codes")).toContain(MANDATE_REASON_CODES.signatureInvalid);
    expect(wrap).not.toHaveBeenCalled();
  });

  it("guardFetch pays when a verified, in-scope mandate answers the step-up", async () => {
    const keys = await keypair();
    const mandate = await signed(keys);
    const wrap = vi.fn(() => async () => paidOk());

    const guarded = guardFetch(async () => challenge() as never, {
      policy,
      mandate: mandate as never,
      mandateKeys: [keys.jwk] as never,
      wrap: wrap as never,
    });
    const res = await guarded("https://api.example.com/paid");

    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(res.headers.get("x-paystage-reason-codes")).toContain(MANDATE_REASON_CODES.answered);
    expect(wrap).toHaveBeenCalledOnce();
  });
});
