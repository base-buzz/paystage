import { describe, it, expect } from "vitest";
import type { Policy } from "@paystage/policy";
import { evaluatePayment } from "../src/evaluate";

const policy: Policy = {
  version: 1,
  max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
  allowed_pay_to: ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],
  allowed_assets: [
    {
      symbol: "USDC",
      decimals: 6,
      address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      network: "eip155:84532",
    },
  ],
  allowed_networks: ["eip155:84532"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const CHANNEL = "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003";

describe("batch-settlement verdict (#1283)", () => {
  const challenge = {
    x402Version: 2,
    accepts: [
      {
        scheme: "batch-settlement",
        network: "eip155:84532",
        amount: "2000",
        payTo: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
        maxTimeoutSeconds: 60,
        asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        extra: { channel: CHANNEL, minDeposit: "20000", withdrawDelay: 900 },
      },
    ],
  };

  it("names the channel and says settlement is a cumulative voucher, not a per-call transaction", () => {
    const verdict = evaluatePayment(challenge as never, policy);
    expect(verdict.decision).toBe("pay");
    expect(verdict.summary).toContain(CHANNEL);
    expect(verdict.summary).toContain("voucher");
    expect(verdict.summary).toContain("not a per-call transaction");
    expect(verdict.summary).toContain("minimum deposit 20000 atomic");
    const step = verdict.steps.find((s) => s.rule === "accept.scheme.batch_settlement");
    expect(step?.outcome).toBe("pass");
    expect(step?.detail).toContain(CHANNEL);
    expect(step?.detail).toContain("not a per-call transaction");
  });

  it("leaves exact verdict summaries unchanged", () => {
    const exact = {
      ...challenge,
      accepts: [{ ...challenge.accepts[0], scheme: "exact", extra: undefined }],
    };
    const verdict = evaluatePayment(exact as never, policy);
    expect(verdict.decision).toBe("pay");
    expect(verdict.summary).toBe(
      "Decision: pay. Selected 0.002 USDC on eip155:84532 to 0x209693Bc6afc0C5328bA36FaF03C514EF312287C.",
    );
    expect(verdict.steps.some((s) => s.rule === "accept.scheme.batch_settlement")).toBe(false);
  });

  it("evaluates the policy ceiling on the deposit, not the per-call price", () => {
    // $0.002 call under a $0.005 cap would fit per call, but the deposit is $0.02.
    const tight = {
      ...policy,
      max_amount: { value: "0.005", asset: "USDC", decimals: 6 },
    };
    const batch = evaluatePayment(challenge as never, tight);
    expect(batch.decision).toBe("do_not_pay");
    expect(batch.reasons.join(" ")).toMatch(/exceeds max_amount/);
    expect(batch.reasons.join(" ")).toContain("0.02 USDC");
    expect(batch.steps.find((s) => s.rule === "accept.max_amount")?.outcome).toBe("fail");

    // The exact challenge at the same per-call price still fits the same tight cap.
    const exact = {
      ...challenge,
      accepts: [{ ...challenge.accepts[0], scheme: "exact", extra: undefined }],
    };
    expect(evaluatePayment(exact as never, tight).decision).toBe("pay");
  });
});
