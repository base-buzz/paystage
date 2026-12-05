import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AdvertisedPricesPage from "@/app/price-index/advertised/page";
import {
  ADVERTISED_LIMITS,
  ADVERTISED_PRICES,
  advertisedPriceRows,
  advertisedSummary,
  coverageSentence,
  readDateOf,
} from "@/lib/advertised-prices";

/**
 * #773 — the advertised page is the committed artefact, row for row.
 *
 * The expected row count is re-derived from `advertised-prices.generated.json` here, not from the
 * page's own module. A filter added to the page, or a parse that drops a probe, fails against the
 * artefact rather than shrinking the table silently. Every row must carry a read date, and a 402
 * that published no readable accepts[] must still appear as its own row.
 */
const expectedRows = ADVERTISED_PRICES.probes.reduce((total, probe) => total + Math.max(1, probe.accepts.length), 0);

describe("the advertised-price page", () => {
  it("renders exactly the artefact's rows", () => {
    const rows = advertisedPriceRows();
    expect(rows).toHaveLength(expectedRows);

    const markup = renderToStaticMarkup(createElement(AdvertisedPricesPage));
    const rendered = (markup.match(/data-advertised-price-row=/g) ?? []).length;
    expect(rendered).toBe(expectedRows);
  });

  it("carries a read date on every row, and every captured entry has the five advertised fields", () => {
    const rows = advertisedPriceRows();
    for (const row of rows) {
      expect(row.readDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(readDateOf(row)).toBe(row.readDate);
      expect(row.url).toMatch(/^https?:\/\//);
    }

    const parsed = ADVERTISED_PRICES.probes.filter((probe) => probe.accepts.length > 0);
    expect(parsed.length).toBeGreaterThan(0);
    for (const probe of parsed) {
      for (const accept of probe.accepts) {
        expect(accept.scheme).toBeTruthy();
        expect(accept.network).toBeTruthy();
        expect(accept.asset).toBeTruthy();
        expect(accept.payTo).toBeTruthy();
        expect(accept.maxAmountRequired).toBeTruthy();
        // v1 and v2 name the amount differently; the page must not silently relabel one as the other.
        expect(["maxAmountRequired", "amount"]).toContain(accept.amountField);
      }
    }
  });

  it("counts a 402 with no readable accepts[] instead of dropping it", () => {
    const unparsed402 = ADVERTISED_PRICES.probes.filter((probe) => probe.status === 402 && probe.accepts.length === 0);
    expect(unparsed402.length).toBeGreaterThan(0);

    const rows = advertisedPriceRows();
    for (const probe of unparsed402) {
      const row = rows.find((candidate) => candidate.url === probe.url);
      expect(row, `no row for unparsed 402 ${probe.url}`).toBeDefined();
      expect(row?.maxAmountRequired).toBeNull();
      expect(row?.failure).toContain("readable accepts");
      expect(row?.readDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("derives the seller and challenge counts from the capture, and states the window", () => {
    const summary = advertisedSummary();
    expect(summary.sellers).toBe(new Set(ADVERTISED_PRICES.probes.map((probe) => probe.host)).size);
    expect(summary.probes).toBe(ADVERTISED_PRICES.probes.length);
    expect(summary.entries).toBe(ADVERTISED_PRICES.probes.reduce((total, probe) => total + probe.accepts.length, 0));
    expect(summary.failedProbes + summary.readableChallenges).toBe(summary.probes);
    expect(summary.windowFrom).toBe(ADVERTISED_PRICES.capture.window.from);
    expect(summary.windowTo).toBe(ADVERTISED_PRICES.capture.window.to);

    const sentence = coverageSentence(summary);
    expect(sentence).toContain(String(summary.sellers));
    expect(sentence).toContain(summary.windowFrom ?? "an unrecorded date");
    expect(sentence).toContain(`${summary.failedProbes} probe`);
  });

  it("prints the three limits: advertised is not charged, the maximum may exceed settlement, and a failed parse is counted", () => {
    expect(ADVERTISED_LIMITS).toHaveLength(3);
    const text = ADVERTISED_LIMITS.join(" ");
    expect(text).toMatch(/advertise.*not what they charge/i);
    expect(text).toMatch(/may exceed the settled price/i);
    expect(text).toMatch(/failed to parse is counted/i);

    const markup = renderToStaticMarkup(createElement(AdvertisedPricesPage));
    expect(markup).toMatch(/advertise.*not what they charge/i);
    expect(markup).toMatch(/may exceed the settled price/i);
    expect(markup).toMatch(/failed to parse is counted/i);
    expect(markup).toContain("The honest limits");
  });
});
