import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { metadata } from "@/app/market/payees/page";
import { MarketTable } from "@/components/board-site/MarketSections";
import { deriveMarket } from "@/lib/board-model";
import { marketSellers } from "@/lib/listings";
import MARKET_HEADER from "@/lib/market-header.generated.json";
import LISTINGS from "@/lib/listings.generated.json";

/**
 * #1092 / R299 — the market total is a sum over per-host windows that end on different days.
 * The header must print the window spread and the stale share beside the total, and the retired
 * retired aggregate label must not return to a published surface.
 */
const snapshot = LISTINGS as unknown as {
  generatedAt: string;
  listings: Array<{ transfers7d?: number | null; checkedAt?: string | null }>;
};
const settled = snapshot.listings.filter((row) => Number(row.transfers7d ?? 0) > 0);

function day(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return match?.[1] ?? null;
}

function rederive() {
  const asOf = day(snapshot.generatedAt);
  if (!asOf) throw new Error("listings snapshot has no generatedAt");
  const cutoff = new Date(Date.parse(`${asOf}T00:00:00.000Z`) - MARKET_HEADER.staleAfterDays * 86_400_000).toISOString().slice(0, 10);
  let total = 0;
  let stale = 0;
  let noCheckTime = 0;
  const dates = new Set<string>();
  for (const row of settled) {
    const transfers = Math.max(0, Number(row.transfers7d ?? 0));
    total += transfers;
    const checked = day(row.checkedAt);
    if (!checked) {
      noCheckTime += 1;
      continue;
    }
    dates.add(checked);
    if (checked < cutoff) stale += transfers;
  }
  const sorted = [...dates].sort();
  return {
    hosts: settled.length,
    total,
    stale,
    noCheckTime,
    staleShare: stale / total,
    oldest: sorted[0] ?? null,
    newest: sorted[sorted.length - 1] ?? null,
  };
}

describe("#1092 the market header prints the window spread beside the total", () => {
  it("re-derives the committed header from the listings snapshot", () => {
    const spread = rederive();
    expect(MARKET_HEADER.hosts).toBe(spread.hosts);
    expect(MARKET_HEADER.totalTransfers).toBe(spread.total);
    expect(MARKET_HEADER.staleTransfers).toBe(spread.stale);
    expect(MARKET_HEADER.noCheckTime).toBe(spread.noCheckTime);
    expect(MARKET_HEADER.staleShare).toBeCloseTo(spread.staleShare, 10);
    expect(MARKET_HEADER.windows).toEqual({ oldest: spread.oldest, newest: spread.newest });
    expect(MARKET_HEADER.header).toContain(`${spread.hosts.toLocaleString("en-US")} hosts`);
    expect(MARKET_HEADER.header).toContain(`windows ending ${spread.oldest} → ${spread.newest}`);
    expect(MARKET_HEADER.header).toContain(
      `${(spread.staleShare * 100).toFixed(1)}% of transfers from rows older than 7 days`,
    );
    expect(MARKET_HEADER.header).toContain(`${spread.noCheckTime.toLocaleString("en-US")} rows with no check time`);
  });

  it("renders the header beside the market total and never uses the retired aggregate label", () => {
    const html = renderToStaticMarkup(createElement(MarketTable, { market: deriveMarket(marketSellers(), [], Date.now()) }));
    const text = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    expect(text).toContain(MARKET_HEADER.header);
    expect(text).toContain("of transfers from rows older than 7 days");
    expect(text).toContain("rows with no check time");
    expect(text).not.toMatch(/ranked by transfers \(7-day\)/i);
    expect(text).not.toMatch(/7[- ]day\s+market/i);
    expect(String(metadata.description ?? "")).not.toMatch(/7[- ]day\s+market/i);
  });
});
