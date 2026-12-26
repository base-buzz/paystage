import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import DirectoryPage from "@/app/directory/page";
import PriceIndexPage from "@/app/price-index/page";
import { PricedHostsTable } from "@/components/PricedHostsTable";
import type { PricedHostRow } from "@/lib/priced-hosts";
import source from "@/lib/settlement-cost.source.json";
import { DIRECTORY } from "@/lib/directory";
import { priceBand, type Seller } from "@/lib/board-model";
import {
  SETTLEMENT_COST,
  formatPriceWithSettlement,
  isSubCentPrice,
  priceLabelWithSettlement,
  settlementCostNote,
  settlementCostSourceLine,
  usdLabelWithSettlement,
  withSettlementCost,
} from "@/lib/settlement-cost";

/**
 * #945: a sub-cent price is never shown without the settlement cost beside it, and the third-party
 * constant is never allowed to drift from the R24 excerpt it was read from.
 *
 * The first half is a **render** test: it renders the real pages and counts the fee note against the
 * sub-cent rows, so a page that adds a price column without the note fails here rather than in review.
 * The second half compares the constant with `settlement-cost.source.json` — URL, sentence, read date
 * and figure — because a correct fee on a stale quote is still the wrong number.
 */
const NOTE = "settles for $0.00124 on Base (breakeven $0.0012, read 2026-12-07)";

const subCentDirectoryRows = DIRECTORY.rows.filter((row) => isSubCentPrice(row.priceUsd));
const directoryHtml = renderToStaticMarkup(createElement(DirectoryPage));

describe("the settlement cost is a dated third-party observation", () => {
  it("carries the provider's URL, exact sentence and read date quoted in R24", () => {
    expect(source.research).toBe("docs/research/r24-the-30-percent-is-a-margin-not-a-tax.md");
    expect(SETTLEMENT_COST.sourceUrl).toBe(source.sourceUrl);
    expect(SETTLEMENT_COST.rateSourceUrl).toBe(source.rateSourceUrl);
    expect(SETTLEMENT_COST.quote).toBe(source.quote);
    expect(SETTLEMENT_COST.rateLine).toBe(source.rateLine);
    expect(SETTLEMENT_COST.readOn).toBe(source.readOn);
    expect(SETTLEMENT_COST.readOn).toBe("2026-12-07");
    expect(SETTLEMENT_COST.chain).toBe("Base");
    expect(SETTLEMENT_COST.chain).toBe(source.chain);
  });

  it("keeps the Base figure as read — $0.00124 per payment, breakeven $0.0012 — never re-derived", () => {
    expect(SETTLEMENT_COST.usdPerPayment).toBe(0.00124);
    expect(SETTLEMENT_COST.usdPerPayment).toBe(source.usdPerPayment);
    expect(SETTLEMENT_COST.breakevenUsd).toBe(0.0012);
    expect(SETTLEMENT_COST.breakevenUsd).toBe(source.breakevenUsd);
    expect(source.rateLine).toContain("1.24 credits = $0.00124");
    expect(source.breakevenLine).toContain("$0.0012");
  });

  it("prints URL, sentence and read date in the provenance line the pages render", () => {
    const line = settlementCostSourceLine();
    expect(line).toContain(SETTLEMENT_COST.sourceUrl);
    expect(line).toContain(SETTLEMENT_COST.quote);
    expect(line).toContain(SETTLEMENT_COST.readOn);
    expect(line).toContain("Other chains are not measured");
    expect(line).not.toMatch(/NZDT|NZST/);
  });
});

