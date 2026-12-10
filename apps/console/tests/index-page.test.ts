import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PriceIndexPage from "../src/app/price-index/page";
import { PROVIDER_PATHS } from "../src/lib/provider-paths";
import { priceLabelProblem } from "../src/lib/price-label";

describe("the index page renders", () => {
  it("produces markup without throwing", () => {
    const html = renderToStaticMarkup(PriceIndexPage());
    expect(html).toContain("price index");
  });

  /**
   * #783 / R129: the figure in the price cell is the 402's amount, the page's figure is only the aid
   * beside it, and a page that disagrees is flagged in the same row. These assertions are on rendered
   * markup, so a page-price promotion or a smoothed disagreement turns this red.
   */
  it("renders the 402 amount as the price and the page figure only as an aid", () => {
    const html = renderToStaticMarkup(PriceIndexPage());
    const priceCells = [...html.matchAll(/data-challenge-price[^>]*>([^<]*)<\/td>/g)].map((match) => match[1].trim());
    const aidCells = [...html.matchAll(/data-page-price-aid[^>]*>([^<]*)<\/td>/g)].map((match) => match[1].trim());
    expect(priceCells.length).toBe(PROVIDER_PATHS.population.pricedPaths);
    expect(aidCells.length).toBe(PROVIDER_PATHS.population.pricedPaths);
    // #944: the figure keeps its recorded digits and now carries its chain scope before the `$`.
    expect(priceCells.some((cell) => cell.endsWith("$0.005"))).toBe(true);
    expect(aidCells.some((cell) => cell.endsWith("$0.001"))).toBe(true);
    for (const cell of [...priceCells, ...aidCells]) expect(priceLabelProblem(cell), cell).toBeNull();
    // A missing challenge is never rendered as a zero price.
    expect(priceCells).not.toContain("$0.00");

    const flags = [...html.matchAll(/data-page-challenge-verdict="disagrees"/g)];
    expect(flags.length).toBe(PROVIDER_PATHS.population.pageAidDisagreements);
    expect(html).toContain("page says $0.001, 402 says $0.005");
    // The disagreement sentence carries its chain scope before its first dollar figure.
    expect(html).toContain("USD quote on");
  });

  it("shows the disagreement in the row beside its price, not just in the summary", () => {
    const html = renderToStaticMarkup(PriceIndexPage());
    const start = html.indexOf("data-challenge-price-table");
    const end = html.indexOf("data-challenge-unreadable", start);
    const table = html.slice(start, end);
    const row = table.split("<tr").find((part) => part.includes("thesportsdb.kopachelli.workers.dev"));
    expect(row).toBeDefined();
    const price = /data-challenge-price[^>]*>([^<]*)<\/td>/.exec(row ?? "");
    const aid = /data-page-price-aid[^>]*>([^<]*)<\/td>/.exec(row ?? "");
    expect(price?.[1].trim()).toMatch(/· \$0\.005$/);
    expect(aid?.[1].trim()).toMatch(/· \$0\.001$/);
    for (const cell of [price?.[1], aid?.[1]]) expect(priceLabelProblem(cell ?? ""), cell).toBeNull();
  });
});
