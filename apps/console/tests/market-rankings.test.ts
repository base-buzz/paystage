import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  IncomeRanking,
  MarketRankings,
  PayeeLeaderboards,
  TransfersRanking,
} from "@/components/board-site/MarketRankings";
import { SellerCountCatalogue } from "@/components/board-site/SellerCountCatalogue";
import { MARKET, marketTabLabel } from "@/lib/listings";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import {
  PAYABLE_INCOME,
  RANKING_CAPTURE_DATE,
  RANKING_POPULATION,
  incomeRanking,
  transferRanking,
} from "@/lib/market-rankings";
import {
  PAYEE_MARKET,
  formatShare,
  leaderboardCaption,
  mappedSubsetCaveat,
  shareWithUnit,
  shortAddress,
} from "@/lib/market-payees";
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
    expect(heading(incomeHtml)).toBe("Ranked by income (payable only)");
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
    expect(value).toContain(`${formatCount(RANKING_POPULATION.payableProviders)} payable providers`);
    expect(value).toContain(`$${formatCount(PAYABLE_INCOME.countedUsd)}`);
    expect(value).toContain(`$${PAYABLE_INCOME.ceilingUsd?.toFixed(2)}`);
    expect(value).toContain(RANKING_CAPTURE_DATE);
    expect(value).toContain("host listing");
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
 * #1133 — two payee leaderboards: revenue in USD income and volume in reported transfers · relative index, never one score.
 *
 * The guard that matters is the last one: every percentage the two boards render must carry its unit. A
 * reader seeing 96.8% will otherwise read it as the other measure, so the test scans the rendered share
 * text and fails on a bare percentage; the negative fixture proves the scan itself can fail.
 */
const payeeLeaderboardsHtml = html(createElement(PayeeLeaderboards));
const payeeRevenueHtml = html(createElement(PayeeLeaderboards)).match(/data-payee-ranking="revenue"[\s\S]*?<\/section>/)?.[0] ?? "";
const payeeVolumeHtml =
  html(createElement(PayeeLeaderboards)).match(/data-payee-ranking="volume"[\s\S]*?<\/section>/)?.[0] ?? "";

/** Every `NN.NN%` in the rendered copy must be followed by the board's unit within one clause. */
function sharesWithoutUnit(fragment: string, units: string[]): string[] {
  const value = text(fragment);
  const bare: string[] = [];
  for (const match of value.matchAll(/\d+(?:\.\d+)?%/g)) {
    const start = (match.index ?? 0) + match[0].length;
    const tail = value.slice(start, start + 60);
    if (!units.some((unit) => tail.includes(unit))) bare.push(match[0]);
  }
  return bare;
}

describe("#1133 the two payee leaderboards name revenue and volume, and each unit", () => {
  it("prints both headings with their units", () => {
    expect(payeeRevenueHtml).not.toBe("");
    expect(payeeVolumeHtml).not.toBe("");
    expect(heading(payeeRevenueHtml)).toBe("Ranked by revenue (USD income, 7-day)");
    expect(heading(payeeVolumeHtml)).toBe("Ranked by volume (reported transfers · relative index, 7-day)");
    expect(payeeLeaderboardsHtml).toContain('data-payee-ranking="revenue"');
    expect(payeeLeaderboardsHtml).toContain('data-payee-ranking="volume"');
  });

  it("prints each board's own top-1 and top-10 share with its unit attached", () => {
    const revenue = PAYEE_MARKET.leaderboards.revenue;
    const volume = PAYEE_MARKET.leaderboards.volume;
    expect(caption(payeeRevenueHtml)).toContain("USD income");
    expect(caption(payeeVolumeHtml)).toContain("reported transfers · relative index");
    const revenueText = text(payeeRevenueHtml);
    const volumeText = text(payeeVolumeHtml);
    expect(revenueText).toContain(`${formatShare(revenue.top1Share)} of USD income`);
    expect(revenueText).toContain(`${formatShare(revenue.top10Share)} of USD income`);
    expect(volumeText).toContain(`${formatShare(volume.top1Share)} of reported transfers · relative index`);
    expect(volumeText).toContain(`${formatShare(volume.top10Share)} of reported transfers · relative index`);
  });

  it("shows the other ranking's leader and that leader's rank on each board", () => {
    const revenue = PAYEE_MARKET.leaderboards.revenue;
    const volume = PAYEE_MARKET.leaderboards.volume;
    const revenueText = text(payeeRevenueHtml);
    const volumeText = text(payeeVolumeHtml);
    // Revenue board names the volume leader and the rank it holds by revenue.
    expect(revenueText).toContain(
      `The largest payee by volume (reported transfers · relative index) — ${shortAddress(volume.leader.address)} — ranks #${revenue.otherLeader.rank} by revenue (USD income).`,
    );
    // Volume board names the revenue leader and the rank it holds by volume.
    expect(volumeText).toContain(
      `The largest payee by revenue (USD income) — ${shortAddress(revenue.leader.address)} — ranks #${volume.otherLeader.rank} by volume (reported transfers · relative index).`,
    );
    expect(revenue.otherLeader.address).toBe(volume.leader.address);
    expect(volume.otherLeader.address).toBe(revenue.leader.address);
  });

  it("carries the mapped-subset caveat and the population and dates", () => {
    const textValue = text(payeeLeaderboardsHtml);
    expect(textValue).toContain(mappedSubsetCaveat());
    expect(textValue).toContain("mapped subset");
    expect(textValue).toContain(PAYEE_MARKET.sources.payeeSweep.sweepDate ?? "");
    expect(textValue).toContain(PAYEE_MARKET.sources.volume.captureAt ?? "");
    expect(textValue).toContain(leaderboardCaption(PAYEE_MARKET.leaderboards.revenue));
    expect(textValue).toContain(leaderboardCaption(PAYEE_MARKET.leaderboards.volume));
  });

  it("keeps the two boards separate — no blended score", () => {
    // Two boards, each a table of its own measure; no composite column or combined ranking exists.
    expect(payeeLeaderboardsHtml).not.toMatch(/blended score of|composite score|combined score/i);
    expect((payeeLeaderboardsHtml.match(/data-payee-ranking-table=/g) ?? []).length).toBe(2);
    expect((payeeLeaderboardsHtml.match(/data-payee-ranking="/g) ?? []).length).toBe(2);
  });

  it("fails when a share is rendered without its unit", () => {
    // The real boards pass the scan ...
    expect(sharesWithoutUnit(payeeRevenueHtml, ["USD income"])).toEqual([]);
    expect(sharesWithoutUnit(payeeVolumeHtml, ["reported transfers · relative index"])).toEqual([]);
    // ... and a bare percentage fails it, so removing the unit from the copy trips this guard.
    expect(sharesWithoutUnit("<p>Top 1 payee holds 65.98%</p>", ["USD income"])).toEqual(["65.98%"]);
    expect(sharesWithoutUnit("<p>Top 1 payee holds 61.62% of USD income</p>", ["reported transfers · relative index"])).toEqual(["61.62%"]);
    // The helper refuses an empty unit rather than printing a share bare.
    expect(() => shareWithUnit(0.5, "   ")).toThrow(/must be rendered with its unit/);
  });
});
