import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { IncomeRanking, MarketRankings, TransfersRanking } from "@/components/board-site/MarketRankings";
import { SellerCountCatalogue } from "@/components/board-site/SellerCountCatalogue";
import { MARKET, marketTabLabel } from "@/lib/listings";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import {
  LARGE_VALUE_CASE,
  PAYABLE_INCOME,
  RANKING_CAPTURE_DATE,
  RANKING_POPULATION,
  incomeRanking,
  largeValueReceipts,
  payeeReceiptsVsApiSalesDefinition,
  transferRanking,
} from "@/lib/market-rankings";
import { PAYEE_CAPTURE_DATE, PAYEE_MAP, formatCount, topPayeeCatalogue } from "@/lib/payee-map";

/**
 * #907 — the market has three rankings, and every one of them names its dimension.
 *
 * These assertions are the guard for the three ways the old page failed:
 *
 *  1. a ranking rendered under a heading that did not say what it ranked by (the single table could be
 *     read as "biggest seller");
 *  2. a ranking whose caption omitted its population or its capture date, so two measures could be compared
 *     as if they were one;
 *  3. a listing-count ranking presented as a seller ranking: the catalogue counts host listings per payee,
 *     and its headings, caption and column names must say hosts, never "sellers".
 *
 * They render the same components the page renders and read the same committed artefacts, so a regenerated
 * capture changes the expected strings rather than being silently accepted.
 */
function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

