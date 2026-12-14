import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketPopulationSection } from "@/components/board-site/MarketPopulationSection";
import { MARKET_POPULATION } from "@/lib/market-population";

/**
 * #1144 — the corrected addressable denominator is published as 4,172 on the method note, with its
 * window, its re-probe split and the "floor, not ceiling — probed with no body" caveat. The component
 * reads the generated record, so a re-sweep that writes a new record changes the rendered number.
 */
describe("#1144 the market population section", () => {
  const markup = renderToStaticMarkup(createElement(MarketPopulationSection));
  const text = markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

  it("derives the addressable denominator from the generated record", () => {
    expect(MARKET_POPULATION.addressable).toBe(4172);
    expect(MARKET_POPULATION.withPayee).toBe(4122);
    expect(MARKET_POPULATION.addressableBasis.recoverable).toBe(50);
    expect(MARKET_POPULATION.addressableBasis.reprobed).toBe(128);
    expect(text).toContain("4,172");
    expect(text).toContain("4,122");
    expect(text).toContain("50");
    expect(text).toContain("128");
  });

  it("prints the three other denominators and the re-probe split", () => {
    expect(text).toContain("5,113");
    expect(text).toContain("4,250");
    expect(text).toContain("4,120");
    expect(text).toContain("27");
    expect(text).toContain("51");
    expect(text).toContain("2026-12-06");
    expect(text).toContain("2026-12-13");
    expect(markup).toContain('data-market-definition="addressable"');
    expect(markup).toContain('data-market-population="addressable"');
  });

  it("keeps the caveat that the residual 27 are a floor, not a ceiling", () => {
    expect(text).toMatch(/floor/i);
    expect(text).toMatch(/no body/i);
    expect(text).toContain("api.cleave.fi");
    expect(text).toContain("witan.markets");
  });

  it("does not hardcode the denominator in the component source", () => {
    expect(MarketPopulationSection.toString()).not.toContain("4172");
    expect(MarketPopulationSection.toString()).not.toContain("4,172");
  });
});
