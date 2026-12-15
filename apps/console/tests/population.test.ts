/**
 * #672 / #1264: the same market, counted two ways.
 *
 * x402stats counts wallets; we count hostnames. Neither is wrong, and a page that shows one number without naming its unit
 * invites a comparison that cannot be made. The operator figure was dropped from publication (#1264): a suffix rule
 * collapsed shared platforms and undercounted sellers by an order of magnitude, so the sentence now publishes the two
 * factual counts with their opposite biases named, labels addresses a floor, and states the bracket instead of a derived
 * sellers estimate.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { population, populationSentence, rankingUnitSentence } from "@/lib/population";
import { MarketObservatoryPanel } from "@/components/MarketObservatoryPanel";
import { MarketTable } from "@/components/board-site/MarketSections";
import { deriveMarket } from "@/lib/board-model";
import type { MarketSeller } from "@/lib/listings";

const rows = [{ host: "a.example.com" }, { host: "b.example.com" }, { host: "console.a.example.com" }];
const addresses = [{ payTo: "0xAAA" }, { payTo: "0xaaa" }, { payTo: "0xBBB" }];

const NOW = Date.UTC(2026, 11, 3, 12);

function seller(overrides: Partial<MarketSeller> = {}): MarketSeller {
  return {
    host: "seller.example",
    name: null,
    settlements7d: 10,
    payers7d: 3,
    income7dUsd: 100,
    networks: ["eip155:8453"],
    base: true,
    checkedAt: "2026-12-01",
    provenance: ["observatory"],
    payees: [],
    ...overrides,
  };
}

describe("the two population figures", () => {
  it("counts hostnames and addresses from the committed data and publishes no operator count", () => {
    const p = population(rows, addresses);
    expect(p.hostnames).toBe(3);
    expect(p.addresses).toBe(2); // case-insensitive, so 0xAAA and 0xaaa are one address
    expect(p).not.toHaveProperty("operators");
    expect(p.rankingUnit).toBe("hostname");
  });

  it("names both counts, their opposite biases, the floor and the bracket without an operator figure", () => {
    const p = population(rows, addresses);
    const sentence = populationSentence(p);
    expect(sentence).toMatch(/hostnames/);
    expect(sentence).toMatch(/payout addresses/);
    expect(sentence).toMatch(/overcounts/);
    expect(sentence).toMatch(/floor/);
    expect(sentence).toMatch(/undercounts/);
    expect(sentence).toMatch(/bracket/);
    expect(sentence).toMatch(/do not publish a sellers estimate/i);
    expect(sentence).not.toMatch(/\boperators?\b/i);
    expect(rankingUnitSentence(p)).toContain("not wallets");
  });

  it("renders both figures, the floor label and the ranking unit on the market panel", () => {
    const html = renderToStaticMarkup(createElement(MarketObservatoryPanel, {}));
    expect(html).toContain("Population, counted two ways");
    expect(html).toContain("payout addresses");
    expect(html).toContain("floor");
    expect(html).toContain("not wallets");
    expect(html).not.toContain("counted three ways");
    expect(html).not.toMatch(/\d[\d,]*\s+operators\b/);
  });

  it("publishes no operator count on the board's market table either", () => {
    const view = deriveMarket([seller()], [], NOW);
    const html = renderToStaticMarkup(createElement(MarketTable, { market: view }));
    expect(html).not.toMatch(/\d[\d,]*\s+operators\b/);
    expect(html).not.toContain("registrable domain");
  });
});

describe("#727 the two windows and the population beside a total", () => {
  it("states the intra-hour stability, the daily movement and the provider population", () => {
    const html = renderToStaticMarkup(createElement(MarketObservatoryPanel, {}));
    expect(html).toContain("What moves, and over what window");
    expect(html).toMatch(/0\.13%/);
    expect(html).toMatch(/125 more providers/);
    expect(html).toMatch(/providers<\/strong> in this\s+capture|providers in this/);
    expect(html).toContain("tolerates a provider movement of up to");
  });
});
