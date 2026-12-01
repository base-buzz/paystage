import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PriceIndexPage from "../src/app/price-index/page";

describe("the index page renders", () => {
  it("produces markup without throwing", () => {
    const html = renderToStaticMarkup(PriceIndexPage());
    expect(html).toContain("price index");
  });
});
