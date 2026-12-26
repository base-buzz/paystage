import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { InflowBandPanel } from "@/components/board-site/InflowBandPanel";
import { IncomeRanking } from "@/components/board-site/MarketRankings";
import { MarketObservatoryPanel } from "@/components/MarketObservatoryPanel";
import { IncomeScopePanel } from "@/components/IncomeScopePanel";
import {
  INCOME7DUSD_DEFINITION,
  INCOME7DUSD_INCLUDES_NON_X402,
  INFLOW_LABEL,
  topInflowSentence,
} from "@/lib/market-inflow";

/**
 * #1792 — the income is USDC inflow, not x402 revenue.
 *
 * These are the page-level claims the row asks for: the label, the per-transfer average beside it,
 * the top-incomes sentence with the named hosts and their advertised prices, and the definition that
 * says non-x402 receipts are inside the number. Each assertion renders the component the page renders.
 */
const html = (element: Parameters<typeof renderToStaticMarkup>[0]): string => renderToStaticMarkup(element);
const text = (fragment: string): string =>
  fragment
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

describe("#1792 the income is labelled USDC inflow on the market surfaces", () => {
  const inflow = html(createElement(InflowBandPanel));
  const observatory = html(createElement(MarketObservatoryPanel));
  const ranking = html(createElement(IncomeRanking));
  const scope = html(createElement(IncomeScopePanel));

  it("labels the band, the observatory total and the payee ranking USDC inflow", () => {
    expect(text(inflow)).toContain(`The income is ${INFLOW_LABEL}, not x402 revenue`);
    expect(text(observatory)).toContain(`${INFLOW_LABEL}, 7 days to the observatory`);
    expect(text(ranking)).toContain(`Ranked by ${INFLOW_LABEL}`);
    expect(text(scope)).toContain(`R730 · what the ${INFLOW_LABEL} count covers`);
  });

  it("carries the x402-share caveat wherever an income figure is printed", () => {
    for (const fragment of [inflow, observatory, ranking, scope]) {
      expect(text(fragment)).toContain("not x402 revenue");
      expect(fragment).toContain("data-inflow-caveat");
    }
  });

  it("prints the per-transfer average beside the income, with its advertised price", () => {
    expect(text(inflow)).toContain("$7,828.66/tx vs $0.001 advertised");
    expect(text(inflow)).toContain("$85.51/tx vs $0.001 advertised");
    expect(text(inflow)).toContain("$73.41/tx vs $0.000034 advertised");
    expect(text(inflow)).toContain("$0.0184/tx vs $0.02 advertised");
    // A cluster the committed capture cannot join to one host row says so instead of inventing a ratio.
    expect(text(ranking)).toMatch(/not measured|\/tx vs /);
    expect(text(scope)).toContain("$89.07 per reported transfer across the set");
  });

  it("states the top incomes are inflows, not x402 revenue, and names ax1 as the x402-scale cluster", () => {
    const sentence = topInflowSentence();
    expect(sentence).toContain("inflows, not x402 revenue");
    expect(sentence).toContain("developers.ethos.network");
    expect(sentence).toContain("api.bitrefill.com");
    expect(sentence).toContain("next.moonbeam.network");
    expect(sentence).toContain("only ax1-new.vercel.app matches its price");
    expect(text(observatory)).toContain("inflows, not x402 revenue");
    expect(text(observatory)).toContain("$7,828.66/tx vs $0.001 advertised");
  });

  it("defines income7dUsd as inflow that includes non-x402 receipts", () => {
    expect(INCOME7DUSD_INCLUDES_NON_X402).toBe(true);
    expect(INCOME7DUSD_DEFINITION).toContain("whatever the source");
    expect(text(inflow)).toContain("includes non-x402 inflows");
  });
});
