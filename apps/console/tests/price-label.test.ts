import { describe, expect, it } from "vitest";

import {
  UnlabelledPriceError,
  atomicToDecimal,
  formatPrice,
  formatRecordedPrice,
  priceLabelProblem,
} from "@/lib/price-label";

/**
 * #944: a price names its chain and asset before the dollar figure, and the formatter refuses to
 * produce an unlabelled `$`. These are the contract tests; `price-label-surfaces.test.ts` renders
 * the pages that use it.
 */
describe("formatPrice", () => {
  it("puts the chain and asset first and the dollar figure last", () => {
    expect(formatPrice({ amountAtomic: "4200", decimals: 6, asset: "USDC", chain: "Base" })).toBe("USDC on Base · $0.0042");
    expect(formatPrice({ amountUsd: 0.0042, digits: 4, asset: "USDC", chain: "Base" })).toBe("USDC on Base · $0.0042");
    expect(formatRecordedPrice("$0.000008", { asset: "USD quote", chain: "Base" })).toBe("USD quote on Base · $0.000008");
  });

  it("keeps the recorded price value when the text form is used", () => {
    expect(formatRecordedPrice("$12.50", { asset: "USDC", chain: "Base" })).toBe("USDC on Base · $12.50");
    expect(formatRecordedPrice("0.001", { asset: "USDC", chain: "Base" })).toBe("USDC on Base · $0.001");
  });

  it("refuses a dollar figure with no asset and no chain", () => {
    expect(() => formatPrice({ amountUsd: 1 })).toThrow(UnlabelledPriceError);
    expect(() => formatPrice({ amountUsd: 1, asset: "USDC" })).toThrow(UnlabelledPriceError);
    expect(() => formatPrice({ amountUsd: 1, chain: "Base" })).toThrow(UnlabelledPriceError);
    expect(() => formatPrice({ amountUsd: 1, asset: "  ", chain: " " })).toThrow(UnlabelledPriceError);
  });

  it("accepts only an explicit aggregate label when there is no chain/asset", () => {
    const text = formatPrice({ amountUsd: 12.34, digits: 2, aggregate: "attributed income, network not recorded" });
    expect(text).toBe("aggregate: attributed income, network not recorded · $12.34");
    expect(priceLabelProblem(text)).toBeNull();
  });

  it("converts atomic units exactly, with no float and no rounding", () => {
    expect(atomicToDecimal("1", 6)).toBe("0.000001");
    expect(atomicToDecimal("1000000", 6)).toBe("1");
    expect(atomicToDecimal("12500000", 6)).toBe("12.5");
    expect(atomicToDecimal(4200n, 6)).toBe("0.0042");
    expect(atomicToDecimal("123456789", 6)).toBe("123.456789");
    expect(formatPrice({ amountAtomic: "123456789", decimals: 6, asset: "USDC", chain: "Base" })).toBe(
      "USDC on Base · $123.456789",
    );
  });

  it("rejects an atomic amount with no decimals rather than guessing", () => {
    expect(() => formatPrice({ amountAtomic: "4200", asset: "USDC", chain: "Base" })).toThrow(RangeError);
  });
});

describe("priceLabelProblem", () => {
  it("passes a labelled price and fails a bare dollar figure", () => {
    expect(priceLabelProblem("USDC on Base · $0.0042")).toBeNull();
    expect(priceLabelProblem("$0.0042")).not.toBeNull();
    expect(priceLabelProblem("Base · $0.0042")).not.toBeNull();
    expect(priceLabelProblem("USDC · $0.0042")).not.toBeNull();
    expect(priceLabelProblem("Price: $0.0042 USDC")).not.toBeNull();
  });

  it("allows a price band with one label before the first $", () => {
    expect(priceLabelProblem("USD quote on Base · $0.001–$0.002")).toBeNull();
  });
});
