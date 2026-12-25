import { describe, expect, it } from "vitest";
import type { Policy } from "@paystage/policy";
import {
  evaluatePayment,
  REGULATED_INSTRUMENTS,
  type AcceptOption,
  type PaymentRequest,
} from "../src/index.js";
import { buildEvidenceBundle } from "../src/evidence.js";
import { verifyBundle } from "../src/verify-bundle.js";

const KNOWN_PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const NVDAc_BASE = "0xb20000000000000000000078ee7ce2fE4908108C";

const usdcPolicy: Policy = {
  version: 1,
  max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
  allowed_pay_to: [KNOWN_PAY_TO],
  allowed_assets: [
    { symbol: "USDC", decimals: 6, address: BASE_SEPOLIA_USDC, network: "eip155:84532" },
  ],
  allowed_networks: ["eip155:84532"],
  max_timeout_seconds: 300,
  unknown_payee: "review",
};

const securitiesPolicy: Policy = {
  version: 1,
  max_amount: { value: "2.00", asset: "NVDAc", decimals: 18 },
  allowed_pay_to: [KNOWN_PAY_TO],
  allowed_assets: [
    { symbol: "NVDAc", decimals: 18, address: NVDAc_BASE, network: "eip155:8453" },
  ],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "review",
};

function accept(overrides: Partial<AcceptOption> = {}): AcceptOption {
  return {
    scheme: "exact",
    network: "eip155:8453",
    amount: "1000000000000000000",
    payTo: KNOWN_PAY_TO,
    maxTimeoutSeconds: 60,
    asset: NVDAc_BASE,
    ...overrides,
  };
}

function request(a: AcceptOption = accept()): PaymentRequest {
  return { x402Version: 2, accepts: [a] };
}

describe("securities settlement (#1272)", () => {
  it("names only geography and credential when KYC is present but the rest is missing", () => {
    const result = evaluatePayment(request(), securitiesPolicy, {
      securitiesSettlement: { kyc: "accredited investor attestation" },
    });
    expect(result.decision).toBe("review");
    expect(result.reasons[0]).toContain("claim is missing credential, geography —");
  });

  it("names only KYC and credential when geography is present", () => {
    const result = evaluatePayment(request(), securitiesPolicy, {
      securitiesSettlement: { geography: "SG" },
    });
    expect(result.decision).toBe("review");
    expect(result.reasons[0]).toContain("claim is missing credential, KYC —");
  });

  it("accepts a verifiable credential on its own", () => {
    const result = evaluatePayment(request(), securitiesPolicy, {
      securitiesSettlement: { credential: "vc:accredited-investor:issuer-42" },
    });
    expect(result.decision).toBe("pay");
    expect(result.steps.find((s) => s.rule === "accept.securities_settlement")?.outcome).toBe("pass");
  });

  it("treats empty or whitespace claims as missing rather than present", () => {
    const result = evaluatePayment(request(), securitiesPolicy, {
      securitiesSettlement: { credential: "  ", geography: "", kyc: "   " },
    });
    expect(result.decision).toBe("review");
    expect(result.reasons[0]).toContain("credential");
    expect(result.reasons[0]).toContain("geography");
    expect(result.reasons[0]).toContain("KYC");
  });

  it("recognises a policy asset marked regulated: true even when it is not in the curated registry", () => {
    const flaggedPolicy: Policy = {
      ...usdcPolicy,
      allowed_assets: [
        {
          symbol: "ACME-SEC",
          decimals: 6,
          address: BASE_SEPOLIA_USDC,
          network: "eip155:84532",
          regulated: true,
        },
      ],
      max_amount: { value: "2.00", asset: "ACME-SEC", decimals: 6 },
    };
    const result = evaluatePayment(
      request(
        accept({ network: "eip155:84532", asset: BASE_SEPOLIA_USDC, amount: "1000000" }),
      ),
      flaggedPolicy,
    );
    expect(result.decision).toBe("review");
    expect(result.reasons[0]).toContain("regulated instrument");
  });

  it("does not alter a non-security challenge, with or without claims", () => {
    const usdcAccept = accept({
      network: "eip155:84532",
      asset: BASE_SEPOLIA_USDC,
      amount: "10000",
    });
    const plain = evaluatePayment(request(usdcAccept), usdcPolicy);
    const withClaim = evaluatePayment(request(usdcAccept), usdcPolicy, {
      securitiesSettlement: { credential: "vc:unused" },
    });
    expect(plain.decision).toBe("pay");
    expect(withClaim.decision).toBe("pay");
    expect(plain.steps.some((s) => s.rule === "accept.securities_settlement")).toBe(false);
    expect(withClaim.steps.some((s) => s.rule === "accept.securities_settlement")).toBe(false);
    expect(withClaim.steps).toEqual(plain.steps);
  });

  it("says in the review packet that the claim is evaluated, not verified", () => {
    const result = evaluatePayment(request(), securitiesPolicy);
    expect(result.packet?.rule).toContain("regulated instrument");
    expect(result.packet?.not_checked.join(" ")).toContain("does not verify identity or credentials");
  });

  it("records the claim in an evidence bundle and recomputes the verdict", async () => {
    const claim = { geography: "SG", kyc: "accredited investor attestation" };
    const result = evaluatePayment(request(), securitiesPolicy, {
      securitiesSettlement: claim,
    });
    const bundle = await buildEvidenceBundle(
      {
        payment_required: request(),
        policy: securitiesPolicy,
        options: { securities_settlement: claim },
      },
      result,
    );
    const verification = await verifyBundle(bundle.proof);
    expect(verification.ok).toBe(true);
    expect(verification.status).toBe("match");
  });

  it("keeps the curated list cited and shaped like EVM addresses on Base", () => {
    expect(REGULATED_INSTRUMENTS.length).toBeGreaterThanOrEqual(4);
    for (const entry of REGULATED_INSTRUMENTS) {
      expect(entry.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
      expect(entry.network).toBe("eip155:8453");
      expect(entry.source).toMatch(/^https:\/\//);
      expect(entry.readDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
