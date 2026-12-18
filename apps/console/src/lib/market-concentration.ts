/**
 * **Two concentration percentages, two denominators (#1511).**
 *
 * Our `/lab` top-10 share and x402stats' `top10VolumeShare` are both "top-10 share" and both round to a
 * percentage in the 60–90% range, which is exactly how they get read as one measure. They are not one measure:
 *
 *   - ours is the top 10 **providers**' share of the **7-day** `transfers7d` summed across **5,801 providers**
 *     in the 2026-12-16 observatory capture — a share of provider transfers, not of wallets and not of calls;
 *   - x402stats' is the top 10 **unnamed wallets'** share of **30-day reported volume** across **12,594 seller
 *     wallets** (2026-12-16 snapshot, methodology 2026-07-01.v1). Its own filter also publishes the organic pair:
 *     reported $2,114,080 → organic $1,573,965.
 *
 * The organic-seller series is kept beside the volume total because the two move in opposite directions:
 * organic sellers fell from 173 (2026-07-01) to 81 (2026-12-14 weekly point, 2026-12-16 snapshot), while
 * organic volume rose from $432,169 to $1,573,965. A rising volume line that hides the falling seller count
 * is not breadth.
 *
 * The snapshot is committed bytes in two generated files; this module is pure — no network, no clock, no React.
 */

import MARKET_JSON from "@/lib/market-concentration.generated.json";
import X402_JSON from "@/lib/x402stats-concentration.generated.json";

export interface MarketConcentrationSnapshot {
  schema: string;
  at: string;
  window: string;
  source: string;
  sourceFile: string;
  providers: number;
  withTransfer: number;
  transfers7d: number;
  top10Share: number;
  definition: string;
  deeperNote: string;
}

export interface OrganicSellerPoint {
  date: string;
  organicSellers: number;
  organicVolumeUsd?: number;
  reportedVolumeUsd?: number;
}

export interface OrganicSellerTrend {
  points: OrganicSellerPoint[];
  first: OrganicSellerPoint | null;
  latest: OrganicSellerPoint | null;
  delta: number | null;
  direction: "falling" | "rising" | "flat" | "unavailable";
  span: string | null;
}

export interface X402StatsConcentrationSnapshot {
  schema: string;
  source: string;
  methodologyUrl: string;
  methodologyVersion: string;
  computedAt: string;
  readOn: string;
  windowDays: number;
  reported: { volumeUsd: number; sellers: number };
  organic: { volumeUsd: number; shareOfReported: number; sellers: number; definition: string };
  medianSellerRevenueUsd: number;
  top10VolumeShare: number;
  top10WalletsPublished: boolean;
  top10WalletsNote: string;
  apiQuote: string;
  top10SiteLabel: string;
  top10SiteLabelNote: string;
  weekly: OrganicSellerPoint[];
  historyThrough: string;
  monthlyReports: { month: string; organicSellers: number; url: string; headline: string }[];
}

export const MARKET_CONCENTRATION = MARKET_JSON as MarketConcentrationSnapshot;
export const X402STATS_CONCENTRATION = X402_JSON as X402StatsConcentrationSnapshot;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Summarise an organic-seller series by the **count**, not by the volume beside it.
 *
 * A fixture with falling sellers and rising volume must report `direction: "falling"` — the defect this
 * prevents is a label that follows the volume rise and calls the market broader. The input is sorted by
 * date on a copy, so a caller cannot get a delta from array order alone; an empty series is `unavailable`,
 * never a zero.
 */
export function summarizeOrganicSellers(rows: readonly OrganicSellerPoint[]): OrganicSellerTrend {
  const points = rows
    .filter((row) => ISO_DATE.test(row.date) && Number.isFinite(row.organicSellers))
    .map((row) => ({ ...row }))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (points.length === 0) {
    return { points: [], first: null, latest: null, delta: null, direction: "unavailable", span: null };
  }
  const first = points[0];
  const latest = points[points.length - 1];
  const delta = latest.organicSellers - first.organicSellers;
  return {
    points,
    first,
    latest,
    delta,
    direction: delta < 0 ? "falling" : delta > 0 ? "rising" : "flat",
    span: points.length === 1 ? first.date : `${first.date} → ${latest.date}`,
  };
}

export const ORGANIC_SELLER_TREND: OrganicSellerTrend = summarizeOrganicSellers(X402STATS_CONCENTRATION.weekly);

export interface OrganicVolumeTrend {
  firstUsd: number;
  latestUsd: number;
  multiple: number;
  direction: "falling" | "rising" | "flat" | "unavailable";
}

/** Organic volume over the same weekly record, so the count can be read beside the dollars. */
export function summarizeOrganicVolume(rows: readonly OrganicSellerPoint[]): OrganicVolumeTrend {
  const points = summarizeOrganicSellers(rows).points.filter((row) => typeof row.organicVolumeUsd === "number");
  if (points.length < 2) {
    return { firstUsd: points[0]?.organicVolumeUsd ?? 0, latestUsd: points[0]?.organicVolumeUsd ?? 0, multiple: 1, direction: "unavailable" };
  }
  const firstUsd = points[0].organicVolumeUsd as number;
  const latestUsd = points[points.length - 1].organicVolumeUsd as number;
  const multiple = firstUsd === 0 ? 0 : latestUsd / firstUsd;
  return {
    firstUsd,
    latestUsd,
    multiple,
    direction: latestUsd < firstUsd ? "falling" : latestUsd > firstUsd ? "rising" : "flat",
  };
}

export const ORGANIC_VOLUME_TREND = summarizeOrganicVolume(X402STATS_CONCENTRATION.weekly);

export function formatShare(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatUsd(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

/** The provenance line the /lab block prints beneath the x402stats figures. */
export function x402statsProvenanceLine(): string {
  const s = X402STATS_CONCENTRATION;
  return (
    `x402stats snapshot computed ${s.computedAt} (read ${s.readOn}) from ${s.source}, ` +
    `methodology ${s.methodologyVersion} (${s.methodologyUrl}). The ten wallets are not published: ` +
    `${s.top10WalletsNote.replace(/^The ten wallets are not published: /, "")}`
  );
}

/** The sentence that keeps the two percentages from being read as one measure. */
export function concentrationDenominatorSentence(): string {
  const own = MARKET_CONCENTRATION;
  const x = X402STATS_CONCENTRATION;
  return (
    `Ours is a share of provider transfers over ${own.window} across ${formatCount(own.providers)} providers; ` +
    `x402stats' is a share of reported seller-wallet volume over ${x.windowDays} days across ${formatCount(x.reported.sellers)} sellers. ` +
    `Different windows, different populations, different denominators — these are two measurements, not one trend.`
  );
}
