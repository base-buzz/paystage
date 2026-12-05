import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import UnclaimedPricingPage from "@/app/unclaimed/page";
import generated from "@/lib/unclaimed-hit-rate.generated.json";
import {
  BANDS,
  COUNTS,
  EXACT_GIVEN_RATE,
  INTERVAL,
  RATE,
  SOURCE,
  hitRate,
  percent,
  wilson95,
} from "@/lib/unclaimed-hit-rate";

/**
 * `/unclaimed` — the measured bulk-file hit rate (#704).
 *
 * The row's hard requirement is that the rate is a **division of two printed counts** and that a zero denominator is an
 * error rather than `0%`. These tests re-derive the rate and the interval from the committed integers (never from the
 * stored percentage), assert the page renders those derived values, and exercise the zero-denominator paths directly.
 */

const html = renderToStaticMarkup(createElement(UnclaimedPricingPage));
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

const numerator = generated.counts.hits;
const denominator = generated.counts.denominator;

describe("#704 — the hit rate re-derives from its counts", () => {
  it("uses the counts as the only source of the rate", () => {
    expect(denominator).toBe(1000);
    expect(numerator).toBe(638);
    expect(generated.counts.misses).toBe(denominator - numerator);
    expect(RATE).toBeCloseTo(hitRate(numerator, denominator), 12);
    expect(RATE).toBeCloseTo(numerator / denominator, 12);
    expect(generated.rate.value).toBeCloseTo(RATE, 12);
    expect(generated.rate.numerator).toBe(numerator);
    expect(generated.rate.denominator).toBe(denominator);
  });

  it("recomputes the Wilson interval from the same n, not from a stored percentage", () => {
    const [low, high] = wilson95(numerator, denominator);
    expect(INTERVAL[0]).toBeCloseTo(low, 12);
    expect(INTERVAL[1]).toBeCloseTo(high, 12);
    expect(generated.rate.wilson95.low).toBeCloseTo(low, 12);
    expect(generated.rate.wilson95.high).toBeCloseTo(high, 12);
    expect(low).toBeLessThan(RATE);
    expect(high).toBeGreaterThan(RATE);
  });

  it("keeps the amount bands reconciled to the hits", () => {
    expect(BANDS.reduce((sum, band) => sum + band.names, 0)).toBe(numerator);
    for (const band of BANDS) expect(band.names).toBeGreaterThanOrEqual(0);
  });

  it("keeps the sensitivities honest about their denominator", () => {
    expect(generated.counts.cityQualifiedHits).toBeLessThanOrEqual(numerator);
    expect(EXACT_GIVEN_RATE).toBeCloseTo(generated.counts.exactGivenHits / denominator, 12);
    expect(EXACT_GIVEN_RATE).toBeLessThan(RATE);
  });
});

describe("#704 — a zero denominator is an error, not 0%", () => {
  it("refuses hitRate(0, 0) instead of returning 0%", () => {
    expect(() => hitRate(0, 0)).toThrow(/zero denominator/);
    expect(() => hitRate(0, 0)).toThrow(/not 0%/);
  });

  it("refuses a negative or non-integer denominator", () => {
    expect(() => hitRate(1, -1)).toThrow(/zero denominator/);
    expect(() => hitRate(0.5, 1000)).toThrow(/ratio of counts/);
  });

  it("refuses wilson95(0, 0) rather than computing an interval over nothing", () => {
    expect(() => wilson95(0, 0)).toThrow(/zero denominator/);
  });

  it("refuses more hits than names", () => {
    expect(() => hitRate(1001, 1000)).toThrow(/impossible/);
  });
});

describe("#704 — the page renders the measurement with its denominator", () => {
  it("states both counts and the derived rate with its interval", () => {
    expect(text).toContain(`${numerator} of ${denominator.toLocaleString("en-US")} names`);
    expect(text).toContain("638");
    expect(text).toContain("1,000");
    expect(text).toContain(percent(RATE, 2));
    expect(text).toContain(percent(INTERVAL[0], 1));
    expect(text).toContain(percent(INTERVAL[1], 1));
  });

  it("names the source file, its published date and the page that links it", () => {
    expect(text).toContain(SOURCE.fileName);
    expect(html).toContain(`href="${SOURCE.url}"`);
    expect(html).toContain(`href="${SOURCE.linkingPage}"`);
    expect(text).toContain(SOURCE.publishedDate);
    expect(text).toContain("2,000,784");
    expect(text).toContain("OwnerName");
  });

  it("keeps the price input separate from the measured name-match rate", () => {
    expect(text).toContain("does not confirm or revise the price band's 1–5% input");
    expect(text.toLowerCase()).toContain("remains");
    expect(text).toContain("1,000 names");
  });

  it("renders every amount band with the count behind it", () => {
    for (const band of BANDS) {
      expect(text).toContain(band.label);
      expect(text).toContain(String(band.names));
    }
  });
});
