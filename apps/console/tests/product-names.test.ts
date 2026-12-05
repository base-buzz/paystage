import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import HistoryPage from "@/app/history/page";
import UnclaimedPricingPage from "@/app/unclaimed/page";
import { PRODUCT_CLASSES, PRODUCT_NAME, productClass } from "@/lib/product-names";

/**
 * #724 — the naming decision, rendered.
 *
 * Three published lists measure three different things, so `/history` must show the three names with
 * their one-line definitions and `/unclaimed` must say which class it prices. The guard
 * (`scripts/check-dataset-names.mjs`) checks the prose for misuse; this test checks that a reader
 * actually sees the names and definitions, which a source-only guard cannot prove.
 */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:#x?[0-9a-f]+|[a-z]+);/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

const historyHtml = renderToStaticMarkup(createElement(HistoryPage));
const historyText = textOf(historyHtml);

describe("the three product names render with their definitions (#724)", () => {
  it("names the product unclaimed property, not unclaimed money", () => {
    expect(historyText).toContain(PRODUCT_NAME);
    expect(historyText.toLowerCase()).not.toContain("unclaimed money");
  });

  it("renders each class name, its one-line definition, and the customer-facing name", () => {
    for (const entry of PRODUCT_CLASSES) {
      expect(historyText, `${entry.id} name`).toContain(entry.name);
      expect(historyText, `${entry.id} definition`).toContain(entry.definition);
    }
    const escheated = productClass("escheated-property");
    expect(historyText).toContain(escheated.soldAs);
  });

  it("puts each name and its definition in one definition block, not in separate sections", () => {
    const blocks = [...historyHtml.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)].map((match) => ({
      name: textOf(match[1]),
      definition: textOf(match[2]),
    }));
    for (const entry of PRODUCT_CLASSES) {
      const block = blocks.find((candidate) => candidate.name.includes(entry.name));
      expect(block, `${entry.id} has no definition block`).toBeTruthy();
      expect(block?.definition).toContain(entry.definition);
    }
  });

  it("says on /unclaimed which class its price belongs to, and names the other two", () => {
    const text = textOf(renderToStaticMarkup(createElement(UnclaimedPricingPage)));
    const escheated = productClass("escheated-property");
    expect(text).toContain(escheated.name);
    expect(text).toContain(escheated.definition);
    expect(text).toContain(productClass("uncashed-cheques").name);
    expect(text).toContain(productClass("name-lookup").name);
  });
});
