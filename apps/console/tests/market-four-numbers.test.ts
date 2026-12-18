import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  LastHourStrip,
  MarketCoverage,
  MarketHeadline,
  MarketMethodNote,
  RaceStrip,
} from "@/components/board-site/MarketSections";
import { MarketRankings } from "@/components/board-site/MarketRankings";
import type { MarketView } from "@/lib/board-model";
import CENSUS from "@/lib/census.generated.json";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import { PAYABLE_INCOME, RANKING_POPULATION } from "@/lib/market-rankings";

/**
 * #939 — the market tab publishes **four counted numbers**, each from a committed artefact and each with that
 * artefact's own capture date: accepts, payee transfers, coverage and concentration.
 *
 * The guard is two failures this row exists to stop:
 *
 *  1. a market number with no capture date, or a labelled number that stops being derived from its artefact;
 *  2. the word **sellers** used without its population. A host listing is not a payee, and after #906/#976 the
 *     page has three populations (host listings, distinct payees, seller addresses) that must be named.
 *
 * The coverage number is a ratio of two live-joined counts, so the stub below pins both sides: a render that
 * types 31.7% instead of dividing `withKnownPayee` by `ranked` fails the second case.
 */
function marketStub(): MarketView {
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
      marketSellers: 3787,
      ranked: 3787,
      withKnownPayee: 1200,
      withoutPayee: 2587,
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

/** A population a plural "sellers" must name within the same sentence fragment. */
const POPULATION = /(distinct payees?|distinct payee addresses?|seller addresses?|payee addresses?|host listings?|x402 sellers?)/i;

const coverageHtml = renderToStaticMarkup(createElement(MarketCoverage, { market: marketStub() }));
const coverageText = textOf(coverageHtml);

describe("#939 the market tab's four counted numbers", () => {
  it("labels accepts, payee transfers, coverage and concentration as four numbers", () => {
    for (const metric of ["accepts", "payee-transfers", "coverage", "concentration"]) {
      expect(coverageHtml, `data-metric="${metric}" is missing`).toContain(`data-metric="${metric}"`);
    }
    // Each figure is the artefact's own value, not a number typed into the component.
    expect(coverageText).toContain(CENSUS.supply.accepts.toLocaleString("en-US"));
    expect(coverageText).toContain(SNAPSHOT.income7dUsd.validity.countedTransfers.toLocaleString("en-US"));
    expect(coverageText).toContain(`${((1200 / 3787) * 100).toFixed(1)}%`);
    expect(coverageText).toContain(`${(CENSUS.supply.topTenShare * 100).toFixed(1)}%`);
  });

  it("carries a capture date on every one of the four numbers", () => {
    const cells = [...coverageHtml.matchAll(/<div[^>]*data-metric="[^"]+"[^>]*>/g)].map((match) => match[0]);
    expect(cells).toHaveLength(4);
    for (const cell of cells) {
      expect(cell, `a counted number has no capture date: ${cell}`).toMatch(/data-capture="[^"]*\d{4}-\d{2}-\d{2}/);
    }
  });

  it("derives coverage from the join counts, so a changed market changes the published share", () => {
    const other = marketStub();
    other.summary.withKnownPayee = 1893;
    const text = textOf(renderToStaticMarkup(createElement(MarketCoverage, { market: other })));
    expect(text).toContain(`${((1893 / 3787) * 100).toFixed(1)}%`);
    expect(text).not.toContain(`${((1200 / 3787) * 100).toFixed(1)}%`);
  });
});

describe("#939 every plural 'sellers' on the market tab names its population", () => {
  const marketTab = renderToStaticMarkup(
    createElement("div", null, [
      createElement(MarketMethodNote, { key: "method", market: marketStub() }),
      createElement(MarketRankings, { key: "rankings" }),
      createElement(LastHourStrip, { key: "last-hour", market: marketStub() }),
      createElement(RaceStrip, { key: "race", market: marketStub() }),
      createElement(MarketCoverage, { key: "coverage", market: marketStub() }),
    ]),
  );
  const text = textOf(marketTab);

  it("states the source's Base sentence and the unread chains, never all networks", () => {
    expect(text).toContain("income is all USDC received by its payout address on Base, whatever the source");
    for (const chain of ["Ethereum", "eip155:5042", "eip155:4663", "Solana"]) expect(text).toContain(chain);
    expect(text).not.toMatch(/multi-chain \(all networks\)/i);
    expect(text).not.toMatch(/USDC transfer[^.]*all[- ]networks/i);
  });

  it("does not render a bare 'sellers' anywhere on the market tab", () => {
    for (const match of text.matchAll(/\bsellers\b/gi)) {
      const start = Math.max(0, (match.index ?? 0) - 90);
      const fragment = text.slice(start, (match.index ?? 0) + 90);
      expect(fragment, `bare "sellers" with no population: …${fragment}…`).toMatch(POPULATION);
    }
  });

  it("publishes the R152 sweep's seller count as distinct payees", () => {
    // R152 itself records 2,361 distinct payees; the block must say so rather than print "2,361 sellers".
    expect(coverageText).toContain("2,361 distinct payees");
    expect(coverageText).not.toMatch(/2,361 sellers/i);
  });
});

describe("#1156 the quotable headline figure", () => {
  const html = renderToStaticMarkup(createElement(MarketHeadline, { market: marketStub() }));
  const text = textOf(html);

  it("carries the derived income number with its as-of, window, n and coverage", () => {
    expect(html).toContain("data-board-headline");
    expect(html).toContain(`data-window-days="${marketStub().source.windowDays}"`);
    expect(text).toContain(`$${Math.round(PAYABLE_INCOME.countedUsd).toLocaleString("en-US")}`);
    expect(text).toContain(`as of ${SNAPSHOT.at}`);
    expect(text).toContain(`${marketStub().source.windowDays} days`);
    expect(text).toContain(RANKING_POPULATION.payableProviders.toLocaleString("en-US"));
    expect(text).toContain(`${((1200 / 3787) * 100).toFixed(1)}%`);
    expect(text).toContain(`${RANKING_POPULATION.payableWithTransfer.toLocaleString("en-US")} with a transfer`);
  });

  it("derives the coverage line from the join, so a changed join changes the headline", () => {
    const other = marketStub();
    other.summary.withKnownPayee = 1893;
    const otherText = textOf(renderToStaticMarkup(createElement(MarketHeadline, { market: other })));
    expect(otherText).toContain(`${((1893 / 3787) * 100).toFixed(1)}%`);
    expect(otherText).not.toContain(`${((1200 / 3787) * 100).toFixed(1)}%`);
  });
});
