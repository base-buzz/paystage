/**
 * Read-side model for the market's shape curve (#1178).
 *
 * `scripts/gen-market-shape.mjs` writes the committed series from the observatory captures and the
 * market-series row; every number on the board is read from that committed file. This module types
 * the bytes and formats them, so the page cannot invent a threshold count or a sentence.
 *
 * The series is one row per capture date; each row measures the trailing 7-day window named by that
 * capture and excludes the named outlier from both the numerator and the population. The series is
 * append-only (`market-shape.generated.jsonl`), so a later reader can see whether the shape moved.
 */

import SERIES_JSON from "@/lib/market-shape.generated.json";

export type ShapeThreshold = {
  thresholdUsd: number;
  sellers: number;
  share: number | null;
};

export type ShapeExcludedProvider = {
  host: string;
  income7dUsd: number;
  reason: string;
};

export type ShapeCapture = {
  used: {
    at: string;
    file: string;
    sha256: string;
    rows: number;
  };
};

export type ShapeRow = {
  schema: string;
  at: string;
  week: string | null;
  window: { label: string; endsAt: string };
  source: string | null;
  capture: ShapeCapture;
  population: {
    sellers: number;
    providers: number;
    unreadableIncome: number;
    excluded: ShapeExcludedProvider[];
  };
  market: {
    at: string | null;
    income7dCounted: number | null;
    providers: number | null;
    withTransfer: number | null;
  };
  thresholds: ShapeThreshold[];
};

export type ShapeProjection = {
  schema: string;
  generatedAt: string;
  source: {
    marketSeries: string;
    observatory: string;
    captureDir: string;
    note: string;
  };
  thresholds: number[];
  seriesFile: string;
  series: ShapeRow[];
  latest: ShapeRow | null;
  gaps: Array<{ at: string; reason: string }>;
};

export const SHAPE = SERIES_JSON as unknown as ShapeProjection;

/** Ascending captures (the committed JSONL is already sorted; sorting here protects a caller's order). */
export function shapeSeries(): ShapeRow[] {
  return [...SHAPE.series].sort((a, b) => a.at.localeCompare(b.at));
}

export function latestShape(): ShapeRow | null {
  const rows = shapeSeries();
  return rows.length > 0 ? rows[rows.length - 1] : null;
}

/** The five thresholds the board draws, in ascending order. */
export function shapeThresholds(): number[] {
  return [...SHAPE.thresholds];
}

/** The USD label the board prints for a threshold (`$0.14`, `$1`, ..., `$1,000`). */
export function thresholdLabelUsd(value: number): string {
  if (value < 1) return `$${value.toFixed(2)}`;
  return `$${value.toLocaleString("en-US")}`;
}

/** The count of sellers at or above one threshold on one capture row. */
export function thresholdCount(row: ShapeRow, thresholdUsd: number): number {
  const entry = row.thresholds.find((item) => item.thresholdUsd === thresholdUsd);
  if (!entry) throw new Error(`shape row ${row.at} carries no threshold ${thresholdUsd}`);
  return entry.sellers;
}

/**
 * The sentence the board prints beside each sparkline, exactly:
 * `of N sellers, M clear $X per week`.
 */
export function shapeSentence(row: ShapeRow, thresholdUsd: number): string {
  const sellers = row.population.sellers.toLocaleString("en-US");
  const count = thresholdCount(row, thresholdUsd).toLocaleString("en-US");
  return `of ${sellers} sellers, ${count} clear ${thresholdLabelUsd(thresholdUsd)} per week`;
}

/** One threshold's history, oldest first, for its sparkline. */
export function thresholdHistory(thresholdUsd: number): Array<{ at: string; sellers: number }> {
  return shapeSeries().map((row) => ({ at: row.at, sellers: thresholdCount(row, thresholdUsd) }));
}

/**
 * SVG polyline points for a sparkline. A flat series sits at the vertical midline and a single point
 * sits at the centre; there is no interpolation across missing captures because the series carries
 * only dates it measured.
 */
export function sparklinePoints(values: number[], width = 180, height = 48, padding = 4): string {
  if (values.length === 0) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const innerWidth = Math.max(0, width - padding * 2);
  const innerHeight = Math.max(0, height - padding * 2);
  return values
    .map((value, index) => {
      const x = values.length === 1 ? width / 2 : padding + (index * innerWidth) / (values.length - 1);
      const y = span === 0 ? height / 2 : height - padding - ((value - min) / span) * innerHeight;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

/** The named outlier(s) for one row, as a comma-separated list a reader can check. */
export function excludedOutlierLabel(row: ShapeRow): string {
  return row.population.excluded.map((provider) => provider.host).join(", ");
}
