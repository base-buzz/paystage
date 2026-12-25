import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  PayeeLeaderboards,
  RevenueLeaderboard,
  ShareStat,
  VolumeLeaderboard,
} from "@/components/board-site/PayeeLeaderboards";
import { MarketRankings } from "@/components/board-site/MarketRankings";
import {
  PAYEE_MARKET,
  formatCount,
  formatShare,
  formatUsd,
  shortAddress,
} from "@/lib/market-payees";
import {
  LEADERBOARD_CAPTURE_DATE,
  LEADERBOARD_SWEEP_DATE,
  assertSharesCarryUnits,
  leaderboardCaveat,
  otherLeaderSentence,
  revenueLeaderboard,
  shareWithUnit,
  volumeLeaderboard,
} from "@/lib/market-payee-leaderboards";

/**
 * #1133 / R334 — two payee leaderboards, revenue and volume, published separately.
 *
 * The guard covers the four things the row asks for:
 *
 *  1. both rankings re-derive from the committed payee rows (one row per payee), with their own
 *     top-1 and top-10 shares;
 *  2. each heading names its unit, and every share is printed with its unit (a share rendered without
 *     a unit throws — tested both in the formatter and in the rendered markup);
 *  3. each ranking shows the other ranking's leader and that leader's rank;
 *  4. the mapped-subset caveat is on the page, and the two rankings are never blended into a score.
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
  if (!match) throw new Error("leaderboard has no h2 heading");
  return text(match[1]);
}

const revenue = revenueLeaderboard();
const volume = volumeLeaderboard();
const revenueHtml = html(createElement(RevenueLeaderboard));
const volumeHtml = html(createElement(VolumeLeaderboard));
const allHtml = html(createElement(PayeeLeaderboards));

describe("#1133 two payee leaderboards re-derive from the committed rows", () => {
  const payees = PAYEE_MARKET.payees;
  const revenueOrder = [...payees].sort((a, b) => b.incomeUsd - a.incomeUsd || a.address.localeCompare(b.address));
  const volumeOrder = [...payees].sort((a, b) => b.transfers7d - a.transfers7d || a.address.localeCompare(b.address));
  const sum = (rows: typeof payees, key: "incomeUsd" | "transfers7d") =>
    rows.reduce((total, row) => total + row[key], 0);

  it("ranks revenue by income in USD and volume by USDC transfers, one row per payee", () => {
    expect(revenue.rows).toHaveLength(10);
    expect(volume.rows).toHaveLength(10);
    expect(new Set(revenue.rows.map((row) => row.address)).size).toBe(10);
    expect(new Set(volume.rows.map((row) => row.address)).size).toBe(10);
    revenue.rows.forEach((row, index) => {
      expect(row.rank).toBe(index + 1);
      expect(row.address).toBe(revenueOrder[index].address);
      expect(row.value).toBe(revenueOrder[index].incomeUsd);
      expect(row.share).toBeCloseTo(revenueOrder[index].incomeUsd / PAYEE_MARKET.totals.incomeUsd, 9);
    });
    volume.rows.forEach((row, index) => {
      expect(row.rank).toBe(index + 1);
      expect(row.address).toBe(volumeOrder[index].address);
      expect(row.value).toBe(volumeOrder[index].transfers7d);
      expect(row.share).toBeCloseTo(volumeOrder[index].transfers7d / PAYEE_MARKET.totals.transfers7d, 9);
    });
    expect(revenue.leader.address).toBe(revenueOrder[0].address);
    expect(volume.leader.address).toBe(volumeOrder[0].address);
  });

  it("prints each ranking's own top-1 and top-10 share, re-derived from the rows", () => {
    const expectedRevenueTop1 = revenueOrder[0].incomeUsd / PAYEE_MARKET.totals.incomeUsd;
    const expectedRevenueTop10 = sum(revenueOrder.slice(0, 10), "incomeUsd") / PAYEE_MARKET.totals.incomeUsd;
    const expectedVolumeTop1 = volumeOrder[0].transfers7d / PAYEE_MARKET.totals.transfers7d;
    const expectedVolumeTop10 = sum(volumeOrder.slice(0, 10), "transfers7d") / PAYEE_MARKET.totals.transfers7d;

    expect(revenue.top1Share).toBeCloseTo(expectedRevenueTop1, 9);
    expect(revenue.top10Share).toBeCloseTo(expectedRevenueTop10, 9);
    expect(volume.top1Share).toBeCloseTo(expectedVolumeTop1, 9);
    expect(volume.top10Share).toBeCloseTo(expectedVolumeTop10, 9);
    expect(sum(payees, "incomeUsd")).toBeCloseTo(revenue.total, 2);
    expect(sum(payees, "transfers7d")).toBe(volume.total);

    expect(revenueHtml).toContain(shareWithUnit(expectedRevenueTop1, revenue.shareUnit));
    expect(revenueHtml).toContain(shareWithUnit(expectedRevenueTop10, revenue.shareUnit));
    expect(volumeHtml).toContain(shareWithUnit(expectedVolumeTop1, volume.shareUnit));
    expect(volumeHtml).toContain(shareWithUnit(expectedVolumeTop10, volume.shareUnit));
  });

  it("shows where the other ranking's leader sits, with that leader's rank", () => {
    const volumeLeaderInRevenue = revenueOrder.findIndex((row) => row.address === volumeOrder[0].address) + 1;
    const revenueLeaderInVolume = volumeOrder.findIndex((row) => row.address === revenueOrder[0].address) + 1;

    expect(revenue.otherLeader.dimension).toBe("volume");
    expect(revenue.otherLeader.address).toBe(volumeOrder[0].address);
    expect(revenue.otherLeader.rank).toBe(volumeLeaderInRevenue);
    expect(volume.otherLeader.dimension).toBe("revenue");
    expect(volume.otherLeader.address).toBe(revenueOrder[0].address);
    expect(volume.otherLeader.rank).toBe(revenueLeaderInVolume);

    const revenueText = text(revenueHtml);
    const volumeText = text(volumeHtml);
    expect(revenueText).toContain(shortAddress(volumeOrder[0].address));
    expect(revenueText).toContain(`#${formatCount(volumeLeaderInRevenue)}`);
    expect(revenueText).toContain(otherLeaderSentence(revenue));
    expect(volumeText).toContain(shortAddress(revenueOrder[0].address));
    expect(volumeText).toContain(`#${formatCount(revenueLeaderInVolume)}`);
    expect(volumeText).toContain(otherLeaderSentence(volume));
  });
});

describe("#1133 each heading and share names its unit", () => {
  it("puts revenue and USD in the revenue heading, volume and transfers in the volume heading", () => {
    expect(heading(revenueHtml)).toMatch(/revenue/i);
    expect(heading(revenueHtml)).toMatch(/USD|dollar/i);
    expect(heading(revenueHtml)).not.toMatch(/volume|transfers/i);
    expect(heading(volumeHtml)).toMatch(/volume/i);
    expect(heading(volumeHtml)).toMatch(/transfers/i);
    expect(heading(volumeHtml)).not.toMatch(/revenue/i);
    expect(heading(revenueHtml)).toBe(revenue.heading);
    expect(heading(volumeHtml)).toBe(volume.heading);
  });

  it("prints every share with its unit, in the formatter and in the rendered markup", () => {
    expect(shareWithUnit(0.528, "revenue (USD)")).toBe("52.80% of revenue (USD)");
    expect(shareWithUnit(0.904, "volume (transfers)")).toBe("90.40% of volume (transfers)");

    expect(revenueHtml).toContain(`${formatShare(revenue.top1Share)} of revenue (USD)`);
    expect(revenueHtml).toContain(`${formatShare(revenue.top10Share)} of revenue (USD)`);
    expect(volumeHtml).toContain(`${formatShare(volume.top1Share)} of volume (transfers)`);
    expect(volumeHtml).toContain(`${formatShare(volume.top10Share)} of volume (transfers)`);

    assertSharesCarryUnits(revenueHtml, [revenue.shareUnit]);
    assertSharesCarryUnits(volumeHtml, [volume.shareUnit]);
    assertSharesCarryUnits(allHtml);
  });

  it("fails when a share is rendered without its unit", () => {
    expect(() => shareWithUnit(0.528, "")).toThrow(/without its unit/i);
    expect(() => shareWithUnit(0.528, "   ")).toThrow(/without its unit/i);
    expect(() =>
      renderToStaticMarkup(createElement(ShareStat, { label: "Top-1 payee", share: 0.528, unit: "", cut: 1 })),
    ).toThrow(/without its unit/i);
    expect(() => assertSharesCarryUnits("<p>Top-1 payee: 52.8%</p>", ["revenue (USD)"])).toThrow(
      /without its unit/i,
    );
    expect(() => assertSharesCarryUnits("<p>Top-10 payees: 96.8%</p>", ["volume (transfers)"])).toThrow(
      /without its unit/i,
    );
  });
});

describe("#1133 the leaderboards are published on the board with the caveat and no blended score", () => {
  it("renders inside the 402board market rankings without changing the three host rankings", () => {
    const marketHtml = html(createElement(MarketRankings));
    expect(marketHtml).toContain('data-market-rankings');
    expect(marketHtml).toContain('data-payee-leaderboards');
    expect(marketHtml).toContain('data-payee-leaderboard="revenue"');
    expect(marketHtml).toContain('data-payee-leaderboard="volume"');
    expect((marketHtml.match(/data-ranking="/g) ?? []).length).toBe(3);
  });

  it("prints the mapped-subset caveat and says the rankings are never blended", () => {
    const caveat = leaderboardCaveat();
    expect(caveat).toContain(LEADERBOARD_SWEEP_DATE);
    expect(caveat).toContain(LEADERBOARD_CAPTURE_DATE);
    expect(caveat).toContain(formatCount(PAYEE_MARKET.join.joinedHosts));
    expect(caveat).toContain(formatCount(PAYEE_MARKET.join.sweptHosts));
    expect(caveat).toContain("mapped subset");
    expect(caveat).toContain("not of the whole market");
    expect(caveat).toContain("blended score");
    expect(allHtml).toContain(caveat);
    expect(allHtml).not.toMatch(/composite score/i);
    // The two tables are distinct: neither ranking's value total is printed as a combined figure.
    expect(allHtml).toContain(`data-leaderboard-table="revenue"`);
    expect(allHtml).toContain(`data-leaderboard-table="volume"`);
    expect(revenueHtml).toContain(formatUsd(revenue.leader.value));
    expect(volumeHtml).toContain(formatCount(volume.leader.value));
  });
});
