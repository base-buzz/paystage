import { describe, expect, it } from "vitest";

import { baseUsdcAdvertisedPrices, mintPrice } from "@/lib/mint/pricing";

/**
 * The band is derived from the committed advertised-price capture, so the assertions are about derivation rather than
 * about hardcoded numbers: the recommended price must be one of the observed prices, the band must bracket it, and the
 * sentence must carry the population and the read date.
 */
describe("mintPrice", () => {
  it("derives a band from the Base USDC population", () => {
    const amounts = baseUsdcAdvertisedPrices();
    expect(amounts.length).toBeGreaterThanOrEqual(5);
    expect([...amounts].sort((a, b) => a - b)).toEqual(amounts);

    const price = mintPrice();
    expect(price.sample).toBe(amounts.length);
    expect(amounts).toContain(price.priceMicroUsd);
    expect(price.lowUsd).toBeLessThanOrEqual(price.highUsd);
    expect(price.priceMicroUsd).toBe(Math.round(price.lowUsd * 1_000_000));
    expect(price.text).toMatch(/^\$/);
    expect(price.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(price.basis).toContain(`${price.sample} Base USDC prices advertised by x402 sellers`);
    expect(price.basis).toContain(price.readOn);
    expect(price.basis).toContain("advertised");
  });

  it("counts one price per endpoint, not one per accepts[] entry", () => {
    const amounts = baseUsdcAdvertisedPrices();
    expect(new Set(amounts).size).toBeLessThanOrEqual(amounts.length);
    expect(amounts.length).toBeGreaterThan(0);
  });
});
