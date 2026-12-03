import { describe, expect, it } from "vitest";
import { PAYSTAGE_MANIFEST } from "@/lib/agent-manifest";
import approvedPayees from "../../../data/payees/intel402-approved.json";

/**
 * #667: the agent-facing manifest lists the intel402 data endpoints as approved
 * payees, with the per-purchase cap and each route's price. The list is one shared
 * JSON file, also read by VouchGuard's descriptor — this test is what stops the
 * PayStage manifest from drifting away from the file the pass surface publishes.
 */
describe("approved payees", () => {
  it("publishes the data endpoints as approved payees with their caps", () => {
    expect(PAYSTAGE_MANIFEST.approved_payees).toEqual(approvedPayees);
    const merchant = PAYSTAGE_MANIFEST.approved_payees[0];
    expect(merchant?.payee).toBe("api.paystage.xyz");
    expect(merchant?.per_purchase_cap_usdc).toBe("0.03");
    expect(merchant?.endpoints.map((endpoint) => endpoint.path)).toEqual([
      "/v1/intel402/seller",
      "/v1/intel402/category",
      "/v1/intel402/cost",
    ]);
    for (const endpoint of merchant?.endpoints ?? []) {
      expect(endpoint.price_usdc).toMatch(/^\d+\.\d{2}$/);
    }
  });

  it("names the pass header an agent sends", () => {
    expect(PAYSTAGE_MANIFEST.approved_payees[0]?.authorisation.header).toBe("X-VouchGuard-Pass");
    expect(PAYSTAGE_MANIFEST.approved_payees[0]?.authorisation.scheme).toBe("vouchguard_pass");
  });
});
