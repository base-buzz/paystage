import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import CategoriesPage from "@/app/categories/page";
import inputs from "@/lib/courts-pricing.json";
import { margin, type SourceCost } from "@/lib/courts-pricing";

/**
 * The courts section on `/categories` (#706).
 *
 * The row asked for a per-document band whose margin is arithmetic rather than assertion. A page can render
 * every sentence and still be wrong in the two ways this test exists to catch:
 *
 *  1. the margin drifts from its own inputs — a typed dollar figure, a percentage that is not `margin / price`,
 *     or a break-even page count that does not follow from the per-page fee;
 *  2. an unverified cost becomes a number — CourtListener publishes membership prices but no commercial price,
 *     and a page that divides by a guess publishes a margin the source never stated.
 *
 * The arithmetic is re-derived here from the committed JSON, independently of the module the page uses.
 */

const html = renderToStaticMarkup(createElement(CategoriesPage));
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&ldquo;|&rdquo;/g, '"')
  .replace(/&rsquo;|&#x27;|&apos;/g, "'")
  .replace(/&ndash;|&#x2013;/g, "–")
  .replace(/&amp;/g, "&")
  .replace(/&quot;/g, '"')
  .replace(/&times;/g, "×")
  .replace(/&minus;/g, "−")
  .replace(/\s+/g, " ")
  .trim();

const usd = (value: number, digits = 2) => `$${value.toFixed(digits)}`;
const signedUsd = (value: number) => `${value < 0 ? "−" : "+"}${usd(Math.abs(value))}`;
const percent = (value: number, digits = 1) => `${Number(value.toFixed(digits))}%`;
const signedPercent = (value: number, digits = 1) => `${value < 0 ? "−" : "+"}${percent(Math.abs(value), digits)}`;

const prices = (inputs.price.pointsCents as number[]).map((cents) => ({ cents, usd: cents / 100 }));
const pacer = inputs.pacer;
const benchmark = inputs.benchmark;

/** The verified cost states, read from the JSON rather than from the module under test. */
const verifiedCosts = [
  { key: "waiver", usd: 0 },
  { key: "one-page", usd: pacer.perPageUsd },
  { key: "document-cap", usd: pacer.documentCapUsd },
].map((cost) => ({ ...cost, status: "verified" as const }));

const unverifiedCost: SourceCost = {
  key: "courtlistener-commercial",
  label: "CourtListener commercial agreement",
  detail: "No commercial price is published",
  usd: null,
  status: "unverified",
};

describe("/categories — the courts band", () => {
  it("states the 25 to 100 cent band and says the buyer gets one document, not one lookup", () => {
    expect(html).toContain("25¢–100¢");
    expect(text).toContain("one document");
    expect(text.toLowerCase()).toContain("not one lookup");
    expect(text).toContain("per document");
  });

  it("names Docket Alarm's $4 per document and computes the differential on the same measure", () => {
    const cheaperLow = benchmark.priceUsd - prices.at(-1)!.usd;
    const cheaperHigh = benchmark.priceUsd - prices[0].usd;
    const belowLow = (1 - prices.at(-1)!.usd / benchmark.priceUsd) * 100;
    const belowHigh = (1 - prices[0].usd / benchmark.priceUsd) * 100;

    expect(text).toContain(benchmark.name);
    expect(text).toContain(`${usd(benchmark.priceUsd)} per document`);
    expect(text).toContain(`${usd(cheaperLow)}–${usd(cheaperHigh)} cheaper`);
    expect(text).toContain(`${percent(belowLow, 0)}–${percent(belowHigh, 0)} below`);
  });

  it("quotes the source costs with their URL and the date read", () => {
    for (const quote of [pacer.perPageQuote, pacer.documentCapQuote, pacer.billingQuote, pacer.waiverQuote, pacer.searchQuote]) {
      expect(text).toContain(quote);
    }
    expect(text).toContain(pacer.url);
    expect(text).toContain(`read ${pacer.readOn}`);
    expect(text).toContain(usd(pacer.perPageUsd));
    expect(text).toContain(usd(pacer.documentCapUsd));
  });
});

describe("/categories — margin = price − cost", () => {
  it("re-derives every rendered margin from the JSON, not from a typed figure", () => {
    for (const price of prices) {
      for (const cost of verifiedCosts) {
        const expected = price.usd - cost.usd;
        const expectedPercent = (expected / price.usd) * 100;
        expect(text).toContain(signedUsd(expected));
        expect(text).toContain(signedPercent(expectedPercent));
      }
    }
  });

  it("shows the cap's loss and the one-page margin for every price point", () => {
    for (const price of prices) {
      const atCap = price.usd - pacer.documentCapUsd;
      const atOnePage = price.usd - pacer.perPageUsd;
      expect(atCap).toBeLessThan(0);
      expect(atOnePage).toBeGreaterThan(0);
      expect(text).toContain(signedUsd(atCap));
      expect(text).toContain(signedUsd(atOnePage));
    }
  });

  it("derives the break-even page count from the per-page fee", () => {
    for (const price of prices) {
      expect(text).toContain(`${price.usd / pacer.perPageUsd} pages`);
    }
  });
});

describe("/categories — an unverified cost stays unverified", () => {
  it("returns `unverified`, never a number, when the cost has no published price", () => {
    for (const price of prices) {
      expect(margin(price.usd, unverifiedCost)).toEqual({
        status: "unverified",
        usd: null,
        percent: null,
      });
    }
  });

  it("renders CourtListener's commercial cost as `unverified` and does not put it in the numeric margin table", () => {
    expect(text).toContain("CourtListener commercial agreement");
    expect(text).toContain("unverified");
    expect(text).toContain("no published price");
    // A margin computed from the unverified source would have to appear as `unverified`, never as a dollar cell.
    expect(html).not.toContain(`${unverifiedCost.label}</td><td class="px-3 py-3 text-ink/70">$`);
  });

  it("keeps the membership and API figures that CourtListener does publish", () => {
    for (const quote of [inputs.courtListener.membershipQuote, inputs.courtListener.apiQuote, inputs.courtListener.commercial.quote]) {
      expect(text).toContain(quote);
    }
    expect(text).toContain("$10/mo");
    expect(text).toContain("$100/mo");
  });
});

describe("/categories — the licence gate", () => {
  it("quotes the redistribution clause and says the right is unverified", () => {
    expect(text).toContain(inputs.licence.quote);
    expect(text).toContain(inputs.licence.exemptionQuote);
    expect(text).toContain(inputs.licence.url);
    expect(text).toContain(`read ${inputs.licence.readOn}`);
    expect(text).toContain("unverified");
    expect(text).toContain("No record is sold");
  });

  it("does not let the page source type its figures instead of reading them", () => {
    const page = readFileSync(join(import.meta.dirname, "..", "src/app/categories/page.tsx"), "utf8");
    expect(page).toContain('from "@/lib/courts-pricing"');
  });
});
