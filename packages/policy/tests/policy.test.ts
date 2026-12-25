import { describe, expect, it } from "vitest";
import { parsePolicy } from "../src/load.js";
import { atomicToHuman, humanToAtomic } from "../src/amounts.js";

const validPolicy = {
  version: 1,
  max_amount: {
    value: "1.00",
    asset: "USDC",
    decimals: 6
  },
  daily_cap: {
    value: "10.00",
    asset: "USDC",
    decimals: 6
  },
  allowed_pay_to: ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],
  allowed_assets: [
    {
      symbol: "USDC",
      decimals: 6,
      address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      network: "eip155:8453"
    },
    {
      symbol: "USDC",
      decimals: 6,
      address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      network: "eip155:84532"
    }
  ],
  allowed_networks: ["eip155:8453", "eip155:84532"],
  max_timeout_seconds: 300,
  require_human_above: {
    value: "0.50",
    asset: "USDC",
    decimals: 6
  },
  unknown_payee: "review"
};

describe("parsePolicy", () => {
  it("parses a valid policy and preserves address fields", () => {
    const policy = parsePolicy(validPolicy);

    expect(policy.version).toBe(1);
    expect(policy.max_amount.value).toBe("1.00");
    expect(policy.daily_cap?.asset).toBe("USDC");
    expect(policy.allowed_pay_to[0]).toBe(
      "0x209693Bc6afc0C5328bA36FaF03C514EF312287C"
    );
    expect(policy.allowed_assets[0].address).toBe(
      "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
    );
    expect(policy.allowed_assets[1].address).toBe(
      "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
    );
  });

  it("throws on invalid version", () => {
    expect(() =>
      parsePolicy({ ...validPolicy, version: 2 })
    ).toThrow();
  });

  it("throws on invalid unknown_payee", () => {
    expect(() =>
      parsePolicy({ ...validPolicy, unknown_payee: "hold" })
    ).toThrow();
  });

  it("allows daily_cap and require_human_above to be omitted", () => {
    const { daily_cap, require_human_above, ...rest } = validPolicy;
    const policy = parsePolicy(rest);

    expect(policy.daily_cap).toBeUndefined();
    expect(policy.require_human_above).toBeUndefined();
  });

  it("parses optional auth fields when present", () => {
    const policy = parsePolicy({
      ...validPolicy,
      max_auth_validity_seconds: 600,
      allowed_spenders: ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],
      disallow_unlimited_approvals: true
    });

    expect(policy.max_auth_validity_seconds).toBe(600);
    expect(policy.allowed_spenders).toEqual([
      "0x209693Bc6afc0C5328bA36FaF03C514EF312287C"
    ]);
    expect(policy.disallow_unlimited_approvals).toBe(true);
  });

  it("parses a payer_age block with a positive day window and an amount threshold", () => {
    const policy = parsePolicy({
      ...validPolicy,
      payer_age: {
        younger_than_days: 7,
        amount_above: { value: "0.50", asset: "USDC", decimals: 6 },
      },
    });

    expect(policy.payer_age?.younger_than_days).toBe(7);
    expect(policy.payer_age?.amount_above.value).toBe("0.50");
  });

  it("rejects a payer_age window that would make no payer new", () => {
    expect(() =>
      parsePolicy({
        ...validPolicy,
        payer_age: {
          younger_than_days: 0,
          amount_above: { value: "0.50", asset: "USDC", decimals: 6 },
        },
      }),
    ).toThrow();
  });

  it("parses a step_up block with all three thresholds and non-interactive answers", () => {
    const policy = parsePolicy({
      ...validPolicy,
      step_up: {
        amount_above: { value: "0.02", asset: "USDC", decimals: 6 },
        unknown_payee: true,
        first_payment_from_payer: false,
        answers: ["pre_signed_allowance", "second_key", "bounded_auto_approve"],
      },
    });

    expect(policy.step_up?.amount_above?.value).toBe("0.02");
    expect(policy.step_up?.unknown_payee).toBe(true);
    expect(policy.step_up?.first_payment_from_payer).toBe(false);
    expect(policy.step_up?.answers).toHaveLength(3);
  });

  it("parses regulated: true on an allowed asset and omits it by default", () => {
    const policy = parsePolicy({
      ...validPolicy,
      allowed_assets: [
        { ...validPolicy.allowed_assets[0], symbol: "NVDAc", regulated: true },
        { ...validPolicy.allowed_assets[1], symbol: "USDC" },
      ],
      max_amount: { value: "1.00", asset: "NVDAc", decimals: 6 },
      allow_uncapped_assets: true,
    });
    expect(policy.allowed_assets[0].regulated).toBe(true);
    expect(policy.allowed_assets[1].regulated).toBeUndefined();
  });

  it("rejects a step_up block that cannot fire", () => {
    expect(() => parsePolicy({ ...validPolicy, step_up: {} })).toThrow(
      /step_up needs at least one threshold/,
    );
  });

  it("rejects an empty step_up.answers list", () => {
    expect(() =>
      parsePolicy({
        ...validPolicy,
        step_up: { amount_above: { value: "0.02", asset: "USDC", decimals: 6 }, answers: [] },
      }),
    ).toThrow(/too_small/);
  });

  it("rejects an answer that is not a non-interactive method", () => {
    expect(() =>
      parsePolicy({
        ...validPolicy,
        step_up: { unknown_payee: true, answers: ["browser"] },
      }),
    ).toThrow(/Invalid option/);
  });

  it("rejects a step_up amount with more decimal places than its decimals", () => {
    expect(() =>
      parsePolicy({
        ...validPolicy,
        step_up: { amount_above: { value: "0.0000001", asset: "USDC", decimals: 6 } },
      }),
    ).toThrow(/step_up\.amount_above\.value/);
  });

  it("parses allowed_categories and category_action (#1325)", () => {
    const policy = parsePolicy({
      ...validPolicy,
      allowed_categories: ["data", "verification"],
      category_action: "review",
    });
    expect(policy.allowed_categories).toEqual(["data", "verification"]);
    expect(policy.category_action).toBe("review");
  });

  it("rejects an empty allowed_categories list and an unknown category_action", () => {
    expect(() => parsePolicy({ ...validPolicy, allowed_categories: [] })).toThrow(/too_small/);
    expect(() => parsePolicy({ ...validPolicy, allowed_categories: [""] })).toThrow(/too_small/);
    expect(() =>
      parsePolicy({ ...validPolicy, allowed_categories: ["data"], category_action: "verified" }),
    ).toThrow(/Invalid option/);
  });
});

