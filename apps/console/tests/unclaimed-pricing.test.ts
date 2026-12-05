import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import UnclaimedPricingPage, { metadata } from "@/app/unclaimed/page";
import inputs from "@/lib/unclaimed-pricing.json";

/**
 * `/unclaimed` — the per-query price page (#699).
 *
 * The page exists because a price without its working is a number with a story attached, and the two ways it can be wrong
 * while rendering perfectly are:
 *
 *  1. the arithmetic drifts from the inputs — the band stops sitting inside the expected value, or a derived dollar figure
 *     is typed instead of computed, so changing the inputs moves nothing;
 *  2. the honesty slips — the 1–5% hit rate starts reading as a measurement, the "no share of a recovery" sentence
 *     disappears, or the page stops saying no endpoint is live yet.
 *
 * So the test re-derives the arithmetic from the JSON itself, independently of the module the page uses, and asserts the
 * rendered text carries the derived figures. It is a check on the page's output, not on its source's intentions.
 */

const html = renderToStaticMarkup(createElement(UnclaimedPricingPage));
/** Rendered prose as a reader sees it: entities decoded, tags stripped, whitespace collapsed. */
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&ldquo;|&rdquo;/g, '"')
  .replace(/&rsquo;|&#x27;|&apos;/g, "'")
  .replace(/&ndash;|&#x2013;/g, "–")
  .replace(/&amp;/g, "&")
  .replace(/&quot;/g, '"')
  .replace(/&times;/g, "×")
  .replace(/\s+/g, " ")
  .trim();

const usd = (value: number, digits = 2) => `$${value.toFixed(digits)}`;

/** The inputs, read from the committed JSON rather than from the module under test. */
const capPercent = inputs.feeCap.percent;
const priceLow = inputs.price.lowCents / 100;
const priceHigh = inputs.price.highCents / 100;
const recoveryLow = inputs.assumptions.recoveryUsd.low;
const recoveryHigh = inputs.assumptions.recoveryUsd.high;
const hitLow = inputs.assumptions.hitRate.lowPercent;
const hitHigh = inputs.assumptions.hitRate.highPercent;

const ev = (hitRatePercent: number, recovery: number) => (capPercent / 100) * recovery * (hitRatePercent / 100);
const worstEv = ev(hitLow, recoveryLow);
const bestEv = ev(hitHigh, recoveryHigh);

describe("/unclaimed — the band", () => {
  it("states the 10 to 25 cent band and calls it per query", () => {
    expect(html).toContain("10¢–25¢");
    expect(text.toLowerCase()).toContain("priced per query, never per hit");
    expect(text).toContain(`${inputs.price.lowCents} to ${inputs.price.highCents} cents`);
  });

  it("prices batch sizes by the same band, not by a second rate", () => {
    const perThousandLow = (1000 * inputs.price.lowCents) / 100;
    const perThousandHigh = (1000 * inputs.price.highCents) / 100;
    expect(text).toContain(usd(perThousandLow, 0));
    expect(text).toContain(usd(perThousandHigh, 0));
    expect(text).toContain("$1,000");
    expect(text).toContain("$2,500");
  });
});

describe("/unclaimed — the arithmetic", () => {
  it("carries the fee cap's own percentage, not a rounded restatement of it", () => {
    expect(text).toContain(`${capPercent}% of the claimed amount`);
  });

  it("shows the expected value at every corner of the two assumed ranges", () => {
    for (const [hitRate, recovery] of [
      [hitLow, recoveryLow],
      [hitLow, recoveryHigh],
      [hitHigh, recoveryLow],
      [hitHigh, recoveryHigh],
    ] as const) {
      expect(text).toContain(usd(ev(hitRate, recovery)));
    }
  });

  it("places the band inside the worst corner, which is the test the price has to pass", () => {
    // The spend comment: the worst-case expected value is $1.50 and the ceiling is 25¢, so the ceiling has to sit below it.
    expect(priceHigh).toBeLessThan(worstEv);
    expect(priceLow).toBeLessThan(priceHigh);
    expect(text).toContain(usd(worstEv));
    expect(text).toContain(usd(bestEv));
    expect(text).toContain(`${Math.round(worstEv / priceLow)} times smaller`);
    expect(text).toContain(`${Math.round(bestEv / priceHigh)} times smaller`);
    expect(text).toContain("1/6");
  });

  it("says the arithmetic is conservative when a finder charges less than the cap", () => {
    expect(text.toLowerCase()).toContain("a finder who charges less than");
  });
});

describe("/unclaimed — the honesty", () => {
  it("labels the price input an assumption and publishes #704's measurement beside it, kept separate", () => {
    expect(inputs.assumptions.hitRate.status).toBe("assumption");
    expect(text).toContain("remains an assumption");
    expect(text).toContain("#704");
    expect(text).toContain("95% interval");
    // #704 ran, so the page must no longer say no measurement exists; it must say the measurement is a different quantity.
    expect(text).toContain("does not confirm or revise the price band's 1–5% input");
    expect(text).toContain("638 of 1,000 names");
  });

  it("never presents the hit rate as measured", () => {
    expect(text).not.toMatch(/hit rate (?:is|was) (?:measured|known)/i);
    expect(text).not.toMatch(/measured hit rate of/i);
    expect(text).not.toContain("measured 1");
  });

  it("labels the recovery range an assumption too", () => {
    expect(inputs.assumptions.recoveryUsd.status).toBe("assumption");
    expect(text.toLowerCase()).toContain("no claims-distribution source");
  });

  it("states plainly that we take no share of a recovery", () => {
    expect(text).toContain("we take no share of any recovery");
    expect(text).toContain("We take no share of a recovery");
    expect(text).toContain("we do not receive a percentage of anything recovered");
  });

  it("quotes the statute verbatim with its URL and read date", () => {
    expect(text).toContain(inputs.feeCap.quote);
    expect(text).toContain(inputs.feeCap.afterApprovalQuote);
    expect(text).toContain(inputs.feeCap.url);
    expect(text).toContain(`Read ${inputs.feeCap.readOn}`);
    expect(text).toContain(inputs.feeCap.statute);
  });

  it("keeps the not-yet-for-sale strip and the no-licence disclaimer", () => {
    expect(text).toContain("Not yet for sale.");
    expect(text.toLowerCase()).toContain("we claim no us licence");
    expect(text.toLowerCase()).toContain("not legal advice");
  });

  it("publishes its own metadata, including the canonical URL", () => {
    expect(metadata.alternates?.canonical).toBe("https://paystage.xyz/unclaimed");
    expect(String(metadata.title).toLowerCase()).toContain("per query");
  });
});

describe("/unclaimed — the page is discoverable", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

  it("is in the sitemap", () => {
    expect(read("src/app/sitemap.xml/route.ts")).toContain("https://paystage.xyz/unclaimed");
  });

  it("is linked from the footer a reader sees on every page", () => {
    expect(read("src/app/page.tsx")).toContain('href="/unclaimed"');
  });

  it("is listed in the llms.txt map an agent reads first", () => {
    expect(read("src/app/llms.txt/route.ts")).toContain("/unclaimed");
  });
});
