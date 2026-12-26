import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import BoardSiteMethodPage from "@/app/board-site/method/page";
import PriceIndexPage from "@/app/price-index/page";
import { MarketCoverage } from "@/components/board-site/MarketSections";
import { MARKET_NOTE } from "@/lib/listings";
import {
  IDENTICAL_FIGURE_OVER_GROUPING,
  MARKET_COUNTS,
  MARKET_COUNT_UNITS,
  MARKET_COUNTS_RECORDED_ON,
  PAYEE_JOIN_SELLER_COUNT,
  marketCount,
  marketCountLine,
  marketCountsSentence,
  sellerCountLine,
} from "@/lib/payee-figures";
import { PROVIDER_RESOURCES } from "@/lib/provider-resources";
import { formatPopulation } from "@/lib/population-figure";
import type { MarketView } from "@/lib/board-model";

/**
 * #1117 / #1119 / R325 / R326 — the four market counts side by side with their units and windows,
 * the 28% over-grouping beside the identical-figure groups, and the seller count from the payee join.
 *
 * The rows' proof is both a positive and a negative fixture: `~1,310 sellers` and
 * `~1,310 identical-figure groups (sellers)` fail the copy guard while
 * `~1,310 identical-figure groups (price artefact, 28% over-grouped)` passes; a percentile without
 * a population fails while one over its population passes; and the board keeps its existing
 * "hosts, not sellers" sentences.
 */
const requireFromTest = createRequire(import.meta.url);
const { scanText, findGroupCountSellerLabels, findUnitlessSellerCounts, findUnpopulatedPercentiles } = requireFromTest(
  "../../../scripts/lib/market-count-units.mjs",
) as {
  scanText: (text: string, file?: string) => { rule: string; phrase: string }[];
  findGroupCountSellerLabels: (text: string, file?: string, groupCountValue?: number) => { rule: string; phrase: string }[];
  findUnitlessSellerCounts: (text: string, file?: string) => { rule: string; phrase: string }[];
  findUnpopulatedPercentiles: (text: string, file?: string) => { rule: string; phrase: string }[];
};

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

vi.mock("@/lib/board", () => ({
  readBoard: async () => ({ ok: false, reason: "test-unreadable", query: "" }),
  unavailableReason: () => "test-unreadable",
}));

function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .trim();
}

