import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PricingPage from "@/app/pricing/page";
import {
  INCUMBENTS,
  NO_PLATFORM_FEE,
  OUR_HALVES,
  SOURCES,
  STANDARD_LETTER_QUOTE,
  USPS_FLOOR,
} from "@/lib/holder-pricing";

/**
 * #741 — the holder product is only priced if every price carries its provenance.
 *
 * The test reads the rendered `/pricing` page, not the module's intentions. Two things can go wrong while the page
 * renders perfectly:
 *
 *  1. a price appears without the source and read date that make it checkable — so every `PriceTag` in the holder
 *     section is parsed, and the section is checked to contain no unprovenanced dollar amount;
 *  2. a figure drifts from the constants — so the four USPS amounts, our two halves and the three incumbent
 *     schedules are pinned to their exact literals here, independently of the module the page uses.
 */

const html = renderToStaticMarkup(createElement(PricingPage));
const sectionMatch = html.match(/<section[^>]*id="holder-product"[\s\S]*?<\/section>/);
if (!sectionMatch) throw new Error("the holder-product section did not render on /pricing");
const section = sectionMatch[0];

const decode = (value: string) =>
  value
    .replace(/<[^>]+>/g, " ")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&rsquo;|&#x27;|&apos;/g, "'")
    .replace(/&ndash;|&#x2013;/g, "–")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&times;/g, "×")
    .replace(/\s+/g, " ")
    .trim();

const text = decode(section);

/** Every price element rendered in the section, with its provenance attributes. */
function priceTags(): { id: string; source: string; date: string; amount: string }[] {
  const tags: { id: string; source: string; date: string; amount: string }[] = [];
  const pattern = /<span data-price-id="([^"]+)" data-price-source="([^"]*)" data-price-date="([^"]*)"[^>]*>([\s\S]*?)<\/span>/g;
  for (const match of section.matchAll(pattern)) {
    tags.push({ id: match[1], source: match[2], date: match[3], amount: decode(match[4]) });
  }
  return tags;
}

const tags = priceTags();
const tagById = new Map(tags.map((tag) => [tag.id, tag]));

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

describe("holder pricing — the constants, pinned", () => {
  it("pins the four USPS amounts and their read date", () => {
    expect(USPS_FLOOR.map((rate) => [rate.id, rate.amount])).toEqual([
      ["usps-postcard", "$0.65"],
      ["usps-square-oversized", "$1.31"],
      ["usps-global-forever", "$1.75"],
      ["usps-standard-letter", "$0.82"],
    ]);
    expect(SOURCES.usps.dateRead).toBe("2026-12-08");
  });

  it("pins our two halves and the no-fee platform line", () => {
    expect(OUR_HALVES.map((half) => [half.half, half.price])).toEqual([
      ["address", "$1.00–$2.00 per account"],
      ["notice", "$1.75–$2.00 per letter"],
    ]);
    expect(NO_PLATFORM_FEE).toBe("No platform fee is charged before the first letter.");
  });

  it("pins the incumbent schedules and the dates they were read", () => {
    expect(INCUMBENTS.map((incumbent) => [incumbent.name, incumbent.price])).toEqual([
      ["ClearTrust", "$300/month + $5/letter"],
      ["Computershare", "$875/month + $2.50/$3.00 per item"],
      ["Sovos", "no public price"],
    ]);
    expect(SOURCES.cleartrust.dateRead).toBe("2026-12-09");
    expect(SOURCES.computershare.dateRead).toBe("2026-12-03");
    expect(SOURCES.computershare.note).toBe("research-note quote (R90), not re-fetched");
  });
});

