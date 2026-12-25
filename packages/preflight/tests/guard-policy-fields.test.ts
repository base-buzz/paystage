import { describe, expect, it } from "vitest";
import { parsePolicy, type Policy } from "@paystage/policy";
import {
  evaluatePayment,
  type AcceptOption,
  type CategoryAttestation,
  type PaymentRequest,
} from "../src/evaluate.js";

const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const ALLOWED_PAYEE = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const STAND_IN = "0x00000000000000000000000000000000000000b2";
const OUTSIDE = "0x00000000000000000000000000000000000000c3";

function accept(overrides: Partial<AcceptOption> = {}): AcceptOption {
  return {
    scheme: "exact",
    network: "eip155:84532",
    amount: "10000",
    payTo: ALLOWED_PAYEE,
    maxTimeoutSeconds: 60,
    asset: USDC,
    ...overrides,
  };
}

function request(
  overrides: Partial<AcceptOption> = {},
  description?: string,
): PaymentRequest {
  return {
    x402Version: 2,
    accepts: [accept(overrides)],
    ...(description === undefined ? {} : { resource: { url: "https://seller.example/data", description } }),
  };
}

function policy(overrides: Record<string, unknown> = {}): Policy {
  return parsePolicy({
    version: 1,
    max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
    allowed_pay_to: [ALLOWED_PAYEE],
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:84532" }],
    allowed_networks: ["eip155:84532"],
    max_timeout_seconds: 300,
    require_human_above: { value: "0.50", asset: "USDC", decimals: 6 },
    unknown_payee: "review",
    ...overrides,
  });
}

const SELLER_ATTESTATION: CategoryAttestation = {
  category: "data",
  attested_by: "seller",
  source: "seller-declared",
  at: "2026-12-15T00:00:00Z",
};

describe("#1323: require_human_above (theta) returns review", () => {
  it("returns review over the threshold and pay at or under it", () => {
    const p = policy();
    const over = evaluatePayment(request({ amount: "600000" }), p);
    expect(over.decision).toBe("review");
    expect(over.acceptResults[0].status).toBe("review");
    expect(over.reasons[0]).toMatch(/require_human_above/);
    expect(over.steps.find((s) => s.rule === "accept.require_human_above")?.outcome).toBe("review");

    const under = evaluatePayment(request({ amount: "10000" }), p);
    expect(under.decision).toBe("pay");
  });

  it("reads the threshold in the matched asset's decimals, not a mismatched decimal field", () => {
    // A hand-built policy can bypass parse-time validation; the evaluator must still not fail open.
    const p = policy();
    const handBuilt: Policy = {
      ...p,
      require_human_above: { value: "0.50", asset: "USDC", decimals: 18 },
    };
    const result = evaluatePayment(request({ amount: "600000" }), handBuilt);
    expect(result.decision).toBe("review");
  });
});

describe("#1323: allowed_categories needs an attested category", () => {
  const p = policy({ allowed_categories: ["data", "ai"] });

  it("pays a matching seller-declared category and shows its provenance", () => {
    const result = evaluatePayment(request(), p, { category: SELLER_ATTESTATION });
    expect(result.decision).toBe("pay");
    expect(result.category).toEqual(SELLER_ATTESTATION);
    const step = result.steps.find((s) => s.rule === "request.category");
    expect(step?.outcome).toBe("pass");
    expect(step?.detail).toContain("seller-declared");
    expect(step?.detail).toContain("not a verification");
  });

  it("pays a matching third-party attested category and keeps the attester", () => {
    const thirdParty: CategoryAttestation = {
      category: "data",
      attested_by: "registry.example",
      source: "third-party",
    };
    const result = evaluatePayment(request(), p, { category: thirdParty });
    expect(result.decision).toBe("pay");
    expect(result.category).toEqual(thirdParty);
    expect(result.steps.find((s) => s.rule === "request.category")?.detail).toContain("third-party");
  });

  it("refuses a payment with no category attestation", () => {
    const result = evaluatePayment(request(), p);
    expect(result.decision).toBe("do_not_pay");
    expect(result.reasons.join(" ")).toMatch(/category unattested/);
    expect(result.steps.find((s) => s.rule === "request.category")?.outcome).toBe("fail");
  });

  it("refuses an attestation that names no source or attester", () => {
    const result = evaluatePayment(
      request(),
      p,
      { category: { category: "data", attested_by: "seller" } as unknown as CategoryAttestation },
    );
    expect(result.decision).toBe("do_not_pay");
    expect(result.reasons.join(" ")).toMatch(/category unattested/);
  });

  it("refuses a category outside allowed_categories with the reason", () => {
    const result = evaluatePayment(request(), p, {
      category: { category: "gambling", attested_by: "seller", source: "seller-declared" },
    });
    expect(result.decision).toBe("do_not_pay");
    expect(result.reasons.join(" ")).toMatch(/category "gambling".*not in allowed_categories/);
  });
});

