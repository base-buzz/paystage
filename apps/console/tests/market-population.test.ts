import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarketPopulationPanel } from "@/components/board-site/MarketPopulationPanel";
import { MARKET_POPULATION, MARKET_SHARES, marketShareProblems } from "@/lib/market-population";

/**
 * #1136 — the three market denominators and the share rule.
 *
 * The 2026-12-06 host sweep is a probe population: 5,113 probed, 4,250 answered 402, 4,120 a real
 * (non-zero) payee; 863 never returned a 402, 128 answered 402 with a null payTo, and two zero
 * addresses (`api.cleave.fi`, `witan.markets`) are excluded. Every published share names its own
 * denominator and the cell's window; a seller share over the 5,113 denominator fails while a
 * 4,120-denominator share passes.
 */
const html = renderToStaticMarkup(createElement(MarketPopulationPanel));

describe("market population denominators", () => {
  it("publishes the three denominators with their definitions", () => {
    expect(MARKET_POPULATION.probed).toBe(5113);
    expect(MARKET_POPULATION.answered402).toBe(4250);
    expect(MARKET_POPULATION.realPayee).toBe(4120);
    expect(MARKET_POPULATION.withPayee).toBe(4122);
    expect(MARKET_POPULATION.never402).toBe(863);
    expect(MARKET_POPULATION.null402).toBe(128);
    expect(MARKET_POPULATION.zeroAddresses).toEqual(["api.cleave.fi", "witan.markets"]);
    for (const kind of ["probed", "answered402", "realPayee"] as const) {
      expect(MARKET_POPULATION.definitions[kind]).toContain(MARKET_POPULATION[kind].toLocaleString("en-US"));
      expect(html).toContain(`data-market-denominator="${kind}"`);
    }
    expect(html).toContain("863");
    expect(html).toContain("128");
    expect(html).toContain("api.cleave.fi");
    expect(html).toContain("witan.markets");
    expect(html).toContain("2026-12-06");
  });

  it("renders every share with its own denominator and the cell's window", () => {
    for (const share of MARKET_SHARES) {
      expect(share.denominator).toBe(MARKET_POPULATION[share.denominatorKind]);
      expect(share.window).toContain(MARKET_POPULATION.measuredOn);
      expect(html).toContain(`data-share-id="${share.id}"`);
    }
    expect(html).toContain("data-market-share");
    expect(html).toContain('data-denominator-kind="probed"');
    expect(html).toContain('data-denominator-kind="answered402"');
    expect(marketShareProblems(html)).toEqual([]);
  });

  it("refuses a 5,113-denominator seller share and accepts a 4,120-denominator one", () => {
    const bad =
      '<span data-market-share data-denominator-kind="probed" data-denominator-value="5113" data-window="2026-12-06 host sweep">' +
      "80.6% of x402 sellers (of 5,113 hosts, 2026-12-06 host sweep)</span>";
    const badProblems = marketShareProblems(bad);
    expect(badProblems.length).toBeGreaterThan(0);
    expect(badProblems.map((p) => p.missing.join(" ")).join(" ")).toMatch(/probed .*seller|seller denominator/i);

    const good =
      '<span data-market-share data-denominator-kind="realPayee" data-denominator-value="4120" data-window="2026-12-06 host sweep">' +
      "100.0% of payable sellers (of 4,120 real payees, 2026-12-06 host sweep)</span>";
    expect(marketShareProblems(good)).toEqual([]);
  });

  it("refuses a share without a denominator or with a mismatched denominator", () => {
    const noDenominator =
      '<span data-market-share data-window="2026-12-06 host sweep">42.0% of sellers (2026-12-06 host sweep)</span>';
    expect(marketShareProblems(noDenominator).length).toBeGreaterThan(0);
    const mismatch =
      '<span data-market-share data-denominator-kind="realPayee" data-denominator-value="5113" data-window="2026-12-06 host sweep">' +
      "80.6% of sellers (of 5,113 hosts)</span>";
    expect(marketShareProblems(mismatch).length).toBeGreaterThan(0);
    const noWindow =
      '<span data-market-share data-denominator-kind="answered402" data-denominator-value="4250">83.1% of 4,250 answered 402 hosts</span>';
    expect(marketShareProblems(noWindow).length).toBeGreaterThan(0);
  });
});
