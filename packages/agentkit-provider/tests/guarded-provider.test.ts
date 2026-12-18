/**
 * The gate, as AgentKit would run it.
 *
 * Every case drives the real `x402Client` that the provider subclass returns, with a stub scheme
 * standing in for `registerExactEvmScheme`. The scheme's `createPaymentPayload` is the signing
 * event, so each assertion is about a counter: **zero means the payment was never signed**, which is
 * the only thing that matters about a refusal. No wallet, no chain, no network.
 *
 * The four required cases: `do_not_pay` never reaches signing; a hook that throws never reaches
 * signing; a hook that times out never reaches signing; `pay` reaches it exactly once.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { EvmWalletProvider, X402ActionProvider } from "@coinbase/agentkit";
import { __setStubScheme, __resetStubScheme, X402_ACTION_NAMES } from "./fixtures/agentkit.js";
import { GuardedX402ActionProvider, guardedX402ActionProvider } from "../src/index.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0xc64a71e150cd21ebc4b12695850bed6b067743bc";
const UNKNOWN_PAYEE = "0x1111111111111111111111111111111111111111";
const NETWORK = "eip155:8453";

const policy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: NETWORK }],
  allowed_networks: [NETWORK],
  allowed_pay_to: [PAY_TO],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

class StubWallet extends EvmWalletProvider {
  toSigner() {
    return { address: PAY_TO, signTypedData: async () => "0x00" };
  }
  getNetwork() {
    return { networkId: "base-mainnet" };
  }
}

function paymentRequired(amountAtomic: string, payTo = PAY_TO) {
  const requirements = {
    scheme: "exact",
    network: NETWORK,
    amount: amountAtomic,
    asset: USDC,
    payTo,
    maxTimeoutSeconds: 300,
  };
  return {
    x402Version: 2,
    resource: { url: "https://api.example.com/paid", mimeType: "application/json" },
    accepts: [requirements],
  };
}

let signCount = 0;

beforeEach(() => {
  signCount = 0;
  __setStubScheme(() => ({
    scheme: "exact",
    network: NETWORK,
    createPaymentPayload: async () => {
      signCount += 1;
      return { x402Version: 2, payload: { signature: "0xstub" } };
    },
    findDefaultAsset: (asset) =>
      asset.toLowerCase() === USDC.toLowerCase() ? { asset: USDC, symbol: "USDC", decimals: 6 } : undefined,
  }));
});

/** Build a provider, then the client it would hand to `wrapFetchWithPayment`. */
async function clientFor(options: Parameters<typeof guardedX402ActionProvider>[0]) {
  const provider = guardedX402ActionProvider(options);
  return provider.createX402Client(new StubWallet());
}

describe("guarded x402 provider", () => {
  it("is the same provider: same class, same action names, nothing redefined", () => {
    const provider = guardedX402ActionProvider({ policy });
    expect(provider).toBeInstanceOf(X402ActionProvider);
    expect(provider.name).toBe("x402");
    expect(provider.getActions().map((a) => a.name)).toEqual([...X402_ACTION_NAMES]);

    // Only the client factory is overridden; every action method is inherited untouched.
    const own = Object.getOwnPropertyNames(GuardedX402ActionProvider.prototype).filter(
      (name) => name !== "constructor",
    );
    expect(own).toEqual(["createX402Client"]);
  });

  it("refuses to be constructed without a policy", () => {
    expect(() => guardedX402ActionProvider({} as never)).toThrow(/requires a policy/);
  });

  it("pays once when the policy allows the payment", async () => {
    const verdicts: string[] = [];
    const client = await clientFor({ policy, onVerdict: (v) => verdicts.push(v.verdict) });
    const payload = await client.createPaymentPayload(paymentRequired("10000"));
    expect(signCount).toBe(1);
    expect((payload as { x402Version: number }).x402Version).toBe(2);
    expect(verdicts).toEqual(["pay"]);
  });

  it("do_not_pay never reaches signing: over the spend cap", async () => {
    const verdicts: Array<{ verdict: string; reasonCodes: string[] }> = [];
    const client = await clientFor({
      policy,
      onVerdict: (v) => verdicts.push({ verdict: v.verdict, reasonCodes: v.reasonCodes }),
    });
    await expect(client.createPaymentPayload(paymentRequired("900000"))).rejects.toThrow(
      /Payment creation aborted/,
    );
    expect(signCount).toBe(0);
    expect(verdicts[0]?.verdict).toBe("do_not_pay");
  });

  it("do_not_pay never reaches signing: payee not on the allowlist", async () => {
    const client = await clientFor({ policy });
    await expect(client.createPaymentPayload(paymentRequired("10000", UNKNOWN_PAYEE))).rejects.toThrow(
      /Payment creation aborted/,
    );
    expect(signCount).toBe(0);
  });

  it("a hook that throws never reaches signing", async () => {
    const client = await clientFor({
      policy,
      check: async () => {
        throw new Error("policy service unreachable");
      },
    });
    await expect(client.createPaymentPayload(paymentRequired("10000"))).rejects.toThrow(
      /Payment creation aborted/,
    );
    expect(signCount).toBe(0);
  });

  it("a hook that times out never reaches signing", async () => {
    const started = Date.now();
    const client = await clientFor({
      policy,
      timeoutMs: 25,
      check: () => new Promise<never>(() => {}),
    });
    await expect(client.createPaymentPayload(paymentRequired("10000"))).rejects.toThrow(
      /paystage_check_timeout/,
    );
    expect(signCount).toBe(0);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("a hook that returns an unrecognisable value never reaches signing", async () => {
    // Silence is not permission: `void` without a `pay` verdict must abort.
    const client = await clientFor({ policy, check: async () => undefined });
    await expect(client.createPaymentPayload(paymentRequired("10000"))).rejects.toThrow(
      /paystage_unparseable_decision/,
    );
    expect(signCount).toBe(0);
  });

  it("never lets a blanket onReview: pay authorise a review (#1032)", async () => {
    // A policy that asks for review on an unknown payee. A review is a question, and this provider holds
    // no pre-authorised instrument, so both the default and an explicit "pay" refuse before signing.
    const reviewPolicy = { ...policy, unknown_payee: "review" as const };

    const byDefault = await clientFor({ policy: reviewPolicy });
    await expect(byDefault.createPaymentPayload(paymentRequired("10000", UNKNOWN_PAYEE))).rejects.toThrow(
      /Payment creation aborted/,
    );
    expect(signCount).toBe(0);

    const optedIn = await clientFor({ policy: reviewPolicy, onReview: "pay" });
    await expect(optedIn.createPaymentPayload(paymentRequired("10000", UNKNOWN_PAYEE))).rejects.toThrow(
      /Payment creation aborted/,
    );
    expect(signCount).toBe(0);
  });
});
