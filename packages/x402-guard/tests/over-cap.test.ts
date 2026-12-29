import { describe, expect, it, vi } from "vitest";
import { guardFetch, type GuardVerdict } from "../src/index.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0x1111111111111111111111111111111111111111";

/** One policy that permits the over-cap quote, so the only question is whether the warning is additive. */
const policy = {
  version: 1,
  max_amount: { value: "20.00", asset: "USDC", decimals: 6 },
  allowed_pay_to: [PAY_TO],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

function challenge(resource: string, amount: string): Response {
  const body = {
    x402Version: 2,
    resource: { url: resource },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount,
        asset: USDC,
        payTo: PAY_TO,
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

describe("#1854 guardFetch warns before signing on an over-cap request body", () => {
  it("names the field, cap and quoted amount, and still pays — the warning never blocks", async () => {
    const warningsSeen: Array<{ field: string; cap: number; value: number; amountUsd: string | null; message: string }> = [];
    const verdicts: GuardVerdict[] = [];
    const order: string[] = [];
    const wrap = vi.fn(() => {
      order.push("wrap");
      return async () => paidOk();
    });
    const guarded = guardFetch(
      async () => challenge("https://x402.orthogonal.com/scrapegraphai/api/search", "2000000") as never,
      {
        policy,
        wrap: wrap as never,
        onOverCap: (warnings) => {
          order.push("warn");
          warningsSeen.push(...warnings);
        },
        onVerdict: (verdict) => verdicts.push(verdict),
      },
    );
    const res = await guarded("https://x402.orthogonal.com/scrapegraphai/api/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "web scraping with python", numResults: 200 }),
    });

    expect(res.status).toBe(200);
    expect(wrap).toHaveBeenCalledOnce();
    // Warned before the wrapper that signs.
    expect(order).toEqual(["warn", "wrap"]);
    expect(warningsSeen).toHaveLength(1);
    expect(warningsSeen[0]).toMatchObject({
      field: "numResults",
      value: 200,
      cap: 20,
      amountUsd: "$2.00",
    });
    expect(warningsSeen[0]!.message).toContain("numResults=200");
    expect(warningsSeen[0]!.message).toContain("documented cap of 20");
    expect(warningsSeen[0]!.message).toContain("The 402 amount ($2.00) is the price signed");
    expect(warningsSeen[0]!.message).toContain("settlement equals the quote");
    expect(warningsSeen[0]!.message).toContain("no refund in the exact scheme");
    expect(warningsSeen[0]!.message).toContain("2026-12-21");
    // The warning is on the verdict record as well as the pre-sign callback.
    expect(verdicts.at(-1)?.verdict).toBe("pay");
    expect(verdicts.at(-1)?.overCapWarnings?.[0]?.field).toBe("numResults");
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(res.headers.get("x-paystage-over-cap")).toContain("numResults=200");
  });

  it("does not warn when the body field is at the documented cap", async () => {
    const warningsSeen: unknown[] = [];
    const verdicts: GuardVerdict[] = [];
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(
      async () => challenge("https://x402.orthogonal.com/scrapegraphai/api/search", "200000") as never,
      {
        policy,
        wrap: wrap as never,
        onOverCap: (warnings) => warningsSeen.push(...warnings),
        onVerdict: (verdict) => verdicts.push(verdict),
      },
    );
    const res = await guarded("https://x402.orthogonal.com/scrapegraphai/api/search", {
      method: "POST",
      body: JSON.stringify({ query: "web scraping with python", numResults: 20 }),
    });
    expect(res.status).toBe(200);
    expect(warningsSeen).toEqual([]);
    expect(verdicts.at(-1)?.overCapWarnings).toBeUndefined();
    expect(res.headers.get("x-paystage-over-cap")).toBeNull();
  });

  it("covers the tavily and crustdata shapes with their own caps and quotes", async () => {
    const cases = [
      {
        url: "https://x402.orthogonal.com/tavily/map",
        body: { url: "https://example.com", limit: 200 },
        amount: "200000",
        cap: 100,
        quoted: "$0.20",
      },
      {
        url: "https://x402.orthogonal.com/crustdata/person/search",
        body: { filters: {}, limit: 2000 },
        amount: "9375000",
        cap: 1000,
        quoted: "$9.375",
      },
    ];
    for (const testCase of cases) {
      const verdicts: GuardVerdict[] = [];
      const guarded = guardFetch(async () => challenge(testCase.url, testCase.amount) as never, {
        policy,
        wrap: vi.fn(() => async () => paidOk()) as never,
        onVerdict: (verdict) => verdicts.push(verdict),
      });
      const res = await guarded(testCase.url, { method: "POST", body: JSON.stringify(testCase.body) });
      expect(res.status).toBe(200);
      const warning = verdicts.at(-1)?.overCapWarnings?.[0];
      expect(warning?.field).toBe("limit");
      expect(warning?.cap).toBe(testCase.cap);
      expect(warning?.amountUsd).toBe(testCase.quoted);
    }
  });
});
