/**
 * x402stats parity table types (#1546 / R489).
 *
 * The generated artifact mirrors `docs/state/x402stats-parity-2026-12-17.json` from the ops tree (rebuilt there
 * against the corrected 12-16 series row, $596,815 rather than the pre-exclusion $988,248): 26 weekly
 * 30-day points from `https://x402stats.io/api/stats` (read 2026-12-17) joined to the three overlapping weeks
 * of our 7-day `docs/state/market-series.jsonl` captures. This module types the committed bytes and types no
 * figure: the component reads every number and every caution sentence from the generated JSON so the page
 * cannot drift from the artifact.
 *
 * The windows differ (x402stats 30-day vs ours 7-day), the definitions differ (on-chain seller wallets vs
 * listed directory hostnames), and the implied weekly is a scaling (30-day volume × 7/30), not a measured week.
 */
import RAW from "@/lib/x402stats-parity.generated.json";

export interface X402StatsParityPoint {
  date: string;
  windowDays: number;
  sellers: number;
  volumeUsd: number;
  organicSellers: number;
  organicVolumeUsd: number;
  organicActive60d: number | null;
  organicShare: number;
  impliedWeeklyUsd: number;
}

export interface X402StatsParityOverlap {
  x402statsDate: string;
  x402statsRawUsd: number;
  x402statsSellers: number;
  x402statsOrganicUsd: number;
  x402statsOrganicShare: number;
  impliedWeeklyUsd: number;
  ourDate: string;
  ourDateGapDays: number;
  ourCountedUsd: number;
  ourProviders: number;
  ourVsImpliedPct: number;
}

export interface X402StatsParityThreeWeek {
  from: string;
  to: string;
  overlaps: number;
  x402statsRawPct: number | null;
  x402statsOrganicPct: number | null;
  x402statsOrganicShareFrom: number;
  x402statsOrganicShareTo: number;
  x402statsSellersPct: number | null;
  ourCountedPct: number | null;
  ourProvidersPct: number | null;
  levelGapFromPct: number;
  levelGapToPct: number;
  levelGapWideningPp: number;
}

export interface X402StatsParityFullWindow {
  from: string;
  to: string;
  points: number;
  x402statsRawPct: number | null;
  x402statsOrganicPct: number | null;
  x402statsSellersPct: number | null;
  organicShareMin: number;
  organicShareMinDate: string;
  organicShareMax: number;
  organicShareMaxDate: string;
}

export interface X402StatsParityLastWeek {
  lastX402statsDate: string;
  ourLatestDate: string;
  ourLatestCountedUsd: number;
  ourLatestProviders: number;
  ourLatestVsPriorCapturePct: number | null;
  ourDatesAfterLastWeekly: string[];
  snapshotUnchangedFromLastHistory: boolean;
}

export interface X402StatsParityCopy {
  definition: string;
  windowNote: string;
  sellerDefinitionNote: string;
  levelSentence: string;
  directionSentence: string;
  fullWindowSentence: string;
  lastWeekSentence: string;
  provenanceLine: string;
  mustNotBecome: string;
}

export interface X402StatsParityArtifact {
  schema: string;
  row: number;
  source: {
    url: string;
    methodologyUrl: string;
    methodologyVersion: string;
    updatedAt: string;
    readOn: string;
    readAt: string;
    sourceSeriesFile: string;
  };
  window: {
    x402statsDays: number;
    oursDays: number;
    impliedWeeklyFormula: string;
    note: string;
  };
  definition: string;
  snapshot: {
    windowDays: number;
    computedAt: string;
    sellers: number;
    volumeUsd: number;
    organicSellers: number;
    organicVolumeUsd: number;
    organicShare: number;
    medianSellerRevenueUsd: number;
    top10VolumeShare: number;
  };
  history: X402StatsParityPoint[];
  overlaps: X402StatsParityOverlap[];
  threeWeek: X402StatsParityThreeWeek;
  fullWindow: X402StatsParityFullWindow;
  lastWeekOneSided: X402StatsParityLastWeek;
  copy: X402StatsParityCopy;
}

export const X402_STATS_PARITY = RAW as unknown as X402StatsParityArtifact;
