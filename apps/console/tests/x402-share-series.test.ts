import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SERIES_JSON from "@/lib/x402-share-series.generated.json";
import { X402ShareSeries } from "@/components/X402ShareSeries";
import {
  SERIES_MAP_SIZE,
  SERIES_MIN_POINTS,
  WEEKLY_SHARE_SLOT,
  X402_SHARE_SERIES_SCHEMA,
  containsGrowthLanguage,
  describeShareMove,
  formatCount,
  latestShareMove,
  pointFraction,
  readX402ShareSeries,
  seriesReadiness,
  type ShareSeries,
  type ShareSeriesPoint,
} from "@/lib/x402-share-series";

function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

const committed = (): ShareSeries => readX402ShareSeries(structuredClone(SERIES_JSON));

function syntheticMove(options: { x402From: number; x402To: number; allFrom: number; allTo: number }): ShareSeries {
  const series = committed();
  const base = series.points[series.points.length - 1]!;
  const make = (week: string, from: string, to: string, x402Count: number, allUsdcCount: number): ShareSeriesPoint => ({
    ...structuredClone(base),
    week,
    window: { from, to },
    x402Count,
    allUsdcCount,
    shareByCount: x402Count / allUsdcCount,
    shareByValue: 0.00001,
    value: { x402Usd: 100, allUsdcUsd: 10_000_000 },
    countInterval: [0, 1],
    valueInterval: [0, 1],
  });
  series.points = [
    make("2026-12-09", "2026-12-09T02:00:00.000Z", "2026-12-09T03:00:00.000Z", options.x402From, options.allFrom),
    make("2026-12-16", "2026-12-16T02:00:00.000Z", "2026-12-16T03:00:00.000Z", options.x402To, options.allTo),
  ];
  return series;
}

