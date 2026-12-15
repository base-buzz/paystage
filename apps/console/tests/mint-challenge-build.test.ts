import { describe, expect, it } from "vitest";

import { buildHostedChallenge } from "@/lib/hosted-challenge";
import { parseChallenge } from "@/lib/mint/challenge";

/**
 * The stored first challenge and the receipt's registry fallback both call `buildHostedChallenge` directly. This
 * pins the bytes they get: a 402 header whose decoded payload names the registered price and payout, because that
 * is what the receipt prints and what the mint row stores when a same-worker HTTP call cannot cross the edge.
 */
describe("buildHostedChallenge", () => {
  it("builds a readable 402 header from a registered row", async () => {
    const built = await buildHostedChallenge(
      {
        slug: "mint-16d26ba8",
        price_micro_usd: 5000,
        handler: "fetch:https://api.worldbank.org/v2/country/NZ/indicator/NY.GDP.MKTP.CD?format=json&per_page=5",
        pay_to: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
        network: "eip155:8453",
        created_at: null,
      },
      "https://mint402.xyz/api/hosted/mint-16d26ba8",
    );
    const facts = parseChallenge(
      402,
      new Headers({ "payment-required": built.header }),
      JSON.stringify(built.paymentRequired),
    );
    expect(facts.challenged).toBe(true);
    expect(facts.amountAtomic).toBe("5000");
    expect(facts.payTo).toBe("0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae");
    expect(facts.network).toBe("eip155:8453");
    expect(facts.payload?.resource).toMatchObject({ url: "https://mint402.xyz/api/hosted/mint-16d26ba8" });
  });
});
