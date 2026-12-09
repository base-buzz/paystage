import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketMethodNote } from "@/components/board-site/MarketSections";
import type { MarketView } from "@/lib/board-model";
import {
  MARKET,
  MARKET_SOURCE,
  marketSources,
  marketTabLabel,
  settledHostCount,
  type ListingsSnapshot,
} from "@/lib/listings";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import PROVIDERS from "@/lib/market-observatory.providers.json";

/**
 * #746 — the board's three figures are counted, not copied, and every one of them carries the date of the capture
 * it came from.
 *
 * Two failures this test is built to catch:
 *
 *  1. a revert of `settledHostCount()` back to the copied `counts.settled` aggregate (the function would then move
 *     with a doctored aggregate, and the source scan would find the read again);
 *  2. a public sentence that renders 5,705, 5,073, 3,787 or the observatory's 3,934 without the capture date that
 *     belongs to it — the four figures come from two captures on two different days, and a reader must be able to
 *     see that rather than infer they are one measurement.
 */

const html = renderToStaticMarkup(
  createElement(MarketMethodNote, { market: { source: MARKET_SOURCE } as unknown as MarketView }),
);

/** Tags out, entities in, whitespace collapsed — the sentence a reader actually sees. */
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&apos;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ")
  .trim();

/**
 * True when **every** occurrence of `figure` has `date` within `radius` characters of it. Every occurrence, because
 * the merged listing count is printed twice and a sentence must not be able to rely on the other one's date.
 */
function hasDateNear(figure: string, date: string, radius = 60): boolean {
  let at = text.indexOf(figure);
  let seen = false;
  while (at !== -1) {
    seen = true;
    const around = text.slice(Math.max(0, at - radius), at + figure.length + radius);
    if (!around.includes(date)) return false;
    at = text.indexOf(figure, at + figure.length);
  }
  return seen;
}

describe("#746 board figures are derived and dated", () => {
  it("counts settled hosts from the rows, ignoring the copied aggregate", () => {
    const expected = MARKET.listings.filter(
      (listing) => listing.settled && typeof listing.transfers7d === "number",
    ).length;
    expect(settledHostCount()).toBe(expected);

    // The exact reversion this guard exists for: the aggregate says something else, the rows do not move.
    const doctored = {
      ...MARKET,
      counts: { ...MARKET.counts, settled: 1 },
    } as unknown as ListingsSnapshot;
    expect(settledHostCount(doctored)).toBe(expected);
    expect(marketTabLabel(doctored)).toBe(marketTabLabel());

    // A row genuinely losing its settlement changes the derived count, so this is a count and not a constant.
    const settledAt = MARKET.listings.findIndex(
      (listing) => listing.settled && typeof listing.transfers7d === "number",
    );
    expect(settledAt).toBeGreaterThanOrEqual(0);
    const flipped = {
      ...MARKET,
      listings: MARKET.listings.map((listing, index) =>
        index === settledAt ? { ...listing, settled: false, transfers7d: null } : listing,
      ),
    } as ListingsSnapshot;
    expect(settledHostCount(flipped)).toBe(expected - 1);
  });

  it("keeps the settled figure out of the copy module as a literal or a copied aggregate read", () => {
    const source = readFileSync(new URL("../src/lib/listings.ts", import.meta.url), "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(?<!:)\/\/[^\n]*/g, "");
    expect(code).not.toMatch(/\b3,?787\b/);
    expect(code).not.toMatch(/\.counts\s*\.\s*settled/);
    expect(code).toMatch(/settledHostCount/);
  });

  it("publishes a settled count that is the provider rows' own count", () => {
    const derived = PROVIDERS.rows.filter(
      (provider) => typeof provider.transfers7d === "number" && provider.transfers7d > 0,
    ).length;
    expect(SNAPSHOT.withTransfer).toBe(derived);
    expect(SNAPSHOT.providers).toBe(PROVIDERS.rows.length);
  });

  it("renders the merged listing count and the observatory's contribution with the listings capture date", () => {
    expect(text).toContain("merged listing count");
    expect(hasDateNear(MARKET.listings.length.toLocaleString("en-US"), MARKET_SOURCE.capturedOn)).toBe(true);
    expect(hasDateNear(marketSources().observatory.toLocaleString("en-US"), MARKET_SOURCE.capturedOn)).toBe(true);
  });

  it("renders the derived settled count with its date, not the later observatory capture's date", () => {
    expect(hasDateNear(settledHostCount().toLocaleString("en-US"), MARKET_SOURCE.capturedOn)).toBe(true);
  });

  it("renders the observatory's own settled figure with its own date", () => {
    expect(hasDateNear(SNAPSHOT.withTransfer.toLocaleString("en-US"), SNAPSHOT.at)).toBe(true);
    // And says plainly that the two settled figures are different captures, not one measurement.
    expect(text).toMatch(/different capture on a different day/i);
  });

  it("puts the settled count's capture date in the tab label", () => {
    const label = marketTabLabel();
    expect(label).toContain(settledHostCount().toLocaleString("en-US"));
    expect(label).toContain(MARKET_SOURCE.capturedOn);
  });
});
