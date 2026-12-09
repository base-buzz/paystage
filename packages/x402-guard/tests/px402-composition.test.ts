import { beforeEach, describe, expect, it, vi } from "vitest";
import { makePayment } from "@prxvt/sdk";
import { createGuardedPx402Fetch } from "./fixtures/px402-composition.js";

/**
 * Row #399: can `guardFetch` sit in front of a px402 payment and refuse it before signing?
 *
 * `@prxvt/sdk@1.0.2` exposes `makePayment(note, recipient, amount)` as a public step, so the guard
 * can run first and the signing call can be the thing it gates. These tests use the recording stub
 * in `tests/stubs/prxvt-sdk.ts` (aliased to `@prxvt/sdk`) — no real SDK is installed, and nothing
 * here reaches px402's runtime or ZK path.
 */

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const RECIPIENT = "0x1111111111111111111111111111111111111111";
const OTHER_PAYEE = "0x2222222222222222222222222222222222222222";

const policy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_pay_to: [RECIPIENT],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const payment = {
  note: "px402-composition-test",
  recipient: RECIPIENT,
  amount: "2000",
};

function challenge(amount = payment.amount, payTo = payment.recipient): Response {
  const body = {
    x402Version: 2,
    resource: { url: "https://api.px402.example/paid" },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount,
        asset: USDC,
        payTo,
        maxTimeoutSeconds: 300,
      },
    ],
  };
  return new Response("{}", {
    status: 402,
    headers: { "payment-required": Buffer.from(JSON.stringify(body)).toString("base64") },
  });
}

beforeEach(() => {
  vi.mocked(makePayment).mockClear();
});

describe("guardFetch + px402 makePayment composition", () => {
  it("refuses do_not_pay and never calls makePayment", async () => {
    const onVerdict = vi.fn();
    const guarded = createGuardedPx402Fetch(payment, {
      // The challenge asks a different payee than the one the caller intended to pay; the policy
      // allows only RECIPIENT, so the guard's decision is do_not_pay.
      fetchImpl: (async () => challenge(payment.amount, OTHER_PAYEE)) as typeof fetch,
      policy,
      onVerdict,
    });

    const res = await guarded("https://api.px402.example/paid");

    expect(res.status).toBe(402); // the real challenge, not a manufactured payment
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(onVerdict).toHaveBeenCalledWith(expect.objectContaining({ verdict: "do_not_pay" }));

    // THE PROOF: the signing step was never reached.
    expect(makePayment).not.toHaveBeenCalled();
    expect(makePayment).toHaveBeenCalledTimes(0);
  });

  it("pays once when the decision is pay, signing the same note/recipient/amount", async () => {
    const guarded = createGuardedPx402Fetch(payment, {
      fetchImpl: (async () => challenge()) as typeof fetch,
      policy,
    });

    const res = await guarded("https://api.px402.example/paid");

    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");

    // THE PROOF: exactly one signing call, with the reviewed arguments.
    expect(makePayment).toHaveBeenCalledTimes(1);
    expect(makePayment).toHaveBeenCalledWith(payment.note, payment.recipient, payment.amount);

    await expect(res.json()).resolves.toMatchObject({
      stub: true,
      note: payment.note,
      recipient: payment.recipient,
      amount: payment.amount,
    });
  });

  it("refuses before signing when the approved challenge and makePayment arguments disagree", async () => {
    const guarded = createGuardedPx402Fetch(payment, {
      // Both payees are allowed, so the guard itself says pay; the composition must still refuse
      // because makePayment would sign RECIPIENT while the challenge approved OTHER_PAYEE.
      fetchImpl: (async () => challenge(payment.amount, OTHER_PAYEE)) as typeof fetch,
      policy: { ...policy, allowed_pay_to: [RECIPIENT, OTHER_PAYEE] },
      onReview: "refuse",
    });

    await expect(guarded("https://api.px402.example/paid")).rejects.toThrow(
      /refusing px402 payment/,
    );
    expect(makePayment).not.toHaveBeenCalled();
  });
});