describe("#1323: required_terms against the 402 description", () => {
  const p = policy({ required_terms: ["dataset", "invoice"] });

  it("pays when every term is in the description (case-insensitive)", () => {
    const result = evaluatePayment(request({}, "A DATASET sold with an invoice"), p);
    expect(result.decision).toBe("pay");
    expect(result.steps.find((s) => s.rule === "request.required_terms")?.outcome).toBe("pass");
  });

  it("refuses a description missing a required term", () => {
    const result = evaluatePayment(request({}, "A dataset without paperwork"), p);
    expect(result.decision).toBe("do_not_pay");
    expect(result.reasons.join(" ")).toMatch(/required_terms/);
    expect(result.reasons.join(" ")).toContain("invoice");
  });

  it("refuses when the 402 resource has no description", () => {
    const result = evaluatePayment(request(), p);
    expect(result.decision).toBe("do_not_pay");
    expect(result.reasons.join(" ")).toMatch(/no description/);
  });
});

describe("#1323: substitutes map", () => {
  const p = policy({
    substitutes: { [ALLOWED_PAYEE]: [STAND_IN] },
  });

  it("pays a mapped stand-in for an allowed payee", () => {
    const result = evaluatePayment(request({ payTo: STAND_IN }), p);
    expect(result.decision).toBe("pay");
    expect(result.steps.find((s) => s.rule === "accept.substitutes")?.outcome).toBe("pass");
  });

  it("refuses a substitution outside the policy's map, even under unknown_payee review", () => {
    const result = evaluatePayment(request({ payTo: OUTSIDE }), p);
    expect(result.decision).toBe("do_not_pay");
    expect(result.reasons.join(" ")).toMatch(/substitutes|not in allowed_pay_to/);
    expect(result.steps.find((s) => s.rule === "accept.substitutes")?.outcome).toBe("fail");
  });

  it("leaves policies without a substitutes map on the existing unknown_payee path", () => {
    const result = evaluatePayment(request({ payTo: OUTSIDE }), policy());
    expect(result.decision).toBe("review");
  });
});

describe("#1323: valid_from (W-02)", () => {
  const p = policy({ valid_from: "2026-12-15T12:00:00Z" });

  it("refuses a payment before the policy starts", () => {
    const result = evaluatePayment(request(), p, { now: new Date("2026-12-15T11:59:59Z") });
    expect(result.decision).toBe("do_not_pay");
    expect(result.reasons.join(" ")).toMatch(/not yet valid.*valid_from/);
    expect(result.steps.find((s) => s.rule === "request.valid_from")?.outcome).toBe("fail");
  });

  it("pays at or after the start instant", () => {
    const at = evaluatePayment(request(), p, { now: new Date("2026-12-15T12:00:00Z") });
    expect(at.decision).toBe("pay");
    const after = evaluatePayment(request(), p, { now: new Date("2026-12-16T00:00:00Z") });
    expect(after.decision).toBe("pay");
    expect(after.steps.find((s) => s.rule === "request.valid_from")?.outcome).toBe("pass");
  });
});