describe("holder pricing — every rendered price carries its provenance", () => {
  it("renders at least the USPS floor, both halves and both priced incumbents", () => {
    for (const id of [
      "usps-postcard",
      "usps-square-oversized",
      "usps-global-forever",
      "usps-standard-letter",
      "holder-address",
      "holder-notice",
      "cleartrust",
      "computershare",
      "holder-platform",
    ]) {
      expect(tagById.has(id), `missing price element ${id}`).toBe(true);
    }
  });

  it("gives every price element a source and an ISO read date", () => {
    expect(tags.length).toBeGreaterThanOrEqual(9);
    for (const tag of tags) {
      expect(tag.source.trim(), `${tag.id} has no source`).not.toBe("");
      expect(tag.date, `${tag.id} has no ISO read date`).toMatch(ISO_DATE);
      expect(tag.amount.trim(), `${tag.id} renders no amount`).not.toBe("");
    }
  });

  it("carries the correct read date per source", () => {
    for (const tag of tags) {
      if (tag.id.startsWith("usps-")) expect(tag.date, tag.id).toBe("2026-12-08");
      else if (tag.id.startsWith("cleartrust")) expect(tag.date, tag.id).toBe("2026-12-09");
      else if (tag.id.startsWith("computershare")) expect(tag.date, tag.id).toBe("2026-12-03");
      else expect(tag.date, tag.id).toBe("2026-12-03");
    }
  });

  it("contains no dollar amount outside a price element that carries provenance", () => {
    const withoutPrices = section.replace(
      /<span data-price-id="[^"]+" data-price-source="[^"]*" data-price-date="[^"]*"[^>]*>[\s\S]*?<\/span>/g,
      "",
    );
    expect(withoutPrices).not.toMatch(/\$\s*\d/);
  });

  it("renders each figure with its source and date in the reader's text", () => {
    expect(text).toContain("USPS Business Prices (usps.com/business/prices.htm), read 2026-12-08");
    expect(text).toContain("ClearTrust / MarketSphere escheat page (cleartrustonline.com/escheat), read 2026-12-09");
    expect(text).toContain(
      "research note R90, quoting the Computershare transfer-agent schedule, 2026-12-03 — research-note quote (R90), not re-fetched",
    );
    expect(text).toContain(
      "project research note R90 (holder notice price), 2026-12-03 — product pricing, set, not yet charged",
    );
  });
});

describe("holder pricing — the four USPS amounts", () => {
  it("renders each of the four amounts", () => {
    for (const amount of ["$0.65", "$1.31", "$1.75", "$0.82"]) {
      expect(text).toContain(amount);
    }
  });

  it("labels the standard letter as identified by elimination, not as a labelled row", () => {
    expect(STANDARD_LETTER_QUOTE).toBe(
      "$0.82 (standard letter; identified by elimination from the USPS price page, 2026-12-08)",
    );
    expect(text).toContain(STANDARD_LETTER_QUOTE);
    expect(text.toLowerCase()).toContain("identified by elimination");
  });
});

describe("holder pricing — the two halves are sold separately", () => {
  it("renders the address half and says it is sold without postage", () => {
    expect(text).toContain("The address half");
    expect(text).toContain("$1.00–$2.00 per account");
    expect(text).toContain("Sold without postage");
    expect(text).toContain("no postage is included in the address price");
  });

  it("renders the notice half as the letter, above the USPS floor", () => {
    expect(text).toContain("The notice half");
    expect(text).toContain("$1.75–$2.00 per letter");
    expect(text).toContain("The notice is the letter");
    expect(text).toContain("the USPS cost floor below sits directly under it");
    expect(text).toContain("The USPS cost floor under the notice");
  });

  it("states the no-platform-fee sentence exactly", () => {
    expect(text).toContain(NO_PLATFORM_FEE);
    expect(text).toContain("nothing until the first letter is sent");
  });

  it("keeps the incumbents labelled as published schedules, not our measurements", () => {
    expect(text).toContain("Sovos: no public price");
    expect(text).toContain("research-note quote (R90), not re-fetched");
    expect(text).not.toMatch(/\b(cheapest|best|lowest price)\b/i);
  });
});
