import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HeadlineFigure, headlineIncomeSnapshot, type HeadlineIncomeSnapshot } from "@/components/board-site/HeadlineFigure";
import type { MarketView } from "@/lib/board-model";
import { PAYEE_CLUSTERS } from "@/lib/payee-clusters";
import { COMMITTED_OBSERVATORY_COVERAGE } from "@/lib/network-coverage";
import SNAPSHOT from "@/lib/market-observatory.generated.json";

/**
 * #1156 — the header's one quotable figure.
 *
 * The guard is the failure this row exists to stop: a number at the top with no as-of, window, n or
 * coverage, or a figure typed into the component so a regenerated snapshot changes the page but not
 * the quote. The rendered text must carry all five, and a changed fixture must move the number.
 *
 * #1791: the figure is the de-duplicated per-payee total ($705,049.51 on 2026-12-20, printed as
 * $705,050), not the observatory's host-summed `income7dUsd`, which repeats a payee's income on
 * every host and counts one seller many times.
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

  it("renders the de-duplicated per-payee income, its capture date, its window, its n and its coverage", () => {
    expect(html).toContain("data-headline-figure");
    expect(text).toContain(`$${Math.round(PAYEE_CLUSTERS.income7dUsd.totalUsd).toLocaleString("en-US")}`);
    // The old host-summed observatory figure is not the market total: two hosts sharing a payee repeat the payee's income.
    expect(text).not.toContain(`$${SNAPSHOT.income7dUsd.countedUsd.toLocaleString("en-US")}`);
    expect(text).toContain(PAYEE_CLUSTERS.source.volume.at);
    expect(text).toContain("7 days");
    expect(text).toContain(PAYEE_CLUSTERS.population.hostsWithReceivablePayee.toLocaleString("en-US"));
    expect(text).toContain(PAYEE_CLUSTERS.population.volumeRows.toLocaleString("en-US"));
    expect(
      text,
    ).toContain(
      `${((PAYEE_CLUSTERS.population.hostsWithReceivablePayee / PAYEE_CLUSTERS.population.volumeRows) * 100).toFixed(1)}%`,
    );
    expect(text).toContain(`${((27 / 3787) * 100).toFixed(1)}%`);
  });

  it("states that the payee's income repeats per host and is counted once here", () => {
    expect(text).toContain("Each payee's income is counted once");
    expect(text).toContain("Income is the payee's total, repeated on each of its hosts");
    expect(text).toContain("Summing a payee's hosts would count the same income again");
    expect(text).toMatch(/host sum would count one seller per hostname/);
    expect(html).not.toContain(`$${Math.round(PAYEE_CLUSTERS.income7dUsd.totalUsd).toLocaleString("en-US")} counted income`);
  });

  it("carries the figure's coverage label and points the caveats below it", () => {
    expect(html).toContain('data-network-coverage="board.income"');
    // #1156 follow-up: the capture's own coverage label, not a retired wording the page no longer prints.
    expect(text).toContain(COMMITTED_OBSERVATORY_COVERAGE.label);
    expect(text).toContain("Caveats below");
    expect(html).toContain('href="#market-scope"');
  });

  it("derives the figure and the coverage from the inputs instead of typing them", () => {
    const changed: HeadlineIncomeSnapshot = {
      at: "2027-01-02",
      window: "14 days",
      providers: 1000,
      withPayee: 250,
      incomeUsd: 1234567,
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

  it("derives the default headline snapshot from the payee-cluster artefact", () => {
    const value = headlineIncomeSnapshot();
    expect(value.incomeUsd).toBe(PAYEE_CLUSTERS.income7dUsd.totalUsd);
    expect(value.at).toBe(PAYEE_CLUSTERS.source.volume.at);
    expect(value.providers).toBe(PAYEE_CLUSTERS.population.volumeRows);
    expect(value.withPayee).toBe(PAYEE_CLUSTERS.population.hostsWithReceivablePayee);
  });
});
