import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { IncomeLargeValueCaveat } from "@/components/IncomeLargeValueCaveat";
import { HeadlineFigure } from "@/components/board-site/HeadlineFigure";
import { MarketRankings } from "@/components/board-site/MarketRankings";
import {
  LARGE_VALUE_INCOME,
  largeValueCaveatSentence,
  largeValueRankingCaveat,
  largeValueWithoutPayeeClustersUsd,
  type LargeValueIncomeRecord,
} from "@/lib/income-large-value";
import type { MarketView } from "@/lib/board-model";

/**
 * #1674 — the counted market figure states the largeValueAddress provider with and without it.
 *
 * The 2026-12-20 capture carries developers.ethos.network at $391,432.94 with largeValueAddress: true
 * (one Safe-to-Safe treasury transfer, not API sales). The series income7dCounted excludes it under
 * largeValueAddress-exclusion; the de-duplicated payee-cluster figure includes it. Both are published
 * with their without-it totals so neither number is treasury-inflated silently.
 */
function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function marketStub(withKnownPayee = 27, ranked = 3787): MarketView {
  return {
    now: Date.parse("2026-12-20T00:00:00Z"),
    source: { source: "x402 Observatory", capturedOn: "2026-12-20", generatedAt: "2026-12-20T00:00:00Z", windowDays: 7, definition: "USDC transfers to payout addresses over 7 days" },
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

describe("#1674 the counted and de-duplicated market figures state the large-value provider with and without it", () => {
  it("derives the without-it totals from the committed artefact, never retyped", () => {
    expect(LARGE_VALUE_INCOME.provider).toBe("developers.ethos.network");
    expect(LARGE_VALUE_INCOME.largeValueAddress).toBe(true);
    expect(LARGE_VALUE_INCOME.rule).toBe("largeValueAddress-exclusion");
    expect(LARGE_VALUE_INCOME.income7dCounted + LARGE_VALUE_INCOME.largeValueExcludedUsd).toBe(
      LARGE_VALUE_INCOME.income7dCountedWithLargeValue,
    );
    expect(largeValueWithoutPayeeClustersUsd()).toBeCloseTo(
      LARGE_VALUE_INCOME.payeeClustersIncomeUsd - LARGE_VALUE_INCOME.income7dUsd,
      2,
    );
    expect(Math.round(largeValueWithoutPayeeClustersUsd())).toBe(313617);
  });

  it("names the provider, the share, the rule and both totals in the caveat", () => {
    const sentence = largeValueCaveatSentence();
    expect(sentence).toContain("developers.ethos.network");
    expect(sentence).toContain("$391,432.94");
    expect(sentence).toContain("largeValueAddress: true");
    expect(sentence).toContain("largeValueAddress-exclusion");
    expect(sentence).toContain("$606,583 without it");
    expect(sentence).toContain("$998,016 with it");
    expect(sentence).toContain("$313,617");
    expect(sentence).toContain("https://logicnodes.io/observatory/p/developers.ethos.network");
    expect(sentence).toContain("2026-12-19");
  });

  it("moves the copy with a changed fixture instead of hard-coding the figures", () => {
    const changed: LargeValueIncomeRecord = {
      ...LARGE_VALUE_INCOME,
      at: "2027-01-01",
      provider: "treasury.example",
      income7dUsd: 50000,
      income7dCounted: 100000,
      income7dCountedWithLargeValue: 150000,
      largeValueExcludedUsd: 50000,
      shareOfCountedWithLargeValue: 1 / 3,
      payeeClustersIncomeUsd: 200000,
      shareOfPayeeClusters: 0.25,
    };
    expect(largeValueCaveatSentence(changed)).toContain("treasury.example");
    expect(largeValueCaveatSentence(changed)).toContain("$150,000 with it");
    expect(largeValueCaveatSentence(changed)).toContain("$200,000 (a different measure");
    expect(largeValueCaveatSentence(changed)).toContain("without it that figure is $150,000");
    expect(largeValueRankingCaveat(changed)).toContain("$150,000");
  });

  it("renders the caveat on the 402board headline, the income ranking and /lab", () => {
    const headline = textOf(renderToStaticMarkup(createElement(HeadlineFigure, { market: marketStub() })));
    expect(headline).toContain("Large-value address caveat");
    expect(headline).toContain("developers.ethos.network");
    expect(headline).toContain("$391,432.94");
    expect(headline).toContain("$313,617");

    const rankings = textOf(renderToStaticMarkup(createElement(MarketRankings)));
    expect(rankings).toContain("developers.ethos.network");
    expect(rankings).toContain("$391,432.94");
    expect(rankings).toContain("$606,583");

    const caveatHtml = renderToStaticMarkup(createElement(IncomeLargeValueCaveat));
    expect(caveatHtml).toContain('data-large-value-caveat="developers.ethos.network"');
    expect(caveatHtml).toContain('data-large-value-counted="606583"');
    expect(caveatHtml).toContain('data-large-value-with="998016"');
    expect(caveatHtml).toContain("$391,433 excluded");
    // the URL carries zero-width break points after each / and . so a 390px viewport wraps it between segments
    expect(caveatHtml).toContain("https:/\u200B/\u200Blogicnodes.\u200Bio")
    expect(caveatHtml).not.toContain(">https://logicnodes.io/observatory/p/developers.ethos.network<");

    const lab = readFileSync(resolve(__dirname, "../src/app/lab/page.tsx"), "utf8");
    expect(lab).toContain("IncomeLargeValueCaveat");
    expect(lab).toContain("<MarketObservatoryPanel />");
  });
});
