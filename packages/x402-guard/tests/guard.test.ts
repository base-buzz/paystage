import { describe, it, expect, vi } from "vitest";
import { guardFetch, decodePaymentRequiredHeader } from "../src/index.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0x1111111111111111111111111111111111111111";
const OTHER_PAY_TO = "0x2222222222222222222222222222222222222222";

const policy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_pay_to: [PAY_TO],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

function challenge(amount: string, payTo = PAY_TO): Response {
  const body = {
    x402Version: 2,
    resource: { url: "https://api.example.com/paid" },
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
    headers: { "payment-required": btoa(JSON.stringify(body)) },
  });
}

const paidOk = () => new Response("paid", { status: 200 });

describe("guardFetch", () => {
  it("pays when the policy allows it, and stamps the verdict", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge("2000") as never, { policy, wrap: wrap as never });
    const res = await guarded("https://api.example.com/paid");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(wrap).toHaveBeenCalledOnce();
  });

  it("refuses an unknown payee and never reaches the wallet", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge("2000", OTHER_PAY_TO) as never, {
      policy,
      wrap: wrap as never,
    });
    const res = await guarded("https://api.example.com/paid");
    expect(res.status).toBe(402); // the real challenge, not a manufactured error
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("refuses a zero-address payee even when the allow-list names it", async () => {
    const zero = "0x0000000000000000000000000000000000000000";
    const zeroPolicy = { ...policy, allowed_pay_to: [zero] };
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge("2000", zero) as never, {
      policy: zeroPolicy,
      wrap: wrap as never,
    });
    const res = await guarded("https://api.example.com/paid");
    expect(res.status).toBe(402);
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(res.headers.get("x-paystage-reason-codes")).toMatch(/non-receivable|zero/i);
    expect(wrap).not.toHaveBeenCalled();
  });

  it("refuses an amount over the cap", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge("99000000") as never, { policy, wrap: wrap as never });
    const res = await guarded("https://api.example.com/paid");
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("does not wrap a non-402 response at all", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => new Response("free", { status: 200 }) as never, {
      policy,
      wrap: wrap as never,
    });
    const res = await guarded("https://api.example.com/free");
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(res.headers.get("x-paystage-reason-codes")).toBe("no_payment_required");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("refuses rather than guessing when the challenge cannot be read", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(
      async () => new Response("nonsense", { status: 402, headers: { "payment-required": "!!!not-base64!!!" } }) as never,
      { policy, wrap: wrap as never },
    );
    const res = await guarded("https://api.example.com/paid");
    expect(res.headers.get("x-paystage-verdict")).toBe("review");
    expect(res.headers.get("x-paystage-reason-codes")).toBe("unreadable_challenge");
    expect(wrap).not.toHaveBeenCalled();
  });


  it("refuses an unreadable challenge, which is a review without a step-up", async () => {
    // #1032: a review with no step_up has no headless answer, so it refuses. This path used to return early and
    // never reach the wallet, which was the right outcome for the wrong reason; it is now the same rule as any review.
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(
      async () => new Response("nonsense", { status: 402, headers: { "payment-required": "!!!not-base64!!!" } }) as never,
      { policy, wrap: wrap as never, onReview: "refuse" },
    );
    const res = await guarded("https://api.example.com/paid");
    expect(res.headers.get("x-paystage-verdict")).toBe("review");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("refuses a review with no step_up even when onReview is a blanket pay (#1032)", async () => {
    // A genuine review: an unknown payee under a policy that says review rather than deny. The point is that
    // `onReview: "pay"` is not an answer to "which pre-authorised instrument covers this payee and amount?".
    const reviewPolicy = { ...policy, allowed_pay_to: [OTHER_PAY_TO], unknown_payee: "review" };
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(
      async () => challenge("10000", PAY_TO) as never,
      { policy: reviewPolicy, wrap: wrap as never, onReview: "pay" },
    );
    const res = await guarded("https://api.example.com/paid");
    expect(res.headers.get("x-paystage-verdict")).toBe("review");
    expect(res.headers.get("x-paystage-reason-codes")).toContain("stepup_absent");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("refuses a review with no step_up when onReview is omitted, despite the old pay default (#1032)", async () => {
    const reviewPolicy = { ...policy, allowed_pay_to: [OTHER_PAY_TO], unknown_payee: "review" };
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(
      async () => challenge("10000", PAY_TO) as never,
      { policy: reviewPolicy, wrap: wrap as never },
    );
    const res = await guarded("https://api.example.com/paid");
    expect(res.headers.get("x-paystage-verdict")).toBe("review");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("rejects an invalid policy at construction rather than at payment time", () => {
    expect(() => guardFetch(async () => new Response(), { policy: { nonsense: true } })).toThrow(/invalid policy/);
  });

  it("decodes the v2 header", () => {
    const decoded = decodePaymentRequiredHeader(btoa(JSON.stringify({ x402Version: 2 }))) as { x402Version: number };
    expect(decoded.x402Version).toBe(2);
  });
});