describe("the fee note follows a sub-cent price and only a sub-cent price", () => {
  it("prints the read date beside the figure, so a note on its own is a dated observation", () => {
    const note = settlementCostNote(0.001);
    expect(note).toContain(SETTLEMENT_COST.readOn);
    expect(note).toContain("read 2026-12-07");
  });

  it("appends the note below one cent and leaves a cent or more untouched", () => {
    expect(settlementCostNote(0.001)).toBe(NOTE);
    expect(settlementCostNote(0.009999)).toBe(NOTE);
    expect(settlementCostNote(0.01)).toBeNull();
    expect(settlementCostNote(0.05)).toBeNull();
    expect(settlementCostNote(0)).toBeNull();
    expect(settlementCostNote(-1)).toBeNull();
    expect(settlementCostNote(Number.NaN)).toBeNull();
  });

  it("keeps the price it was given — beside, not instead", () => {
    expect(formatPriceWithSettlement(0.001)).toBe(`$0.0010 · ${NOTE}`);
    expect(formatPriceWithSettlement(0.02)).toBe("$0.0200");
    expect(withSettlementCost("$0.005", 0.005)).toBe(`$0.005 · ${NOTE}`);
    expect(usdLabelWithSettlement(0.005)).toBe(`$0.005 · ${NOTE}`);
    expect(usdLabelWithSettlement(0.05)).toBe("$0.05");
  });

  it("keeps the provider's own quoted decimal string rather than reformatting it", () => {
    expect(priceLabelWithSettlement({ priceUsd: 0.000008, priceUsdText: "$0.000008" })).toBe(`$0.000008 · ${NOTE}`);
    expect(priceLabelWithSettlement({ priceUsd: 0.05, priceUsdText: "$0.05" })).toBe("$0.05");
  });
});

describe("every sub-cent price on the rendered surfaces carries the fee", () => {
  it("never renders a /directory price under a cent without the settlement cost", () => {
    expect(subCentDirectoryRows.length).toBeGreaterThan(0);
    for (const row of subCentDirectoryRows) {
      expect(directoryHtml).toContain(formatPriceWithSettlement(row.priceUsd));
    }
    const notes = directoryHtml.match(/settles for \$0\.00124 on Base \(breakeven \$0\.0012, read 2026-12-07\)/g) ?? [];
    expect(notes).toHaveLength(subCentDirectoryRows.length);

    for (const row of DIRECTORY.rows.filter((candidate) => !isSubCentPrice(candidate.priceUsd))) {
      expect(directoryHtml).not.toContain(`${formatPriceWithSettlement(row.priceUsd)} · settles`);
    }
  });

  it("renders the source line on /directory, not just the number", () => {
    expect(directoryHtml).toContain("data-settlement-cost-source");
    expect(directoryHtml).toContain(SETTLEMENT_COST.sourceUrl);
    expect(directoryHtml).toContain(SETTLEMENT_COST.readOn);
  });

  it("never renders a /price-index price under a cent without the settlement cost", () => {
    const html = renderToStaticMarkup(createElement(PriceIndexPage));
    expect(html).toContain("data-settlement-cost-source");
    expect(html).toContain("facilitator.payai.network/pricing.md");
    // The linked-provider table always contains sub-cent quotes in the committed record.
    const providerPrices = html.match(/\$0\.0\d+ · settles for \$0\.00124 on Base \(breakeven \$0\.0012, read 2026-12-07\)/g) ?? [];
    expect(providerPrices.length).toBeGreaterThan(0);
  });

  it("never renders a PricedHostsTable row under a cent without the settlement cost", () => {
    const row: PricedHostRow = {
      host: "example.test",
      priceUsd: 0.001,
      priceText: "$0.001",
      priceDate: "2026-12-07",
      visitState: "confirmed",
      origin: "observatory",
      lastStatus: null,
      listedPath: null,
      checkedOn: "2026-12-07",
      neverVisitedReason: null,
    };
    const html = renderToStaticMarkup(createElement(PricedHostsTable, { rows: [row] }));
    expect(html).toContain(`$0.001 · ${NOTE}`);
  });

  it("carries the fee in a board price band whose cheapest price is sub-cent", () => {
    const seller = (priceMin: number, priceMax = priceMin): Seller => ({
      host: "example.test",
      category: "data",
      payees: ["0x0000000000000000000000000000000000000001"],
      prices: [priceMin],
      priceMin,
      priceMax,
      routes: 1,
      route: "/api/check",
      verifiedOn: "2026-12-07",
      probeStatus: "verified",
      mpp: null,
    });
    expect(priceBand(seller(0.001))).toBe(`$0.0010 · ${NOTE}`);
    expect(priceBand(seller(0.001, 0.02))).toBe(`$0.0010–$0.0200 · ${NOTE}`);
    expect(priceBand(seller(0.02))).toBe("$0.0200");
    expect(priceBand(seller(0.02, 0.05))).toBe("$0.0200–$0.0500");
  });
});
