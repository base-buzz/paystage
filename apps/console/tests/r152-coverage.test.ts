import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketCoverage } from "@/components/board-site/MarketSections";
import { deriveMarket } from "@/lib/board-model";

/**
 * #926 — the R152 coverage sweep is published as one dated, counted block.
 *
 * The four numbers are quoted from `docs/research/r152-the-full-sweep-and-the-prefix-bias.md` and
 * `docs/state/host-sweep-2026-12-06.json`, not recomputed here. The assertions name each literal so a
 * render that drops one of them fails, even if the rest of the block survives.
 *
 * The market is empty on purpose: the block is a coverage fact about the sweep, not a derived market total,
 * so it must render the same way regardless of what the 7-day settlement query returned.
 */
const market = deriveMarket([], [], Date.parse("2026-12-06T00:00:00Z"));

function r152Block(): string {
  const html = renderToStaticMarkup(createElement(MarketCoverage, { market }));
  expect(html.match(/data-r152-coverage/g)).toHaveLength(1);
  const match = /<p[^>]*data-r152-coverage[^>]*>([\s\S]*?)<\/p>/.exec(html);
  expect(match, "the R152 coverage block is missing from the rendered market coverage").not.toBeNull();
  return (match?.[1] ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

describe("the R152 coverage sweep on the market tab", () => {
  it("renders all four counted numbers", () => {
    const block = r152Block();
    expect(block).toContain("5,113");
    expect(block).toContain("4,301");
    expect(block).toContain("4,250");
    expect(block).toContain("2,361");
  });

  it("dates the block with the sweep's own date, not the render date", () => {
    const block = r152Block();
    expect(block).toContain("R152");
    expect(block).toContain("2026-12-06");
  });

  it("labels the numbers as the full set, not a sample", () => {
    const block = r152Block();
    expect(block).toContain("full set");
    expect(block).toContain("not a sample");
    expect(block).toContain("not a prefix");
  });
});