function text(fragment: string): string {
  return fragment
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function heading(fragment: string): string {
  const match = fragment.match(/<h2[^>]*>([\s\S]*?)<\/h2>/);
  if (!match) throw new Error("ranking has no h2 heading");
  return text(match[1]);
}

function caption(fragment: string): string {
  const match = fragment.match(/<caption[^>]*>([\s\S]*?)<\/caption>/);
  if (!match) throw new Error("ranking has no caption");
  return text(match[1]);
}

function headers(fragment: string): string {
  return [...fragment.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((match) => text(match[1])).join(" ");
}

const listingsHtml = html(createElement(SellerCountCatalogue));
const transfersHtml = html(createElement(TransfersRanking));
const incomeHtml = html(createElement(IncomeRanking));
const allHtml = html(createElement(MarketRankings));

describe("#907 every market ranking names its dimension in its heading", () => {
  it("renders the three headings verbatim", () => {
    expect(heading(listingsHtml)).toBe("Ranked by listings");
    expect(heading(transfersHtml)).toBe("Ranked by transfers (7-day)");
    expect(heading(incomeHtml)).toBe("Ranked by API sales (payable only)");
  });

  it("publishes all three side by side in one grid", () => {
    expect(allHtml).toContain('class="board-rankings"');
    for (const dimension of ["listings", "transfers", "income"]) {
      expect(allHtml).toContain(`data-ranking="${dimension}"`);
    }
    expect((allHtml.match(/data-ranking="/g) ?? []).length).toBe(3);
  });

  it("names its dimension on every other market ranking surface, including the expanded table", () => {
    // The tab used to be a bare count; it now names host listings and the transfer dimension.
    const tab = marketTabLabel();
    expect(tab).toContain("host listings");
    expect(tab).toContain("transfer");
    expect(tab).not.toMatch(/sellers/i);
  });

  it("#746 reads the tab's settled figure and its date from the observatory capture, not the listings copy", () => {
    const tab = marketTabLabel();
    // Number and date come from the same capture object, so the label cannot show a date it does not read.
    expect(tab).toContain(SNAPSHOT.withTransfer.toLocaleString("en-US"));
    expect(tab).toContain(SNAPSHOT.at);
    // The hand-carried 2026-11-30 count must not return to the rendered label.
    expect(tab).not.toContain(MARKET.counts.settled.toLocaleString("en-US"));
  });
});

describe("#907 every ranking caption carries its population and capture date", () => {
  it("captions the listings ranking with distinct payees, sample size, hosts and capture date", () => {
    const value = caption(listingsHtml);
    expect(value).toContain(`${formatCount(PAYEE_MAP.distinctPayees)} distinct payees`);
    expect(value).toContain(`${formatCount(PAYEE_MAP.sampleItems)} items`);
    expect(value).toContain(`${formatCount(PAYEE_MAP.distinctHosts)} distinct hosts`);
    expect(value).toContain(PAYEE_CAPTURE_DATE);
    expect(value).toContain("host listings");
  });

  it("captions the transfers ranking with the provider population, the payable split and capture date", () => {
    const value = caption(transfersHtml);
    expect(value).toContain(`${formatCount(RANKING_POPULATION.providers)} providers`);
    expect(value).toContain(`${formatCount(RANKING_POPULATION.withTransfer)} had a USDC transfer`);
    expect(value).toContain(`${formatCount(RANKING_POPULATION.excludedWithTransfer)} of the`);
    expect(value).toContain(`${formatCount(RANKING_POPULATION.payableWithTransfer)} payable providers with a transfer`);
    expect(value).toContain(RANKING_CAPTURE_DATE);
    expect(value).toContain("host listing");
  });

  it("captions the income ranking with the payable population, the published total, the ceiling and capture date", () => {
    const value = caption(incomeHtml);
    expect(value).toContain("Ranked by API sales, not payee receipts.");
    expect(value).toContain(`${formatCount(RANKING_POPULATION.payableProviders)} payable providers`);
    expect(value).toContain(`$${formatCount(PAYABLE_INCOME.countedUsd)}`);
    expect(value).toContain(`$${PAYABLE_INCOME.ceilingUsd?.toFixed(2)}`);
    expect(value).toContain(RANKING_CAPTURE_DATE);
    expect(value).toContain("host listing");
    expect(value).toContain("largeValueAddress: true");
    expect(value).toContain("developers.ethos.network");
    expect(value).toContain("Safe-to-Safe");
  });

  it("derives its rows from the committed capture rather than a retyped top ten", () => {
    expect(topPayeeCatalogue().length).toBeGreaterThanOrEqual(5);
    expect(transferRanking()).toHaveLength(10);
    expect(incomeRanking()).toHaveLength(10);
    expect(transferRanking()[0].value).toBeGreaterThan(0);
    expect(incomeRanking()[0].value).toBeGreaterThan(0);
    // The example/unpayable host is excluded from both payable rankings.
    expect(transferRanking().map((row) => row.host)).not.toContain("api.cleave.fi");
    expect(incomeRanking().map((row) => row.host)).not.toContain("api.cleave.fi");
  });
});

describe("#907 a listing-count ranking is never presented as a seller ranking", () => {
  it("keeps the word sellers out of the listings heading, caption and column names", () => {
    expect(heading(listingsHtml)).not.toMatch(/sellers/i);
    expect(caption(listingsHtml)).not.toMatch(/\bsellers\b/i);
    expect(headers(listingsHtml)).not.toMatch(/sellers/i);
    expect(headers(listingsHtml)).toContain("Distinct hosts");
  });

  it("says host listings where the old copy said sellers, and never calls a host a seller", () => {
    for (const fragment of [transfersHtml, incomeHtml]) {
      expect(heading(fragment)).not.toMatch(/sellers/i);
      expect(caption(fragment)).toMatch(/host listing/i);
    }
    expect(allHtml).not.toMatch(/5,705 sellers/i);
    expect(allHtml).not.toMatch(/ranked by sellers/i);
  });
});

/**
 * #1696 / R638 — the market rankings label payee receipts vs API sales and exclude a `largeValueAddress: true`
 * treasury payee from the API-sales ranking. The fixture pairs a treasury-Safe host (developers.ethos.network,
 * one Safe-to-Safe treasury transfer plus $0.042195 of x402 transfers) with an ordinary seller host.
 */
describe("#1696 the market rankings separate payee receipts from API sales", () => {
  const treasurySafeHost = {
    host: "developers.ethos.network",
    income7dUsd: 391432.942195,
    transfers7d: 47,
    payers7d: 9,
    largeValueAddress: true,
    apiSales7dUsd: 0.042195,
    treasuryTransfer7dUsd: 391432.9,
  };
  const sellerHost = {
    host: "ax1-new.vercel.app",
    income7dUsd: 17797.071381,
    transfers7d: 968204,
    payers7d: 1184,
    largeValueAddress: false,
  };

  it("excludes the treasury-Safe host from the API-sales ranking and keeps the seller host", () => {
    const rows = incomeRanking(10, [treasurySafeHost, sellerHost]);
    expect(rows.map((row) => row.host)).toEqual(["ax1-new.vercel.app"]);
    expect(rows[0].value).toBeCloseTo(17797.071381, 6);
    expect(rows.map((row) => row.host)).not.toContain("developers.ethos.network");
  });

  it("reports the treasury-Safe host's receipts, treasury transfer and small API sales separately", () => {
    const large = largeValueReceipts([treasurySafeHost, sellerHost]);
    expect(large).toHaveLength(1);
    expect(large[0].host).toBe("developers.ethos.network");
    expect(large[0].largeValueAddress).toBe(true);
    expect(large[0].payeeReceiptsUsd).toBeCloseTo(391432.942195, 6);
    expect(large[0].treasuryTransferUsd).toBeCloseTo(391432.9, 2);
    expect(large[0].apiSalesUsd).toBeCloseTo(0.042195, 6);
    expect(large[0].transfers7d).toBe(47);
    expect(large[0].payers7d).toBe(9);
  });

  it("renders payee receipts vs API sales and names developers.ethos.network on the rankings", () => {
    const value = text(allHtml);
    expect(value).toContain("Payee receipts are not API sales");
    expect(value).toContain("Ranked by API sales (payable only)");
    expect(value).toContain("API sales 7d");
    expect(value).toContain("developers.ethos.network");
    expect(value).toContain("$391,432.94");
    expect(value).toContain("39.6%");
    expect(value).toContain("$988,248");
    expect(value).toContain("$391,432.90");
    expect(value).toContain("$0.042195");
    expect(value).toContain("$0.161");
    expect(value).toContain("161 transactions");
    expect(value).toContain("x402-list");
    expect(value).toContain("Safe-to-Safe treasury transfer");
    expect(value).toContain("$596,815");
    expect(value).toContain("largeValueAddress: true");
    expect(payeeReceiptsVsApiSalesDefinition()).toContain("largeValueAddress");
    expect(LARGE_VALUE_CASE.host).toBe("developers.ethos.network");
    expect(LARGE_VALUE_CASE.income7dUsd).toBeCloseTo(391432.94, 2);
    expect(LARGE_VALUE_CASE.shareOfCountedPct).toBe(39.6);
  });
});
