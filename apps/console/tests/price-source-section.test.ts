import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PriceSourceSection } from "@/components/board-site/PriceSourceSection";

describe("PriceSourceSection", () => {
  it("renders each host's ladder label, the importtariff challenge counts and the dated cohort line", () => {
    const html = renderToStaticMarkup(createElement(PriceSourceSection));
    expect(html).toContain('data-price-source');
    expect(html).toContain('data-price-source-card="manifest"');
    expect(html).toContain('data-price-source-card="challenge"');
    expect(html).toContain('data-price-source-label="price-only-in-challenge"');
    expect(html).toContain("price-only-in-challenge · 4 of 7 operations 402 · read 2026-12-16");
    expect(html).toContain("manifest · 9 resources · read 2026-12-16");
    expect(html).toContain("22 of 33 operations answer 402");
    expect(html).toContain("read 2026-12-16");
    expect(html).not.toContain("$999.99");
  });
});
