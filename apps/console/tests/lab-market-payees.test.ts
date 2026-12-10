import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * #947 — `/lab` and `/market/payees` must quote the same stored payee figure for the same population, and every payee
 * figure `/lab` prints must carry its capture date.
 *
 * The two pages describe different populations: `/lab`'s catalogue count is resource-side, the market page's count is
 * host-side. So the test does not force one number onto both meanings. It renders both pages and pins the properties that
 * keep them from disagreeing silently:
 *
 *   1. the market figure `/lab` prints is byte-for-byte the market page's figure, both read from
 *      `market-payees.generated.json` `totals.payees` through `@/lib/payee-figures`;
 *   2. the catalogue figure `/lab` prints is `census.generated.json` `supply.payees`, the stored snapshot;
 *   3. each `/lab` figure renders with its date beside it, and the market page's count renders with its sweep date.
 *
 * A later edit that hard-codes either count on `/lab`, drops a date, or lets the two surfaces read different artefacts
 * fails this file.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  selectRowsStrict: async () => ({ ok: true, rows: [] }),
}));

import LabPage from "@/app/lab/page";
import PayeeMarketPage from "@/app/market/payees/page";
import CENSUS from "@/lib/census.generated.json";
import { CATALOGUE_PAYEES, MARKET_PAYEES } from "@/lib/payee-figures";

const count = new Intl.NumberFormat("en-US");

function attribute(html: string, name: string): string | null {
  const match = new RegExp(`${name}="([^"]*)"`).exec(html);
  return match?.[1] ?? null;
}

/** The `data-lab-supply-sentence` paragraph, from its opening tag to the first close — no nested `<p>`. */
function supplySentence(html: string): string {
  const marker = html.indexOf("data-lab-supply-sentence");
  expect(marker).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<p", marker);
  const end = html.indexOf("</p>", marker);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(marker);
  return html.slice(start, end);
}

function marketDateLine(html: string): string {
  const marker = html.indexOf("data-market-payee-dates");
  expect(marker).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<p", marker);
  const end = html.indexOf("</p>", marker);
  return html.slice(start, end);
}

describe("/lab quotes the market page's payee figure for the same population, with dates", () => {
  it("renders both pages", async () => {
    const lab = renderToStaticMarkup(await LabPage());
    const market = renderToStaticMarkup(PayeeMarketPage());

    const labCatalogue = Number(attribute(lab, "data-lab-payee-catalogue"));
    const labMarket = Number(attribute(lab, "data-lab-payee-market"));
    const marketTotal = Number(attribute(market, "data-market-payee-total"));

    // The catalogue figure is the stored census snapshot, not a literal typed into the page.
    expect(labCatalogue).toBe(CENSUS.supply.payees);
    expect(labCatalogue).toBe(CATALOGUE_PAYEES.count);
    expect(CATALOGUE_PAYEES.source).toEqual({ file: "census.generated.json", field: "supply.payees" });

    // The market figure is the same stored value the market page renders.
    expect(labMarket).toBe(MARKET_PAYEES.count);
    expect(MARKET_PAYEES.source).toEqual({ file: "market-payees.generated.json", field: "totals.payees" });
    expect(labMarket).toBe(marketTotal);

    // Each figure carries the date of the artefact it read.
    expect(attribute(lab, "data-lab-payee-catalogue-date")).toBe(CATALOGUE_PAYEES.date);
    expect(attribute(lab, "data-lab-payee-market-date")).toBe(MARKET_PAYEES.date);
    expect(attribute(market, "data-market-payee-total-date")).toBe(MARKET_PAYEES.date);

    const sentence = supplySentence(lab);
    expect(sentence).toContain(count.format(CATALOGUE_PAYEES.count));
    expect(sentence).toContain(CATALOGUE_PAYEES.date);
    expect(sentence).toContain(count.format(MARKET_PAYEES.count));
    expect(sentence).toContain(MARKET_PAYEES.date);
    expect(sentence).toContain(MARKET_PAYEES.joinedDate);
    // The different populations are named, so the two numbers cannot read as one count twice.
    expect(sentence).toContain("resource-side");
    expect(sentence).toContain("different population");

    const dates = marketDateLine(market);
    expect(dates).toContain(MARKET_PAYEES.date);
    expect(dates).toContain(MARKET_PAYEES.joinedDate);
  });
});
