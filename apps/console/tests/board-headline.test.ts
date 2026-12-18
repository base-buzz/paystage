import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HeadlineFigure, type HeadlineSnapshot } from "@/components/board-site/HeadlineFigure";
import type { MarketView } from "@/lib/board-model";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import { COMMITTED_OBSERVATORY_COVERAGE } from "@/lib/network-coverage";

/**
 * #1156 — the header's one quotable figure.
 *
 * The guard is the failure this row exists to stop: a number at the top with no as-of, window, n or
 * coverage, or a figure typed into the component so a regenerated snapshot changes the page but not
 * the quote. The rendered text must carry all five, and a changed fixture must move the number.
 */
function marketStub(withKnownPayee: number, ranked: number): MarketView {
  return {
    now: Date.parse("2026-12-09T00:00:00Z"),
    source: {
      source: "x402 Observatory",
      capturedOn: "2026-12-01",
      generatedAt: "2026-11-30T22:00:37.633Z",
      windowDays: 7,
      definition: "USDC transfers to payout addresses over 7 days",
    },
    rows: [],
    summary: {
      marketSellers: ranked,
      ranked,
      withKnownPayee,
      withoutPayee: ranked - withKnownPayee,
      indexSettlements7d: 0,
      indexAttributed7d: 0,
      indexDropped7d: 0,
      settledLastHour: 0,
      hot: [],
      excludedFromRanking: 0,
      truncated: false,
    },
  } as unknown as MarketView;
}

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1156 the header carries one quotable figure with its as-of, window, n and coverage", () => {
  const market = marketStub(27, 3787);
  const html = renderToStaticMarkup(createElement(HeadlineFigure, { market }));
  const text = textOf(html);

  it("renders the counted income, its capture date, its window, its n and its coverage", () => {
    expect(html).toContain("data-headline-figure");
    expect(text).toContain(`$${SNAPSHOT.income7dUsd.countedUsd.toLocaleString("en-US")}`);
    expect(text).toContain(SNAPSHOT.at);
    expect(text).toContain(SNAPSHOT.window);
    expect(text).toContain(SNAPSHOT.withTransfer.toLocaleString("en-US"));
    expect(text).toContain(SNAPSHOT.providers.toLocaleString("en-US"));
    expect(text).toContain(`${((SNAPSHOT.withTransfer / SNAPSHOT.providers) * 100).toFixed(1)}%`);
    expect(text).toContain(`${((27 / 3787) * 100).toFixed(1)}%`);
  });

  it("carries the figure's coverage label and points the caveats below it", () => {
    expect(html).toContain('data-network-coverage="board.income"');
    // #1156 follow-up: the capture's own coverage label, not a retired wording the page no longer prints.
    expect(text).toContain(COMMITTED_OBSERVATORY_COVERAGE.label);
    expect(text).toContain("Caveats below");
    expect(html).toContain('href="#market-scope"');
  });

  it("derives the figure and the coverage from the inputs instead of typing them", () => {
    const changed: HeadlineSnapshot = {
      at: "2027-01-02",
      window: "14 days",
      providers: 1000,
      withTransfer: 250,
      income7dUsd: { countedUsd: 1234567 },
    };
    const other = renderToStaticMarkup(createElement(HeadlineFigure, { market: marketStub(30, 500), snapshot: changed }));
    const otherText = textOf(other);
    expect(otherText).toContain("$1,234,567");
    expect(otherText).toContain("2027-01-02");
    expect(otherText).toContain("14 days");
    expect(otherText).toContain("250");
    expect(otherText).toContain("1,000");
    expect(otherText).toContain("25.0%");
    expect(otherText).toContain("6.0%");
    expect(other).toContain('data-capture="2027-01-02"');
    expect(other).toContain('data-window="14 days"');
  });
});
