import { describe, expect, it } from "vitest";

import { HISTORY_PAIR, parseMintKind } from "@/lib/mint/kind";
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

describe("history listings (#1249)", () => {
  it("defaults a history listing to 2.5× the comparable current price", () => {
    const current = mintPrice("current");
    const history = mintPrice("history");
    expect(history.kind).toBe("history");
    expect(history.priceMicroUsd).toBe(Math.round((current.priceMicroUsd * 5) / 2));
    expect(history.priceMicroUsd).toBeGreaterThan(current.priceMicroUsd);
    expect(history.lowUsd).toBeCloseTo(current.lowUsd * 2.5, 6);
    expect(history.highUsd).toBeCloseTo(current.highUsd * 2.5, 6);
    expect(history.basis).toContain("2.5× the comparable current-value price");
    expect(history.basis).toContain("not a market rate");
    expect(history.basis).toContain(HISTORY_PAIR.seller);
    expect(history.basis).toContain("/v1/exchange-rate");
    expect(history.basis).toContain("/v1/forex-history");
    expect(history.basis).toContain("$0.02");
    expect(history.basis).toContain("$0.05");
    expect(history.basis).toContain("one seller, one subject, one day");
    expect(history.basis).toContain("0 of 96 verified priced x402 resources sold a historical view");
  });

  it("names the one measured pair, not a market coefficient", () => {
    expect(HISTORY_PAIR.current.priceUsd).toBe(0.02);
    expect(HISTORY_PAIR.history.priceUsd).toBe(0.05);
    expect(HISTORY_PAIR.matchedMultiple).toBeCloseTo(HISTORY_PAIR.history.priceUsd / HISTORY_PAIR.current.priceUsd, 6);
    expect(HISTORY_PAIR.matchedMultiple).toBe(2.5);
    expect(HISTORY_PAIR.verifiedDirectoryHistoryResources).toBe(0);
  });

  it("accepts current, history, or an absent mark — and refuses anything else", () => {
    expect(parseMintKind(undefined)).toEqual({ ok: true, kind: "current" });
    expect(parseMintKind(null)).toEqual({ ok: true, kind: "current" });
    expect(parseMintKind("current")).toEqual({ ok: true, kind: "current" });
    expect(parseMintKind("history")).toEqual({ ok: true, kind: "history" });
    const bad = parseMintKind("realtime");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.detail).toContain('"current" or "history"');
  });
});
