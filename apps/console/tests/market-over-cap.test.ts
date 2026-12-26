import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { InflowBandPanel } from "@/components/board-site/InflowBandPanel";
import {
  MARKET_OVER_CAP_DATE,
  MARKET_OVER_CAP_HEADLINE,
  MARKET_OVER_CAP_ROWS,
  marketOverCapSentence,
} from "@/lib/market-over-cap";

/**
 * #1854 — the market tab's price band must state the over-cap rule where it shows prices.
 *
 * The rule is not "the cap clamps the price": R822 measured the 402 quoting the over-cap amount and
 * the exact scheme settling at the signed amount, so the page says the quote is the price signed.
 */
const html = renderToStaticMarkup(createElement(InflowBandPanel));
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&amp;/g, "&")
  .replace(/&quot;/g, '"')
  .replace(/\s+/g, " ")
  .trim();

describe("#1854 the over-cap rule beside the price band", () => {
  it("renders the dated rule in the inflow (price) band panel", () => {
    expect(html).toContain("data-over-cap-rule");
    expect(html).toContain(`data-over-cap-date="${MARKET_OVER_CAP_DATE}"`);
    expect(text).toContain(MARKET_OVER_CAP_HEADLINE);
    expect(text).toContain("settlement equals the quote");
    expect(text).toContain("no refund in the exact scheme");
    expect(text).toContain("The guard warns when a body field is above the cap; it never clamps the price");
  });

  it("prints each dated cap and the measured over-cap quote from the table", () => {
    expect(MARKET_OVER_CAP_DATE).toBe("2026-12-21");
    expect(MARKET_OVER_CAP_ROWS.map((row) => `${row.host}${row.path} ${row.field}>${row.cap}`)).toEqual([
      "x402.orthogonal.com/scrapegraphai/api/search numResults>20",
      "x402.orthogonal.com/tavily/map limit>100",
      "x402.orthogonal.com/crustdata/person/search limit>1000",
    ]);
    for (const row of MARKET_OVER_CAP_ROWS) {
      expect(marketOverCapSentence()).toContain(`${row.host}${row.path}`);
      expect(marketOverCapSentence()).toContain(`cap of ${row.cap}`);
      expect(text).toContain(row.overCapQuote.usd);
    }
  });
});
