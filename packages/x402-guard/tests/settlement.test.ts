import { describe, it, expect } from "vitest";
import {
  applySettlement,
  decodeSettlementAmount,
  formatSettlementLine,
  settlementFields,
} from "../src/amounts.js";
import { guardFetch } from "../src/index.js";
import { evaluateBeforeCreation } from "../src/client-hook.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0x1111111111111111111111111111111111111111";

const policy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_pay_to: [PAY_TO],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

function challenge(amount: string): Response {
  return new Response("{}", {
    status: 402,
    headers: {
      "payment-required": btoa(
        JSON.stringify({
          x402Version: 2,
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
        }),
      ),
    },
  });
}

const receipt = (amount?: string) =>
  new Response("paid", {
    status: 200,
    headers: {
      "PAYMENT-RESPONSE": btoa(
        JSON.stringify({
          success: true,
          transaction: "0xsettled",
          network: "eip155:8453",
          ...(amount === undefined ? {} : { amount }),
        }),
      ),
    },
  });

describe("settlement amount accounting — the ceiling is an authorisation, not a charge", () => {
  it("reports a 10,000 ceiling settled at 1,000 as respected, 9,000 under", () => {
    const fields = settlementFields("10000", "1000");
    expect(fields).toEqual({ ceilingAtomic: "10000", settledAtomic: "1000", deltaAtomic: "9000" });
    expect(formatSettlementLine(fields)).toBe(
      "ceiling 10,000 atomic, settled 1,000 atomic — respected, 9,000 under",
    );
  });

  it("decodes the settled amount from a base64 PAYMENT-RESPONSE header", () => {
    const header = Buffer.from(
      JSON.stringify({ success: true, amount: "1000", transaction: "0xsettled" }),
    ).toString("base64");
    expect(decodeSettlementAmount(header)).toBe("1000");
  });

  it("missing header: settledAtomic is null and never the ceiling or 0", () => {
    const fields = settlementFields("10000", decodeSettlementAmount(null));
    expect(fields.ceilingAtomic).toBe("10000");
    expect(fields.settledAtomic).toBeNull();
    expect(fields.settledAtomic).not.toBe(fields.ceilingAtomic);
    expect(fields.settledAtomic).not.toBe("0");
    expect(fields.deltaAtomic).toBeNull();
    expect(formatSettlementLine(fields)).toBe("ceiling 10,000 atomic, settled: unknown");
  });

  it("a receipt with no amount, an unreadable header or success:false is unknown, not zero", () => {
    const noAmount = btoa(JSON.stringify({ success: true, transaction: "0xsettled" }));
    const failed = btoa(JSON.stringify({ success: false, amount: "1000" }));
    expect(decodeSettlementAmount(noAmount)).toBeNull();
    expect(decodeSettlementAmount("!!!not base64!!!")).toBeNull();
    expect(decodeSettlementAmount(failed)).toBeNull();
  });

  it("guardFetch records ceiling, settled and delta on the paid call", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const guarded = guardFetch(async () => challenge("10000") as never, {
      policy,
      wrap: (() => async () => receipt("1000")) as never,
      onVerdict: (v) => seen.push(v as unknown as Record<string, unknown>),
    });

    await guarded("https://api.example.com/paid");

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      verdict: "pay",
      ceilingAtomic: "10000",
      settledAtomic: "1000",
      deltaAtomic: "9000",
    });
    expect(formatSettlementLine(seen[0] as never)).toContain("respected, 9,000 under");
  });

  it("guardFetch reports settledAtomic: null when the response has no settlement header", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const guarded = guardFetch(async () => challenge("10000") as never, {
      policy,
      wrap: (() => async () => new Response("paid", { status: 200 })) as never,
      onVerdict: (v) => seen.push(v as unknown as Record<string, unknown>),
    });

    await guarded("https://api.example.com/paid");

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      verdict: "pay",
      ceilingAtomic: "10000",
      settledAtomic: null,
      deltaAtomic: null,
    });
    expect(seen[0]?.settledAtomic).not.toBe(seen[0]?.ceilingAtomic);
    expect(seen[0]?.settledAtomic).not.toBe("0");
  });

  it("the client hook carries ceilingAtomic from selectedRequirements and null settlement", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const requirements = {
      scheme: "exact",
      network: "eip155:8453",
      amount: "10000",
      asset: USDC,
      payTo: PAY_TO,
      maxTimeoutSeconds: 300,
    };
    const out = await evaluateBeforeCreation(
      { paymentRequired: { x402Version: 2, accepts: [requirements] }, selectedRequirements: requirements },
      { policy, onVerdict: (v) => seen.push(v as unknown as Record<string, unknown>) },
    );

    expect(out).toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      verdict: "pay",
      ceilingAtomic: "10000",
      settledAtomic: null,
      deltaAtomic: null,
    });
  });

  it("fails if the ceiling is ever reported as the charge", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const guarded = guardFetch(async () => challenge("10000") as never, {
      policy,
      wrap: (() => async () => receipt("1000")) as never,
      onVerdict: (v) => seen.push(v as unknown as Record<string, unknown>),
    });

    await guarded("https://api.example.com/paid");

    const record = seen[0]!;
    expect(record.ceilingAtomic).toBe("10000");
    expect(record.settledAtomic).toBe("1000");
    expect(record.settledAtomic).not.toBe(record.ceilingAtomic);
    expect(record.settledAtomic).not.toBe("10000");
    expect(formatSettlementLine(record as never)).toContain("settled 1,000 atomic");
    expect(formatSettlementLine(record as never)).not.toContain("settled 10,000 atomic");
  });

  it("applySettlement preserves the decision and fills the final amounts", () => {
    const record = {
      verdict: "pay",
      reasonCodes: [],
      ceilingAtomic: "10000",
      settledAtomic: null,
      deltaAtomic: null,
      at: "2026-12-16T00:00:00.000Z",
    };
    const next = applySettlement(record, "1000");
    expect(next).toMatchObject({
      verdict: "pay",
      ceilingAtomic: "10000",
      settledAtomic: "1000",
      deltaAtomic: "9000",
    });
  });
});
