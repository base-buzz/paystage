/**
 * #672: the same market, counted three ways.
 *
 * x402stats counts wallets; we count hostnames. Neither is wrong, and a page that shows one number without naming its unit
 * invites a comparison that cannot be made. This test pins all three figures, the sentence that names them, and the statement
 * of which unit the ranking uses.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { population, populationSentence, rankingUnitSentence } from "@/lib/population";
import { MarketObservatoryPanel } from "@/components/MarketObservatoryPanel";

const rows = [{ host: "a.example.com" }, { host: "b.example.com" }, { host: "console.a.example.com" }];
const addresses = [{ payTo: "0xAAA" }, { payTo: "0xaaa" }, { payTo: "0xBBB" }];

describe("the three population figures", () => {
  it("counts hostnames, operators and addresses from the committed data", () => {
    const p = population(rows, addresses);
    expect(p.hostnames).toBe(3);
    expect(p.addresses).toBe(2); // case-insensitive, so 0xAAA and 0xaaa are one address
    expect(p.operators).toBeGreaterThanOrEqual(1);
    expect(p.operators).toBeLessThanOrEqual(p.hostnames);
    expect(p.rankingUnit).toBe("hostname");
  });

  it("names all three in one sentence, and says which unit the ranking uses", () => {
    const p = population(rows, addresses);
    const sentence = populationSentence(p);
    expect(sentence).toMatch(/hostnames/);
    expect(sentence).toMatch(/operators/);
    expect(sentence).toMatch(/payout addresses/);
    expect(rankingUnitSentence(p)).toContain("not wallets");
  });

  it("renders the three figures and the ranking unit on the market panel", () => {
    const html = renderToStaticMarkup(createElement(MarketObservatoryPanel, {}));
    expect(html).toContain("Population, counted three ways");
    expect(html).toContain("payout addresses");
    expect(html).toContain("not wallets");
  });
});

describe("#727 the two windows and the population beside a total", () => {
  it("states the intra-hour stability, the daily movement and the provider population", () => {
    const html = renderToStaticMarkup(createElement(MarketObservatoryPanel, {}));
    expect(html).toContain("What moves, and over what window");
    expect(html).toMatch(/0\.13%/);
    expect(html).toMatch(/125 more hostnames \(providers\)/);
    expect(html).toMatch(/hostnames \(providers\)<\/strong> in this\s+capture|hostnames \(providers\) in this/);
    expect(html).toContain("tolerates a provider movement of up to");
  });
});