describe("amount conversion", () => {
  it("converts human decimal strings to atomic BigInt", () => {
    expect(humanToAtomic("1.00", 6)).toBe(1000000n);
    expect(humanToAtomic("0.01", 6)).toBe(10000n);
  });

  it("converts atomic BigInt to human decimal strings", () => {
    expect(atomicToHuman(10000n, 6)).toBe("0.01");
    expect(atomicToHuman(1000000n, 6)).toBe("1");
  });

  it("rejects more fraction digits than decimals", () => {
    expect(() => humanToAtomic("0.0000001", 6)).toThrow();
  });
});

describe("#1323: the four fields the pass cannot express", () => {
  const PAYEE_B = "0x00000000000000000000000000000000000000b2";

  it("parses allowed_categories, required_terms, substitutes and valid_from", () => {
    const policy = parsePolicy({
      ...validPolicy,
      allowed_categories: ["data", "ai"],
      required_terms: ["dataset", "invoice"],
      substitutes: {
        "0x209693Bc6afc0C5328bA36FaF03C514EF312287C": [PAYEE_B],
      },
      valid_from: "2026-12-15T00:00:00Z",
    });

    expect(policy.allowed_categories).toEqual(["data", "ai"]);
    expect(policy.required_terms).toEqual(["dataset", "invoice"]);
    expect(policy.substitutes?.["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"]).toEqual([PAYEE_B]);
    expect(policy.valid_from).toBe("2026-12-15T00:00:00Z");
  });

  it("rejects empty lists, empty terms and empty stand-in lists", () => {
    expect(() => parsePolicy({ ...validPolicy, allowed_categories: [] })).toThrow(/too_small/);
    expect(() => parsePolicy({ ...validPolicy, allowed_categories: [""] })).toThrow(/too_small/);
    expect(() => parsePolicy({ ...validPolicy, required_terms: [] })).toThrow(/too_small/);
    expect(() => parsePolicy({ ...validPolicy, required_terms: [""] })).toThrow(/too_small/);
    expect(() =>
      parsePolicy({
        ...validPolicy,
        substitutes: { "0x209693Bc6afc0C5328bA36FaF03C514EF312287C": [] },
      }),
    ).toThrow(/too_small/);
  });

  it("rejects a substitutes map keyed on a payee the policy does not allow", () => {
    expect(() =>
      parsePolicy({
        ...validPolicy,
        substitutes: { [PAYEE_B]: ["0x00000000000000000000000000000000000000c3"] },
      }),
    ).toThrow(/not in allowed_pay_to/);
  });

  it("compares a Solana substitutes key case-sensitively, matching the evaluator", () => {
    const solanaPayee = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
    expect(() =>
      parsePolicy({
        ...validPolicy,
        allowed_pay_to: [solanaPayee],
        substitutes: { [solanaPayee.toLowerCase()]: [PAYEE_B] },
      }),
    ).toThrow(/not in allowed_pay_to/);
    expect(() =>
      parsePolicy({
        ...validPolicy,
        allowed_pay_to: [solanaPayee],
        substitutes: { [solanaPayee]: [PAYEE_B] },
      }),
    ).not.toThrow();
  });

  it("rejects a non-address substitutes key and a non-address stand-in", () => {
    expect(() =>
      parsePolicy({
        ...validPolicy,
        substitutes: { "not-an-address": [PAYEE_B] },
      }),
    ).toThrow(/not a payee address/);
    expect(() =>
      parsePolicy({
        ...validPolicy,
        substitutes: { "0x209693Bc6afc0C5328bA36FaF03C514EF312287C": ["not-an-address"] },
      }),
    ).toThrow(/Expected a 0x-prefixed Ethereum address or a base58 Solana address/);
  });

  it("rejects a valid_from that is not an ISO date or instant", () => {
    expect(() => parsePolicy({ ...validPolicy, valid_from: "tomorrow" })).toThrow(/ISO 8601/);
    expect(() => parsePolicy({ ...validPolicy, valid_from: "2026-13-45T00:00:00Z" })).toThrow(
      /not a parseable ISO 8601/,
    );
  });

  it("refuses a require_human_above whose decimals disagree with the named asset", () => {
    expect(() =>
      parsePolicy({
        ...validPolicy,
        require_human_above: { value: "0.50", asset: "USDC", decimals: 18 },
      }),
    ).toThrow(/require_human_above\.decimals/);
  });
});
