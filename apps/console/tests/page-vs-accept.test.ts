import { describe, expect, it } from "vitest";
import {
  ADVERTISED_LABEL,
  PAGE_VS_ACCEPT,
  PAGE_VS_ACCEPT_COUNTS,
  QUOTE_LABEL,
  pageVsAcceptFor,
  pageVsAcceptNetworkVaryingHosts,
  pageVsAcceptSampleDate,
  whichIsQuote,
} from "../src/lib/page-vs-accept";

/** #1705 — where pagePrice and the 402 accept differ, the accept is the quote. */
describe("the 402 accept quote vs the advertised pagePrice", () => {
  it("carries the R647 counts and labels pagePrice advertised/cheapest, not a quote", () => {
    expect(pageVsAcceptSampleDate()).toBe("2026-12-19");
    expect(PAGE_VS_ACCEPT_COUNTS).toMatchObject({
      both: 4432,
      match: 4005,
      differ: 427,
      higher: 85,
      lower: 263,
      pageZero: 106,
      mixed: 79,
      networkVarying: 246,
    });
    expect(QUOTE_LABEL).toMatch(/402 accept/i);
    expect(ADVERTISED_LABEL).toMatch(/advertised\/cheapest/i);
    expect(ADVERTISED_LABEL).toMatch(/not a quote/i);
    expect(PAGE_VS_ACCEPT.priceField.quote.field).toBe("accept");
    expect(PAGE_VS_ACCEPT.priceField.advertised.field).toBe("pagePrice");
  });

  it("labels the quote as the accept where pagePrice differs and calls out the 85 page-higher outliers and 106 page-zero hosts", () => {
    expect(PAGE_VS_ACCEPT.differingHosts).toHaveLength(427);
    expect(PAGE_VS_ACCEPT.pageHigherOutliers).toHaveLength(85);
    expect(PAGE_VS_ACCEPT.pageZeroHosts).toHaveLength(106);
    const poly = pageVsAcceptFor("polynews.news");
    expect(poly?.advertised.usd).toBe(500);
    expect(poly?.quote.minUsd).toBe(0.001);
    expect(poly?.whichIsQuote).toBe("402-accept");
    expect(poly?.quote.accepts[0]).toMatchObject({ network: "eip155:8453", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: "1000" });
    expect(whichIsQuote({ pagePrice: 500, accepts: poly?.quote.accepts ?? [] })).toEqual({ quote: "402-accept", advertised: "pagePrice" });
    const mpp = pageVsAcceptFor("mpp.hyreagent.fun");
    expect(mpp?.pageZero).toBe(true);
    expect(mpp?.quote.minUsd).toBe(0.25);
  });

  it("shows per-network accept prices for the 246 network-varying hosts", () => {
    expect(pageVsAcceptNetworkVaryingHosts()).toHaveLength(246);
    const exa = pageVsAcceptFor("api.exa.ai");
    expect(exa?.networkVarying).toBe(true);
    expect(exa?.quote.byNetwork).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ network: "eip155:8453", pricesUsd: [0.001] }),
        expect.objectContaining({ network: "eip155:480", pricesUsd: [0.0001] }),
      ]),
    );
    const telnyx = pageVsAcceptFor("x402.telnyx.com");
    expect(telnyx?.quote.byNetwork[0]).toMatchObject({ network: "eip155:8453", pricesUsd: [0.00527, 0.041534] });
    expect(pageVsAcceptFor("api.sitecheck-api.workers.dev")?.quote.byNetwork.some((net) => net.pricesUsd.includes(0.0002))).toBe(true);
  });
});