describe("#1117 the four market counts are side by side with their units and windows", () => {
  it("publishes exactly the four units the row names", () => {
    expect(MARKET_COUNT_UNITS).toEqual([
      "host listings",
      "identical-figure groups",
      "payee addresses",
      "shipping payees",
    ]);
    expect(MARKET_COUNTS.map((count) => count.unit)).toEqual([...MARKET_COUNT_UNITS]);
    expect(MARKET_COUNTS_RECORDED_ON).toBe("2026-12-13");
  });

  it("renders the exact side-by-side line with the price-artefact label and 28% over-grouping beside the identical-figure groups", () => {
    expect(marketCountLine()).toBe(
      "4,723 host listings · ~1,310 identical-figure groups (price artefact, 28% over-grouped, lower bound on sharing) · 2,361 payee addresses · 308 shipping payees",
    );
    expect(marketCountsSentence()).toContain(marketCountLine());
    expect(marketCountsSentence()).toContain("seller count is the payee join's");
  });

  it("derives the host-listing count from the committed record and closes the proxy arithmetic", () => {
    const host = marketCount("host-listings");
    expect(host.value).toBe(4723);
    expect(host.value).toBe(PROVIDER_RESOURCES.population.withPricedPath);
    expect(
      formatPopulation({
        count: host.value,
        population: "hostnames",
        source: { file: "provider-resources.generated.json", field: "population.withPricedPath" },
        date: "",
      }),
    ).toBe("4,723");

    const proxy = marketCount("identical-figure-groups");
    expect(proxy.value).toBe(1310);
    expect(proxy.display).toBe("~1,310");
    expect(proxy.proxy).toBe(true);
    expect(proxy.priceArtefact).toBe(true);
    expect(proxy.note).toMatch(/price artefact/i);
    expect(proxy.note).toMatch(/lower bound on sharing/i);
    expect(proxy.note).toMatch(/not a seller count/i);
    const a = proxy.arithmetic!;
    expect(a.matched - a.sharedHosts + a.multiHostGroups + a.unmatched).toBe(proxy.value);

    expect(marketCount("payee-addresses").value).toBe(2361);
    expect(marketCount("shipping-payees").value).toBe(308);
    expect(marketCount("shipping-payees").value).toBeLessThan(marketCount("payee-addresses").value);
  });

  it("publishes R326's 28% over-grouping beside the identical-figure groups", () => {
    const over = IDENTICAL_FIGURE_OVER_GROUPING;
    expect(over.overGroupedPct).toBe(28);
    expect(over.overGroupedGroups).toBe(115);
    expect(over.singlePayeeGroups).toBe(272);
    expect(over.noPayeeGroups).toBe(20);
    expect(over.multiHostGroups).toBe(407);
    expect(over.singlePayeeGroups + over.overGroupedGroups + over.noPayeeGroups).toBe(over.multiHostGroups);
    expect(Math.round((over.overGroupedGroups / over.multiHostGroups) * 100)).toBe(over.overGroupedPct);
    expect(over.hostsInSinglePayeeGroups).toBe(2161);
    expect(over.hostsInMultiHostGroups).toBe(4782);
    expect(over.singlePayeeHostPct).toBe(45);
    expect(over.medianValuePerTransferOverGroupedUsd).toBe(0.0075);
    expect(over.medianValuePerTransferAllGroupsUsd).toBe(0.0093);
    expect(over.payeeSweepDate).toBe("2026-12-06");
    expect(over.method).toMatch(/R326/);
    expect(over.method).toMatch(/115 \(28%\)/);
  });

  it("makes the seller count the payee join's (2,361 payee records · 308 shipping payees), not the grouping's", () => {
    expect(PAYEE_JOIN_SELLER_COUNT).toEqual({
      basis: "payee join, never the identical-figure grouping",
      payeeRecords: 2361,
      shippingPayees: 308,
      payeeSweepDate: "2026-12-06",
    });
    expect(sellerCountLine()).toContain("The seller count is the payee join's");
    expect(sellerCountLine()).toContain("2,361 payee records");
    expect(sellerCountLine()).toContain("308 shipping payees");
    expect(sellerCountLine()).not.toMatch(/1,310 seller/i);
  });

  it("gives every count a window, capture date, source and derivation", () => {
    for (const count of MARKET_COUNTS) {
      expect(count.window, `${count.id} window`).toMatch(/7-day|sweep 2026-12-06|2026-12-13|2026-12-04/);
      expect(count.captureDate, `${count.id} capture date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(count.source, `${count.id} source`).not.toBe("");
      expect(count.derivation, `${count.id} derivation`).not.toBe("");
    }
  });
});

describe("#1117 / #1119 the guard fails a seller-labelled group count and a percentile without a population", () => {
  it('fails "1,310 sellers" while "1,310 identical-figure groups" passes', () => {
    const failed = scanText("1,310 sellers");
    expect(failed.map((problem) => problem.rule)).toContain("seller-count-without-unit");
    expect(failed.map((problem) => problem.rule)).toContain("group-count-with-seller-label");
    expect(failed.find((problem) => problem.rule === "group-count-with-seller-label")!.phrase).toBe("1,310 sellers");
    expect(scanText("1,310 identical-figure groups")).toEqual([]);
    expect(findUnitlessSellerCounts("~1,310 sellers")).toHaveLength(1);
    for (const good of ["4,723 host listings", "2,361 payee addresses", "308 shipping payees"]) {
      expect(scanText(good), good).toEqual([]);
    }
  });

  it("fails a group count with a seller label even when another unit is in the same sentence", () => {
    for (const bad of [
      "~1,310 sellers across 4,723 host listings, after the proxy join.",
      "~1,310 identical-figure groups (sellers).",
      "The ~1,310 identical-figure groups are our seller count.",
      "The group count is 1,310 sellers.",
    ]) {
      const problems = findGroupCountSellerLabels(bad);
      expect(problems.map((problem) => problem.rule), bad).toContain("group-count-with-seller-label");
    }
    expect(scanText(marketCountLine())).toEqual([]);
    expect(scanText(sellerCountLine())).toEqual([]);
  });

  it("fails a percentile without a population and allows one over its stated population", () => {
    expect(findUnpopulatedPercentiles("p90 is $0.03")).toHaveLength(1);
    expect(findUnpopulatedPercentiles("p90 over 4,723 host listings is $0.05")).toEqual([]);
    expect(findUnpopulatedPercentiles("p90 over ~1,310 identical-figure groups is $0.03")).toEqual([]);
  });

  it("keeps the board's existing hosts-not-sellers sentences", () => {
    const sections = readFileSync(`${ROOT}apps/console/src/components/board-site/MarketSections.tsx`, "utf8");
    expect(sections).toContain("These are host listings, not distinct payees");
    expect(MARKET_NOTE).toContain("not a seller count");
    expect(findUnitlessSellerCounts("These are hosts, not sellers — the distinct-payee count is above.")).toEqual([]);
    const rankings = readFileSync(`${ROOT}apps/console/src/components/board-site/MarketRankings.tsx`, "utf8");
    expect(rankings).toContain("A listing count is not a seller count");
  });
});

describe("#1117 / #1119 the surfaces render all four counts with windows, the 28% over-grouping, and the payee-join seller count", () => {
  it("renders the four counts side by side on /price-index, and its p90 names its population", () => {
    const text = textOf(renderToStaticMarkup(createElement(PriceIndexPage)));
    expect(text).toContain(marketCountLine());
    expect(text).toContain(sellerCountLine());
    expect(text).toMatch(/~1,310 identical-figure groups \(price artefact, 28% over-grouped/i);
    expect(text).toContain("The seller count is the payee join's: 2,361 payee records");
    expect(text).toContain("308 shipping payees");
    expect(text).toContain("derives no seller count");
    for (const count of MARKET_COUNTS) {
      expect(text, `${count.id} display`).toContain(`${count.display} ${count.unit}`);
      expect(text, `${count.id} window`).toContain(count.window);
    }
    expect(findUnitlessSellerCounts(text)).toEqual([]);
    expect(findGroupCountSellerLabels(text)).toEqual([]);
    expect(findUnpopulatedPercentiles(text)).toEqual([]);
    expect(text).toMatch(/p90[^.]{0,80}(?:host listings|priced hosts)/i);
  });

  it("renders the four counts side by side on the board's method page", async () => {
    const element = await BoardSiteMethodPage();
    const text = textOf(renderToStaticMarkup(element));
    expect(text).toContain(marketCountLine());
    expect(text).toContain(sellerCountLine());
    expect(text).toMatch(/~1,310 identical-figure groups \(price artefact, 28% over-grouped/i);
    for (const count of MARKET_COUNTS) {
      expect(text, `${count.id} display`).toContain(`${count.display} ${count.unit}`);
      expect(text, `${count.id} window`).toContain(count.window);
    }
    expect(findUnitlessSellerCounts(text)).toEqual([]);
    expect(findGroupCountSellerLabels(text)).toEqual([]);
    expect(findUnpopulatedPercentiles(text)).toEqual([]);
  });

  it("fails when a page prints a group count with a seller label", () => {
    const page = textOf(renderToStaticMarkup(createElement(PriceIndexPage)));
    expect(findGroupCountSellerLabels(page)).toEqual([]);

    const labelledAsSellers = page.replace("~1,310 identical-figure groups", "~1,310 sellers");
    expect(labelledAsSellers).not.toBe(page);
    expect(findGroupCountSellerLabels(labelledAsSellers).map((problem) => problem.rule)).toContain(
      "group-count-with-seller-label",
    );

    const unitStillThere = page.replace(
      "~1,310 identical-figure groups (price artefact, 28% over-grouped, lower bound on sharing)",
      "~1,310 identical-figure groups (sellers)",
    );
    expect(unitStillThere).not.toBe(page);
    expect(findGroupCountSellerLabels(unitStillThere).map((problem) => problem.rule)).toContain(
      "group-count-with-seller-label",
    );

    // A page source string, as the CI guard reads it: a group count labelled sellers fails even
    // beside another unit, while the panel's real line passes.
    const badSource = 'const label = "~1,310 sellers across 4,723 host listings";';
    expect(scanText(badSource).map((problem) => problem.rule)).toContain("group-count-with-seller-label");
    expect(scanText(`const label = "${marketCountLine()}";`)).toEqual([]);
  });

  it("keeps the board coverage's hosts-not-sellers sentence when rendered", () => {
    const market = {
      now: Date.parse("2026-12-13T00:00:00Z"),
      source: { source: "x402 Observatory", capturedOn: "2026-12-01", generatedAt: "2026-11-30T22:00:37.633Z", windowDays: 7, definition: "test" },
      summary: {
        marketSellers: 0,
        ranked: 0,
        withKnownPayee: 0,
        withoutPayee: 0,
        indexSettlements7d: 0,
        indexAttributed7d: 0,
        indexDropped7d: 0,
        settledLastHour: 0,
        hot: [],
        excludedFromRanking: 0,
        truncated: false,
      },
    } as unknown as MarketView;
    const text = textOf(renderToStaticMarkup(createElement(MarketCoverage, { market })));
    expect(text).toContain("These are host listings, not distinct payees");
  });
});
