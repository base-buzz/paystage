import { describe, it, expect, vi } from "vitest";
import { guardFetch } from "../src/index.js";
import { evaluateBeforeCreation } from "../src/client-hook.js";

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

const requirements = (amount = "2000", payTo = PAY_TO) => ({
  scheme: "exact",
  network: "eip155:8453",
  amount,
  asset: USDC,
  payTo,
  maxTimeoutSeconds: 300,
});

function challenge(amount = "2000", payTo = PAY_TO): Response {
  const body = {
    x402Version: 2,
    resource: { url: "https://api.example.com/paid" },
    accepts: [requirements(amount, payTo)],
  };
  return new Response("{}", {
    status: 402,
    headers: { "payment-required": btoa(JSON.stringify(body)) },
  });
}

/** An `_x402-payto` TXT record for `address`, carrying a signature field like a signed proof. */
function paytoRecord(address: string): string {
  return `"v=x402payto1; n=eip155; a=${address}; d=2026-12-01; s=0x${"ab".repeat(65)}"`;
}

/**
 * Stub for everything `x402-trust-guard` does in free mode: DNS-over-HTTPS, the seller's optional
 * forwarded-list file, and the board's public seller file. No real network is touched.
 */
function trustFetch(record: string) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("https://doh.example/")) {
      return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 16, TTL: 300, data: record }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/.well-known/x402-payto.json")) return new Response("", { status: 404 });
    if (url.startsWith("https://board.example/")) return new Response("", { status: 404 });
    throw new Error(`unexpected trust-guard fetch: ${url}`);
  }) as unknown as typeof fetch;
}

const trustGuard = (record: string) => ({
  fetch: trustFetch(record),
  board: "https://board.example/",
  doh: "https://doh.example/dns-query",
});

describe("payout-proof identity check", () => {
  it("refuses a 402 whose signed _x402-payto DNS proof does not cover payTo, naming the mismatch", async () => {
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const guarded = guardFetch(async () => challenge() as never, {
      policy,
      wrap: wrap as never,
      // The seller's proof exists in eip155 and lists a different address.
      trustGuard: trustGuard(paytoRecord(OTHER_PAY_TO)),
    });

    const res = await guarded("https://api.example.com/paid");

    expect(res.status).toBe(402);
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    const reasons = res.headers.get("x-paystage-reason-codes") ?? "";
    expect(reasons).toContain("payout proof mismatch");
    expect(reasons).toContain("api.example.com");
    expect(reasons).toContain(PAY_TO);
    expect(reasons).toContain("dns_outcome=mismatch");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("pays when the seller's _x402-payto DNS proof lists payTo", async () => {
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const guarded = guardFetch(async () => challenge() as never, {
      policy,
      wrap: wrap as never,
      trustGuard: trustGuard(paytoRecord(PAY_TO)),
    });

    const res = await guarded("https://api.example.com/paid");

    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(wrap).toHaveBeenCalledOnce();
  });

  it("leaves the verdict unchanged and makes no network call when trustGuard is off", async () => {
    // A global fetch that would report a proof mismatch if anything consulted it. Off is the default,
    // so the guard must pay, and must never touch DNS/board/global fetch.
    const globalFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("dns-query")) {
        return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 16, TTL: 300, data: paytoRecord(OTHER_PAY_TO) }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("", { status: 404 });
    });
    vi.stubGlobal("fetch", globalFetch);
    try {
      const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
      const guarded = guardFetch(async () => challenge() as never, { policy, wrap: wrap as never });

      const res = await guarded("https://api.example.com/paid");

      expect(res.headers.get("x-paystage-verdict")).toBe("pay");
      expect(res.headers.get("x-paystage-reason-codes")).toBeNull();
      expect(wrap).toHaveBeenCalledOnce();
      expect(globalFetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses through the @x402/core client hook with the same proof-mismatch reason", async () => {
    const context = {
      paymentRequired: {
        x402Version: 2,
        resource: { url: "https://api.example.com/paid" },
        accepts: [requirements()],
      },
      selectedRequirements: requirements(),
    };

    const out = await evaluateBeforeCreation(context, {
      policy,
      trustGuard: trustGuard(paytoRecord(OTHER_PAY_TO)),
    });

    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) {
      expect(out.reason).toContain("payout proof mismatch");
      expect(out.reason).toContain(PAY_TO);
      expect(out.reason).toContain("dns_outcome=mismatch");
    }
  });

  it("the client hook makes no network call when trustGuard is off", async () => {
    const globalFetch = vi.fn(async () => new Response("", { status: 404 }));
    vi.stubGlobal("fetch", globalFetch);
    try {
      const context = {
        paymentRequired: {
          x402Version: 2,
          resource: { url: "https://api.example.com/paid" },
          accepts: [requirements()],
        },
        selectedRequirements: requirements(),
      };
      const out = await evaluateBeforeCreation(context, { policy });
      expect(out).toBeUndefined();
      expect(globalFetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
