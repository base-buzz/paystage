/**
 * The coin field (#650): a seller with a known coin renders its ticker and a link; a seller without one renders no field; and neither
 * case implies we created or endorse a token. The registry ships empty, so the default render is the `no token` chip with its reason.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { COIN_PROVENANCE, NO_COIN_REASON, coinFor, coinLabel } from "@/lib/seller-coins";
import { SellerCoinField } from "@/components/arena/ArenaPanels";

const coin = { ticker: "PUMP", url: "https://pump.fun/coin/example", chain: "base", verifiedOn: "2026-12-03" };

describe("coinFor", () => {
  it("returns null when the registry has no entry, and never invents one", () => {
    expect(coinFor("api.example.com")).toBeNull();
    expect(coinFor(null)).toBeNull();
    expect(coinFor("")).toBeNull();
  });

  it("matches a host case-insensitively and refuses an entry without a ticker or link", () => {
    expect(coinFor("API.Example.com", { "api.example.com": coin })?.ticker).toBe("PUMP");
    expect(coinFor("api.example.com", { "api.example.com": { ...coin, url: "" } })).toBeNull();
  });
});

describe("the rendered field", () => {
  it("renders the ticker and the link for a seller with a coin", () => {
    const html = renderToStaticMarkup(
      createElement(SellerCoinField, { host: "api.example.com", registry: { "api.example.com": coin } }),
    );
    expect(html).toContain("$PUMP");
    expect(html).toContain(coin.url);
    expect(html).toContain(COIN_PROVENANCE);
    expect(html).not.toContain("no token");
  });

  it("renders the no-token chip, with its reason, for a seller without one", () => {
    const html = renderToStaticMarkup(createElement(SellerCoinField, { host: "api.example.com" }));
    expect(html).toContain("no token");
    expect(html).toContain(NO_COIN_REASON);
    expect(html).not.toContain("$");
  });

  it("never renders endorsement language beside a coin", () => {
    const html = renderToStaticMarkup(createElement(SellerCoinField, { host: "api.example.com" }));
    for (const word of ["official token", "our token", "buy now", "invest"]) {
      expect(html.toLowerCase()).not.toContain(word);
    }
    expect(COIN_PROVENANCE).toBe("sourced from the chain, not from us");
    expect(coinLabel(null)).toBe(NO_COIN_REASON);
    expect(coinLabel(coin)).toBe("$PUMP");
  });
});
