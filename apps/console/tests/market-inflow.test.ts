import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { InflowBandPanel } from "@/components/board-site/InflowBandPanel";
import { IncomeRanking } from "@/components/board-site/MarketRankings";
import {
  INCOME7DUSD_DEFINITION,
  INCOME7DUSD_INCLUDES_NON_X402,
  INFLOW_CAPTURE,
  INFLOW_CAPTURE_DATE,
  INFLOW_LABEL,
  PAYABLE_INFLOW_ROWS,
  bandFor,
  inflowTotals,
  money,
  perTransferLabel,
  topInflowRows,
  topInflowSentence,
} from "@/lib/market-inflow";

/**
 * #1792 — the income is USDC inflow, not x402 revenue.
 *
 * The row's evidence is R726: the top incomes average $7,829, $85.5, $73.4 and $146 per transfer
 * against $0.001–$0.02 advertised prices, and only ax1 is x402-scale. These assertions hold the
 * three properties that keep the page honest:
 *
 *  1. every aggregate re-derives from the committed capture rather than being retyped;
 *  2. a row is in band only when its own average is at or below its own advertised price, and an
 *     unpriced row is never assumed in band;
 *  3. the rendered page labels the figure as USDC inflow, prints the per-transfer average beside it,
 *     and states that the field includes non-x402 inflows.
 */
const html = renderToStaticMarkup(createElement(InflowBandPanel));
const text = (fragment: string): string =>
  fragment
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

function row(overrides: Partial<Parameters<typeof bandFor>[0]> = {}) {
  return { host: "a.example", income7dUsd: 100, transfers7d: 100, payers7d: 10, cheapestUsd: null, ...overrides };
}

describe("#1792 the band is the row's own average against its own price", () => {
  it("puts an average at or below the advertised price in band", () => {
    expect(bandFor(row({ cheapestUsd: 1 })).status).toBe("in-band");
    expect(bandFor(row({ cheapestUsd: 1 })).multipleOfPrice).toBe(1);
    expect(bandFor(row({ income7dUsd: 50, cheapestUsd: 1 })).status).toBe("in-band");
  });

  it("puts an average above the advertised price out of band, with the multiple", () => {
    const verdict = bandFor(row({ income7dUsd: 1000, cheapestUsd: 0.001 }));
    expect(verdict.status).toBe("above-band");
    expect(verdict.multipleOfPrice).toBe(10_000);
  });

  it("never assumes an unpriced row is in band", () => {
    const verdict = bandFor(row({ cheapestUsd: null }));
    expect(verdict.status).toBe("unpriced");
    expect(verdict.perTransferUsd).toBe(1);
    expect(perTransferLabel(row({ cheapestUsd: null }))).toContain("no advertised price");
  });
});

describe("#1792 every aggregate re-derives from the committed capture", () => {
  const totals = inflowTotals(undefined, 5.01);

  it("counts the payable hosts and their distinct inflow values", () => {
    expect(totals.hosts).toBe(PAYABLE_INFLOW_ROWS.length);
    expect(totals.distinctIncomeValues).toBe(new Set(PAYABLE_INFLOW_ROWS.map((entry) => entry.income7dUsd)).size);
    expect(totals.distinctIncomeValues).toBeLessThan(totals.hosts);
    expect(totals.dedupedUsd).toBeLessThan(totals.summedUsd);
  });

  it("splits priced hosts into in band, above band and unpriced with nothing lost", () => {
    expect(totals.pricedHosts + totals.unpricedHosts).toBe(totals.hosts);
    expect(totals.inBandHosts + totals.aboveBandHosts).toBe(totals.pricedHosts);
    expect(totals.inBandHosts).toBeGreaterThan(0);
    expect(totals.aboveBandHosts).toBeGreaterThan(totals.inBandHosts);
  });

  it("ranks one row per distinct inflow value", () => {
    const top = topInflowRows(8);
    expect(top).toHaveLength(8);
    expect(new Set(top.map((entry) => entry.income7dUsd)).size).toBe(8);
    for (let i = 1; i < top.length; i += 1) expect(top[i - 1].income7dUsd).toBeGreaterThan(top[i].income7dUsd);
  });

  it("names the top incomes as inflows with their per-transfer ratio and only ax1 in band", () => {
    const sentence = topInflowSentence();
    expect(sentence).toContain("inflows, not x402 revenue");
    for (const entry of topInflowRows(4)) expect(sentence).toContain(entry.host);
    expect(sentence).toContain("only ax1-new.vercel.app matches its price");
    expect(sentence).toContain("$0.0184/tx vs $0.02 advertised");
  });
});

describe("#1792 the rendered page labels the income as USDC inflow", () => {
  it("says USDC inflow in the heading and the figure's own column", () => {
    expect(text(html)).toContain(`The income is ${INFLOW_LABEL}, not x402 revenue`);
    expect(html).toContain(`${INFLOW_LABEL} 7d`);
    expect(html).toContain(`data-capture="${INFLOW_CAPTURE_DATE}"`);
  });

  it("prints the per-transfer average beside every top row, with its price", () => {
    const rendered = text(html);
    for (const entry of topInflowRows(8)) {
      expect(rendered).toContain(entry.host);
      expect(rendered).toContain(money(entry.income7dUsd / entry.transfers7d));
    }
    expect(rendered).toMatch(/\$0\.0184\/tx vs \$0\.02 advertised/);
  });

  it("states that income7dUsd includes non-x402 inflows, in the definition", () => {
    expect(INCOME7DUSD_INCLUDES_NON_X402).toBe(true);
    expect(INCOME7DUSD_DEFINITION).toContain("whatever the source");
    expect(INCOME7DUSD_DEFINITION).toContain("per payee");
    expect(text(html)).toContain("It includes non-x402 inflows");
    expect(html).toContain("data-inflow-caveat");
  });

  it("prints the capture date and the row count, never a capture with no date", () => {
    expect(text(html)).toContain(`capture ${INFLOW_CAPTURE.at}`);
    expect(text(html)).toContain(PAYABLE_INFLOW_ROWS.length.toLocaleString("en-US"));
  });
});

describe("#1792 the income ranking carries the inflow caveat and the ratio", () => {
  const ranking = text(renderToStaticMarkup(createElement(IncomeRanking)));

  it("labels the column USDC inflow and the table as payable inflow", () => {
    expect(ranking).toContain(`${INFLOW_LABEL} 7d`);
    expect(ranking).toContain(`Ranked by ${INFLOW_LABEL}`);
    expect(ranking).toContain("not x402 revenue");
  });

  it("prints a per-transfer figure with a band for every ranked host, or not measured where the cluster cannot be joined", () => {
    const ratios = (ranking.match(/\/tx vs /g) ?? []).length;
    const notMeasured = (ranking.match(/not measured/g) ?? []).length;
    expect(ratios).toBeGreaterThanOrEqual(9);
    expect(ratios + notMeasured).toBeGreaterThanOrEqual(10);
    expect(ranking).toMatch(/(in-band|above-band|unpriced)/);
    expect(ranking).toContain("not measured");
  });
});
