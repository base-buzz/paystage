import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SellerCountCatalogue } from "@/components/board-site/SellerCountCatalogue";
import { LastHourStrip, MarketCoverage, MarketMethodNote } from "@/components/board-site/MarketSections";
import type { MarketView } from "@/lib/board-model";
import { MARKET, MARKET_NOTE } from "@/lib/listings";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import {
  HOST_VS_PAYEE_CLARIFICATION,
  PAYEE_CAPTURE_DATE,
  PAYEE_MAP,
  sellerCountDiscrepancySentence,
  sellerCountSentence,
  shortPayee,
  topPayeeCatalogue,
} from "@/lib/payee-map";

/**
 * #906 — the market's seller count is distinct payees, not host listings.
 *
 * These assertions are the guard for the three ways the old page failed:
 *
 *  1. a seller count printed without its sample size and date;
 *  2. a "top payees" list that names hosts/catalogues but no host count;
 *  3. a sentence that presents 5,705 hosts (or a hosting suffix) as the seller count.
 *
 * They run against the committed `census.generated.json` the page reads, so a regenerated snapshot
 * that loses `payeeMap` fails here rather than on the deployed board.
 */
function textOf(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const catalogueHtml = renderToStaticMarkup(createElement(SellerCountCatalogue));
const catalogue = textOf(createElement(SellerCountCatalogue));

function marketStub(overrides: { settledLastHour?: number } = {}): MarketView {
  return {
    now: Date.parse("2026-12-09T00:00:00Z"),
    source: {
      source: "x402 Observatory",
      capturedOn: "2026-12-01",
      generatedAt: "2026-11-30T22:00:37.633Z",
      windowDays: 7,
      definition: "USDC transfers to payout addresses over 7 days",
    },
    summary: {
      marketSellers: 3787,
      ranked: 3787,
      withKnownPayee: 1200,
      withoutPayee: 2587,
      indexSettlements7d: 10,
      indexAttributed7d: 4,
      indexDropped7d: 6,
      settledLastHour: overrides.settledLastHour ?? 3,
      hot: [],
      excludedFromRanking: 0,
      truncated: false,
    },
  } as unknown as MarketView;
}

describe("#906 the published seller count is distinct payees with a sample and a date", () => {
  it("states the count, the sample size, the date, and what the count is over", () => {
    const sentence = sellerCountSentence();
    expect(sentence).toContain("1,573 distinct payees");
    expect(sentence).toContain("29,085 items");
    expect(sentence).toContain("2026-12-05");
    expect(sentence).toContain("payees with at least one item");

    // The rendered page must carry the same three facts, not just the helper.
    expect(catalogue).toContain("1,573 distinct payees");
    expect(catalogue).toContain("29,085 items");
    expect(catalogue).toContain("2026-12-05");
    expect(catalogue).toContain("payees with at least one item");
  });

  it("reads the count, sample and date from the record so a different capture cannot keep stale numbers", () => {
    const mutant = {
      ...PAYEE_MAP,
      distinctPayees: 7,
      sampleItems: 9,
      distinctHosts: 3,
    };
    const sentence = sellerCountSentence(mutant, "2026-01-01");
    expect(sentence).toContain("7 distinct payees");
    expect(sentence).toContain("9 items");
    expect(sentence).toContain("2026-01-01");
    expect(sentence).not.toContain("1,573");
  });

  it("publishes the 1,579-vs-1,573 gap and says which figure it chose and why", () => {
    const sentence = sellerCountDiscrepancySentence();
    expect(sentence).toContain("1,579 distinct payee strings");
    expect(sentence).toContain("The difference is 6");
    expect(sentence).toContain("six EVM addresses");
    expect(sentence).toContain("We publish 1,573");
    expect(catalogue).toContain("1,579 distinct payee strings");
  });
});

describe("#906 the largest payees are one catalogue with a host count", () => {
  it("names at least five payees, one row per payee, with the measured top five host counts", () => {
    const rows = topPayeeCatalogue();
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(new Set(rows.map((row) => row.payee)).size).toBe(rows.length);
    expect(rows.every((row) => Number.isInteger(row.hosts) && row.hosts > 0)).toBe(true);

    expect(rows.slice(0, 5).map((row) => [row.payee, row.hosts])).toEqual([
      ["0x52ab53912d37759b2ad364f22dd06b16714b6c06", 69],
      ["0xb2070a4a874e7141e551890a3642bf7b24a1a148", 66],
      ["0xec5275d5b03bc390fca63d902d0b2d0db2eb5573", 66],
      ["0xca0a6c6aa7a8f0d5893636cf166ea2b44fb6500c", 64],
      ["0x7b97303d62517ea9e26d1e1b199eac42a487f430", 31],
    ]);

    for (const row of rows) expect(catalogue).toContain(shortPayee(row.payee));
    // Each rendered row must print its host count, not just carry it in the artefact.
    for (const row of rows.slice(0, 5)) expect(catalogueHtml).toContain(`<strong>${row.hosts}</strong>`);
    // One <tr> per payee: ten catalogue rows, not one row per host.
    expect(catalogueHtml.match(/class="board-rank"/g)?.length).toBe(10);
  });

  it("labels the catalogue as one row per payee and prints a host count per row", () => {
    expect(catalogue).toContain("One catalogue per payee, not one row per host");
    expect(catalogue).toContain("Distinct hosts");
    expect(catalogue).toContain(HOST_VS_PAYEE_CLARIFICATION.slice(0, 60));
    expect(PAYEE_CAPTURE_DATE).toBe("2026-12-05");
  });
});

describe("#906 no coverage sentence counts hosts or suffixes as sellers", () => {
  const scope = textOf(
    createElement("div", null, [
      createElement(MarketMethodNote, { key: "method", market: marketStub() }),
      createElement(MarketCoverage, { key: "coverage", market: marketStub() }),
      createElement(LastHourStrip, { key: "last-hour", market: marketStub() }),
    ]),
  );

  it("says host listings where the old page said sellers", () => {
    expect(scope).not.toMatch(/5,705 sellers/i);
    expect(scope).not.toMatch(/sellers are listed/i);
    expect(scope).not.toMatch(/sellers have a settlement/i);
    expect(scope).not.toMatch(/\b\d[\d,]* sellers in the observatory/i);
    expect(scope).toContain("5,705 merged host listings");
    expect(scope).toContain("host listings have a settlement");
    expect(scope).toContain("3 hosts settled in the last hour");
  });

  it("#746 derives the settled figure and its date from the observatory capture, not the listings snapshot", () => {
    // Rendered, not just carried: the sentence shows the capture's number and the capture's date together.
    expect(scope).toContain(`${SNAPSHOT.withTransfer.toLocaleString("en-US")} of the ${SNAPSHOT.providers.toLocaleString("en-US")}`);
    expect(scope).toContain(`observatory's own capture on ${SNAPSHOT.at}`);
    expect(scope).toContain(`5,073 came from the`);
    // The 2026-11-30 copy's hand-carried settled count must not return to the published sentence.
    expect(scope).not.toContain(`${MARKET.counts.settled.toLocaleString("en-US")} of the`);
    // The listings snapshot's own capture date is stated beside its figure.
    expect(scope).toContain("listings snapshot captured 2026-12-01");
  });

  it("keeps the market note off the word sellers and names the payee population instead", () => {
    expect(MARKET_NOTE).not.toMatch(/market sellers/i);
    expect(MARKET_NOTE).toContain("market host listings");
    expect(MARKET_NOTE).toContain("payee's payout address");
  });
});
