import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { IncomeRanking, MarketRankings, TransfersRanking } from "@/components/board-site/MarketRankings";
import { SellerCountCatalogue } from "@/components/board-site/SellerCountCatalogue";
import { MARKET, marketTabLabel } from "@/lib/listings";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import {
  RANKING_CAPTURE_DATE,
  RANKING_POPULATION,
  incomeRanking,
  transferRanking,
} from "@/lib/market-rankings";
import { PAYEE_CAPTURE_DATE, PAYEE_MAP, formatCount, topPayeeCatalogue } from "@/lib/payee-map";
import { PAYEE_CLUSTERS } from "@/lib/payee-clusters";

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
    expect(heading(incomeHtml)).toBe("Ranked by payee income (de-duplicated)");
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
    expect(value).toContain(`${formatCount(RANKING_POPULATION.providers)} hostnames (providers)`);
    expect(value).toContain(`${formatCount(RANKING_POPULATION.withTransfer)} had a USDC transfer`);
    expect(value).toContain(`${formatCount(RANKING_POPULATION.excludedWithTransfer)} of the`);
    expect(value).toContain(`${formatCount(RANKING_POPULATION.payableWithTransfer)} payable hostnames with a transfer`);
    expect(value).toContain(RANKING_CAPTURE_DATE);
    expect(value).toContain("host listing");
  });

  it("captions the income ranking with the de-duplicated payee population, the published total and capture date", () => {
    const value = caption(incomeHtml);
    expect(value).toContain(`${formatCount(PAYEE_CLUSTERS.population.hostsWithReceivablePayee)} hostnames (providers) with a receivable payee`);
    expect(value).toContain(`${formatCount(PAYEE_CLUSTERS.population.volumeRows)} providers (hostnames)`);
    expect(value).toContain(`${formatCount(PAYEE_CLUSTERS.population.payees)} payees`);
    expect(value).toContain(`${formatCount(PAYEE_CLUSTERS.population.clusters)} clusters`);
    // The copy prints the row's rounded figure; the code reads the exact cents from the artefact.
    expect(value).toContain(`$${Math.round(PAYEE_CLUSTERS.income7dUsd.totalUsd).toLocaleString("en-US")}`);
    expect(value).toContain(PAYEE_CLUSTERS.source.volume.at);
    expect(value).toContain("payee cluster, not a host listing");
    expect(value).toContain("income7dUsd is the payee's own inflow repeated on every host");
  });

  it("#1696 labels the income ranking as payee receipts and flags the treasury row", () => {
    const value = caption(incomeHtml);
    expect(value).toContain("payee receipts, not API sales");
    expect(value).toContain("treasury address's receipts");
    const rows = incomeRanking();
    const treasury = rows.find((row) => row.largeValueAddress);
    expect(treasury?.label).toBe("developers.ethos.network");
    expect(treasury?.measuredSplit?.research).toBe("R638");
    expect(incomeHtml).toContain(`data-treasury-receipt="${treasury!.rank}"`);
    expect(incomeHtml).toContain("treasury receipt");
    // Only the measured large-value row is labelled: a seller is not a treasury.
    expect((incomeHtml.match(/data-treasury-receipt=/g) ?? []).length).toBe(1);
  });

  it("derives its rows from the committed capture rather than a retyped top ten", () => {
    expect(topPayeeCatalogue().length).toBeGreaterThanOrEqual(5);
    expect(transferRanking()).toHaveLength(10);
    expect(incomeRanking()).toHaveLength(10);
    expect(transferRanking()[0].value).toBeGreaterThan(0);
    expect(incomeRanking()[0].value).toBeGreaterThan(0);
    // Income rows are the committed payee clusters, one per seller unit — never a host listing.
    expect(incomeRanking().map((row) => row.label)).toEqual(PAYEE_CLUSTERS.topClusters.map((row) => row.label));
    expect(incomeRanking().map((row) => row.value)).toEqual(PAYEE_CLUSTERS.topClusters.map((row) => row.incomeUsd));
    // The example/unpayable host is excluded from the transfers ranking, and its cluster is not an income row.
    expect(transferRanking().map((row) => row.host)).not.toContain("api.cleave.fi");
    expect(incomeRanking().map((row) => row.label)).not.toContain("api.cleave.fi");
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