describe("the committed weekly series (#1367)", () => {
  it("holds at least four weekly points at the same fixed weekday and hour under the 826-payee map", () => {
    const series = committed();
    expect(series.schema).toBe(X402_SHARE_SERIES_SCHEMA);
    expect(series.points.length).toBeGreaterThanOrEqual(SERIES_MIN_POINTS);
    expect(series.map.knownPayees).toBe(SERIES_MAP_SIZE);
    expect(series.map.floor).toBe(true);
    expect(series.slot.weekdayUtc).toBe(WEEKLY_SHARE_SLOT.weekdayUtc);
    expect(series.slot.hourUtc).toBe(WEEKLY_SHARE_SLOT.hourUtc);
    for (const point of series.points) {
      expect(point.mapSize).toBe(SERIES_MAP_SIZE);
      const from = new Date(point.window.from);
      expect(from.getUTCDay()).toBe(WEEKLY_SHARE_SLOT.weekdayUtc);
      expect(from.getUTCHours()).toBe(WEEKLY_SHARE_SLOT.hourUtc);
      expect(from.getUTCMinutes()).toBe(0);
      expect(Date.parse(point.window.to) - Date.parse(point.window.from)).toBe(WEEKLY_SHARE_SLOT.durationMinutes * 60_000);
      expect(point.partial).toBe(false);
      expect(point.failedChunks).toBe(0);
    }
    for (let i = 1; i < series.points.length; i += 1) {
      const gapDays =
        (Date.parse(series.points[i]!.window.from) - Date.parse(series.points[i - 1]!.window.from)) / 86_400_000;
      expect(gapDays).toBe(7);
    }
    expect(seriesReadiness(series).ready).toBe(true);
  });

  it("prints each point's fraction from its own counts and sums, not a bare share", () => {
    const series = committed();
    for (const point of series.points) {
      const count = pointFraction(point, "count");
      expect(count.text).toBe(`${formatCount(point.x402Count)} of ${formatCount(point.allUsdcCount)}`);
      expect(count.numeratorText).toBe(formatCount(point.x402Count));
      expect(count.denominatorText).toBe(formatCount(point.allUsdcCount));
      const value = pointFraction(point, "value");
      expect(value.text).toBe(
        `$${point.value.x402Usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} of $${point.value.allUsdcUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      );
    }
  });

  it("does not promise a ready series before four points exist", () => {
    const series = committed();
    series.points = series.points.slice(0, 3);
    const readiness = seriesReadiness(series);
    expect(readiness.ready).toBe(false);
    expect(readiness.text).toContain("3 of 4");
  });
});

describe("series validation refuses a point the page cannot explain", () => {
  it("rejects a mixed-map point", () => {
    const series = committed();
    series.points[0]!.mapSize = 805;
    expect(() => readX402ShareSeries(series)).toThrow(/map size 805 does not match/);
  });

  it("rejects a point whose share does not re-derive from its counts", () => {
    const series = committed();
    series.points[0]!.shareByCount = 0.5;
    expect(() => readX402ShareSeries(series)).toThrow(/count share does not re-derive/);
  });

  it("rejects a point outside the fixed slot", () => {
    const series = committed();
    series.points[0]!.window.from = "2026-11-25T03:00:00.000Z";
    series.points[0]!.window.to = "2026-11-25T04:00:00.000Z";
    series.points[0]!.week = "2026-11-25";
    expect(() => readX402ShareSeries(series)).toThrow(/does not start on Wednesday|does not start at 02:00/);
  });

  it("rejects duplicate weeks and non-weekly gaps", () => {
    const series = committed();
    series.points[1] = structuredClone(series.points[0]!);
    expect(() => readX402ShareSeries(series)).toThrow(/duplicate week/);
  });
});

describe("a share move is not read as growth unless the x402 count rose", () => {
  it("names the denominator when the share is higher but the x402 count is not", () => {
    const series = syntheticMove({ x402From: 7000, x402To: 6900, allFrom: 200000, allTo: 150000 });
    const move = latestShareMove(series)!;
    expect(move.shareDirection).toBe("up");
    expect(move.x402CountDirection).toBe("fell");
    expect(move.countRose).toBe(false);
    expect(move.growthLanguageAllowed).toBe(false);
    expect(move.sentence).toContain("6,900 of 150,000");
    expect(move.sentence).toContain("7,000 of 200,000");
    expect(move.sentence).toContain("denominator");
    expect(containsGrowthLanguage(move.sentence)).toBe(false);
    expect(move.sentence).not.toMatch(/\b(?:grow|grows|grew|grown|growing|growth|rising|rose)\b/i);
  });

  it("treats a flat x402 count as not rising even when the share is higher", () => {
    const series = syntheticMove({ x402From: 7000, x402To: 7000, allFrom: 200000, allTo: 150000 });
    const move = latestShareMove(series)!;
    expect(move.countRose).toBe(false);
    expect(move.growthLanguageAllowed).toBe(false);
    expect(move.sentence).toContain("was flat");
    expect(containsGrowthLanguage(move.sentence)).toBe(false);
  });

  it("allows growth language only when the x402 count itself rose", () => {
    const series = syntheticMove({ x402From: 7000, x402To: 7500, allFrom: 200000, allTo: 190000 });
    const move = latestShareMove(series)!;
    expect(move.shareDirection).toBe("up");
    expect(move.countRose).toBe(true);
    expect(move.growthLanguageAllowed).toBe(true);
    expect(move.sentence).toContain("rose from 7,000 to 7,500");
  });

  it("renders no growth wording for a higher share when the count fell", () => {
    const series = syntheticMove({ x402From: 7000, x402To: 6900, allFrom: 200000, allTo: 150000 });
    const markup = renderToStaticMarkup(createElement(X402ShareSeries, { series }));
    expect(markup).toContain('data-x402-share-series-move="count-not-up"');
    const text = plainText(markup);
    expect(text).toContain("6,900 of 150,000");
    expect(text).toContain("7,000 of 200,000");
    expect(text).not.toMatch(/\b(?:grow|grows|grew|grown|growing|growth|rising|rose)\b/i);
  });
});

describe("rendered weekly block", () => {
  it("shows the count and denominator beside each share, the fixed slot and the 826 map", () => {
    const series = committed();
    const markup = renderToStaticMarkup(createElement(X402ShareSeries));
    expect(markup).toContain('data-x402-share-series="true"');
    expect(markup).toContain('data-x402-series-readiness="ready"');
    expect(markup).toContain(WEEKLY_SHARE_SLOT.label);
    expect(markup).toContain("826-payee map");
    expect(markup).toContain("floor");
    const pointMarkers = markup.match(/data-x402-series-point="/g) ?? [];
    expect(pointMarkers).toHaveLength(series.points.length);
    for (const point of series.points) {
      expect(markup).toContain(`data-x402-series-point="${point.week}"`);
      const count = pointFraction(point, "count");
      expect(markup).toContain(count.text);
      expect(markup).toContain(count.percent);
      expect(markup).toContain(pointFraction(point, "value").text);
      expect(markup).toContain(formatCount(point.blockRange.from));
    }
    const text = plainText(markup);
    expect(text).toContain("x402-known payTo transfers out of all USDC transfers on Base");
    expect(text).toContain("x402 count");
    expect(text).toContain("all Base USDC transfers");
  });

  it("renders the latest movement from the artefact, never a typed claim", () => {
    const series = committed();
    const move = latestShareMove(series)!;
    const markup = renderToStaticMarkup(createElement(X402ShareSeries));
    const text = plainText(markup);
    expect(text).toContain(move.sentence);
    expect(markup).toContain(`data-x402-share-series-move="${move.countRose ? "count-up" : "count-not-up"}"`);
  });
});
