import { describe, expect, it } from "vitest";
import {
  CENSUS_PRICE,
  censusPriceSentence,
  cheapestNetwork,
  formatCensusUsd,
  pageHigherOutliers,
  widestGapSentence,
} from "@/lib/census-price-accept";

/**
 * #1705 — the census price field on 402board.
 *
 * The 402 accept is the quote and the observatory page figure is advertised; the panel must never
 * present the advertised figure as the price. These run against the committed record, the same bytes
 * the page reads.
 */

describe("#1705 the census price field", () => {
  it("labels the 402 accept as the quote and the page figure as advertised, never the reverse", () => {
    // The panel's markers are checked in scripts/check-census-price-accept.mjs; this test
    // asserts the record and its labels, because react-dom is not installed in this workspace.
    expect(CENSUS_PRICE.labels.advertised).toMatch(/not a quote/);
    expect(CENSUS_PRICE.labels.quote).toMatch(/402 accept/);
    expect(censusPriceSentence()).toContain("not a quote");
    expect(censusPriceSentence()).toContain("the 402 accept is what a payer is quoted");
  });

  it("closes its population and prints the verdict split", () => {
    const p = CENSUS_PRICE.population;
    expect(p.agrees + p.differs).toBe(p.hostsWithBoth);
    expect(p.pageHigher + p.pageLower + p.pageBetween).toBe(p.differs);
    const sentence = censusPriceSentence();
    expect(sentence).toContain(String(p.hostsWithBoth).replace(/\B(?=(\d{3})+(?!\d))/g, ","));
    expect(sentence).toContain("advertise a $0 page figure");
    expect(sentence).toContain("do not:");
  });

  it("names the page-higher outliers with both figures", () => {
    const outliers = pageHigherOutliers();
    expect(outliers.length).toBeGreaterThan(0);
    for (const row of outliers) expect(row.verdict).toBe("page-higher");
    const polynews = CENSUS_PRICE.hosts.find((row) => row.host === "polynews.news");
    expect(polynews).toBeTruthy();
    expect(polynews!.advertisedUsd).toBe(500);
    expect(polynews!.quoteUsd).toBe(0.001);
    expect(widestGapSentence()).toContain("polynews.news");
  });

  it("lists every host that quotes more than one price by network, one price per network", () => {
    expect(CENSUS_PRICE.networkVarying.length).toBe(CENSUS_PRICE.population.networkVarying);
    for (const row of CENSUS_PRICE.networkVarying) {
      const networks = row.networks.map((entry) => entry.network);
      expect(new Set(networks).size).toBe(networks.length);
      expect(new Set(row.networks.map((entry) => entry.minUsd)).size).toBeGreaterThan(1);
      expect(row.networks.length).toBeGreaterThan(1);
      const cheapest = cheapestNetwork(row)!;
      expect(cheapest.minUsd).toBe(Math.min(...row.networks.map((entry) => entry.minUsd)));
    }
  });

  it("formats a price without inventing precision, and never rounds a real price to $0", () => {
    expect(formatCensusUsd(0.001)).toBe("$0.001");
    expect(formatCensusUsd(0.000000001)).toBe("$1e-9");
    expect(formatCensusUsd(0.000000015)).toBe("$1.5e-8");
    expect(formatCensusUsd(0)).toBe("$0");
    expect(formatCensusUsd(500)).toBe("$500.00");
    expect(formatCensusUsd(Number.NaN)).toBe("not known");
    /** The record's smallest positive price is 1e-9; a formatter that prints it as $0 loses it. */
    const prices = [...CENSUS_PRICE.hosts.map((row) => row.quoteUsd), ...CENSUS_PRICE.networkVarying.flatMap((row) => row.networks.map((entry) => entry.minUsd))];
    expect(prices.filter((value) => value > 0).every((value) => formatCensusUsd(value) !== "$0")).toBe(true);
  });
});
