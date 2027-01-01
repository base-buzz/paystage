import { describe, expect, it } from "vitest";
import type { Policy } from "@paystage/policy";
import { createApp } from "../src/app.js";
import type { VouchguardPassSource, VouchguardPassState } from "../src/vouchguard-pass-store.js";

/**
 * #1079 — revoking a VouchGuard pass makes the next payment attempt refuse.
 *
 * The pass is not a signed mandate, so the evaluator cannot verify it offline. It reads the issuer's row
 * (`vouchguard_passes.revoked_at`) through an injected source, and the refusal must name the revocation
 * and the time it happened — not just return a generic `do_not_pay`.
 *
 * No network, no database, no key: the evaluator and the route are the real ones, the source is a map.
 */

const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const PASS_ID = "4c9f7d99-d5a6-4dce-a828-cc8834a69ae7";

const baseEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

function policy(): Policy {
  return {
    version: 1,
    max_amount: { value: "10.00", asset: "USDC", decimals: 6 },
    allowed_pay_to: [PAY_TO],
    allowed_assets: [
      { symbol: "USDC", decimals: 6, address: BASE_SEPOLIA_USDC, network: "eip155:84532" },
    ],
    allowed_networks: ["eip155:84532"],
    max_timeout_seconds: 300,
    unknown_payee: "deny",
  };
}

function paymentRequired() {
  return {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: "eip155:84532",
        amount: "1000000",
        asset: BASE_SEPOLIA_USDC,
        payTo: PAY_TO,
        maxTimeoutSeconds: 60,
      },
    ],
  };
}

function body(passId = PASS_ID) {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      payment_required: paymentRequired(),
      policy: policy(),
      vouchguard_pass: passId,
    }),
  };
}

function source(state: VouchguardPassState | null): VouchguardPassSource {
  return { get: async () => state };
}

describe("#1079 — a revoked VouchGuard pass refuses the next payment", () => {
  it("returns do_not_pay naming the revocation and when it happened", async () => {
    const revokedAt = "2026-12-13T10:00:00.000Z";
    const app = createApp(baseEnv, {
      protect: false,
      // A live expiry computed from the run, not a calendar date: the evaluator compares it to the real clock
      // (`evaluate.ts`), so a hardcoded near-future value is a fuse even while revocation is checked first.
      vouchguardPassSource: source({
        id: PASS_ID,
        revokedAt,
        expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      }),
    });

    const res = await app.request("/v1/evaluate_mcp_payment", body());
    expect(res.status).toBe(200);
    const answer = (await res.json()) as {
      decision: string;
      reasons: string[];
      reason_codes: string[];
      steps: Array<{ rule: string; outcome: string; detail: string }>;
    };

    expect(answer.decision).toBe("do_not_pay");
    expect(answer.reason_codes).toContain("accept.vouchguard_pass.revoked");
    const reason = answer.reasons.join(" ");
    expect(reason).toContain("vouchguard.pass.revoked");
    expect(reason).toContain(PASS_ID);
    expect(reason).toContain(revokedAt);
    expect(answer.steps.some((step) => step.rule === "accept.vouchguard_pass.revoked" && step.outcome === "fail")).toBe(true);
  });

  it("an unreadable pass source is review, never pay", async () => {
    const app = createApp(baseEnv, {
      protect: false,
      vouchguardPassSource: {
        get: async () => {
          throw new Error("store unavailable");
        },
      },
    });
    const res = await app.request("/v1/evaluate_mcp_payment", body());
    const answer = (await res.json()) as { decision: string; reason_codes: string[] };
    expect(answer.decision).toBe("review");
    expect(answer.reason_codes).toContain("accept.vouchguard_pass.unreadable");
  });
});
