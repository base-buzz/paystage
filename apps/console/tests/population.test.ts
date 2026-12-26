/**
 * #672: the same market, counted three ways. #1264 names the opposite biases and the address floor. #1347 corrects the operator premise: the shipped rule (13 multi-tenant suffixes,
 * each host its own operator) gives 4,276 operators on the committed capture = 2,289 platform hosts over 9 roots + 1,987
 * non-platform operators. The 1,996 figure is the two-label collapse and is not this rule's count; six public-suffix labels
 * cover 35 hosts on 29 three-label domains (0.14% of 4,276).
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

  it("pins the committed operator count at 4,276 under the shipped rule, not the 1,996 two-label collapse (#1347)", () => {
    const p = population();
    expect(p.hostnames).toBe(5705);
    expect(p.operators).toBe(4276);
    expect(p.addresses).toBe(805);
    const sentence = populationSentence(p);
    expect(sentence).toMatch(/13 multi-tenant suffixes/);
    expect(sentence).toContain("workers.dev");
    expect(sentence).toContain("com.br");
    expect(sentence).toContain("co.uk");
    expect(sentence).toMatch(/2,289 platform hosts each count as an operator/);
    expect(sentence).toMatch(/35 hosts on 29 three-label domains \(0\.14% of 4,276\)/);
    expect(sentence).not.toContain("1,996");
  });

  it("names all three in one sentence, and says which unit the ranking uses", () => {
    const p = population(rows, addresses);
    const sentence = populationSentence(p);
    expect(sentence).toMatch(/hostnames/);
    expect(sentence).toMatch(/operators/);
    expect(sentence).toMatch(/payout addresses/);
    expect(rankingUnitSentence(p)).toContain("not wallets");
  });

  it("names the biases, the capture dates and the address floor, and publishes no sellers estimate (#1264)", () => {
    const p = population(rows, addresses, "2026-11-30", "2026-12-05");
    const sentence = populationSentence(p);
    expect(sentence).toMatch(/overcounts/);
    expect(sentence).toMatch(/floor/);
    expect(sentence).toMatch(/undercounts/);
    expect(sentence).toMatch(/bracket/);
    expect(sentence).toMatch(/do not publish a sellers estimate/i);
    expect(sentence).toContain("2026-11-30");
    expect(sentence).toContain("2026-12-05");
    expect(sentence).toMatch(/operators under the shipped rule/);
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
