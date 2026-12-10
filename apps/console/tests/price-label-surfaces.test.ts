import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import DirectoryPage from "@/app/directory/page";
import PayeeMarketPage from "@/app/market/payees/page";
import PriceIndexPage from "@/app/price-index/page";
import { DIRECTORY, formatPrice as formatDirectoryPrice } from "@/lib/directory";
import { PAYEE_MARKET, formatUsd as formatPayeeUsd } from "@/lib/market-payees";
import { formatUsd as formatBoardUsd, priceBand, type Seller } from "@/lib/board-model";
import { PROVIDER_RESOURCES, priceLabel as providerPriceLabel, usdLabel } from "@/lib/provider-resources";
import { challengePriceRows, challengePriceLabel, pagePriceLabel } from "@/lib/provider-paths";
import { withheldPagePrices, withheldPriceLabel } from "@/lib/page-path-liveness";
import { pricedHosts } from "@/lib/priced-hosts";
import { formatPrice, priceLabelProblem } from "@/lib/price-label";

/**
 * #944: every rendered price names its chain and asset before the dollar figure.
 *
 * The pages are rendered to static markup and every `data-price` attribute is checked, so a call
 * site that goes back to a hand-built `$` string (or drops its label) turns this red. The model
 * helpers are checked over their complete data sets too, not one sample.
 */

const pages = [
  ["/directory", DirectoryPage()],
  ["/price-index", PriceIndexPage()],
  ["/market/payees", PayeeMarketPage()],
] as const;

function renderedPrices(html: string): string[] {
  return [...html.matchAll(/data-price="([^"]*)"/g)].map((match) => match[1]);
}

describe("rendered price surfaces", () => {
  it("renders at least one checkable price on every surface covered here", () => {
    for (const [name, page] of pages) {
      const html = renderToStaticMarkup(createElement(() => page));
      expect(renderedPrices(html).length, `${name} rendered no data-price attributes`).toBeGreaterThan(0);
    }
  });

  it("fails if any rendered price prints $ before its asset/chain label", () => {
    const problems: string[] = [];
    for (const [name, page] of pages) {
      const html = renderToStaticMarkup(createElement(() => page));
      for (const price of renderedPrices(html)) {
        const problem = priceLabelProblem(price);
        if (problem) problems.push(`${name}: ${problem}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("checks every directory row and every payee income figure, not a sample", () => {
    for (const row of DIRECTORY.rows) {
      const text = formatDirectoryPrice(row.priceUsd, row.chain);
      expect(priceLabelProblem(text), text).toBeNull();
      // The chain the row recorded is named before the figure.
      expect(text.indexOf(row.chain)).toBeGreaterThanOrEqual(0);
      expect(text.indexOf(row.chain)).toBeLessThan(text.indexOf("$"));
    }
    for (const row of [...PAYEE_MARKET.incomeRanking.top, ...PAYEE_MARKET.payees]) {
      expect(priceLabelProblem(formatPayeeUsd(row.incomeUsd))).toBeNull();
    }
  });

  it("checks every provider price, every 402 price and every withheld page price", () => {
    for (const provider of PROVIDER_RESOURCES.providers) {
      expect(priceLabelProblem(providerPriceLabel(provider))).toBeNull();
    }
    for (const value of [
      PROVIDER_RESOURCES.distribution.p50Usd,
      PROVIDER_RESOURCES.distribution.p90Usd,
      PROVIDER_RESOURCES.distribution.minUsd,
      PROVIDER_RESOURCES.distribution.maxUsd,
    ]) {
      expect(priceLabelProblem(usdLabel(value))).toBeNull();
    }
    for (const row of challengePriceRows()) {
      expect(priceLabelProblem(challengePriceLabel(row))).toBeNull();
      const aid = pagePriceLabel(row);
      if (aid !== null) expect(priceLabelProblem(aid)).toBeNull();
    }
    for (const row of withheldPagePrices()) {
      expect(priceLabelProblem(withheldPriceLabel(row))).toBeNull();
    }
  });

  it("checks every priced host and the board's bands and settlements", () => {
    for (const row of pricedHosts()) {
      expect(priceLabelProblem(formatBoardUsd(row.priceUsd))).toBeNull();
    }
    const sellers: Seller[] = [
      {
        host: "one.test",
        category: "data",
        payees: ["0x0000000000000000000000000000000000000001"],
        prices: [0.001, 0.002],
        priceMin: 0.001,
        priceMax: 0.002,
        chains: ["Base"],
        routes: 2,
        route: "/x",
        verifiedOn: "2026-12-01",
        probeStatus: "verified",
      },
      {
        host: "many.test",
        category: "data",
        payees: ["0x0000000000000000000000000000000000000002"],
        prices: [0.01],
        priceMin: 0.01,
        priceMax: 0.01,
        chains: ["Base", "Solana"],
        routes: 2,
        route: "/x",
        verifiedOn: "2026-12-01",
        probeStatus: "verified",
      },
    ];
    for (const seller of sellers) {
      expect(priceLabelProblem(priceBand(seller))).toBeNull();
      expect(priceBand(seller).indexOf("$")).toBeGreaterThan(0);
    }
    expect(priceLabelProblem(formatBoardUsd(0.162))).toBeNull();
  });

  it("its guard rejects the regression it exists for", () => {
    // The shape #944 removes: a bare dollar figure with no chain/asset before it.
    expect(priceLabelProblem("$0.0042")).not.toBeNull();
    expect(priceLabelProblem("attributed income · $12.34")).not.toBeNull();
    expect(priceLabelProblem(formatPrice({ amountAtomic: "4200", decimals: 6, asset: "USDC", chain: "Base" }))).toBeNull();
  });
});
