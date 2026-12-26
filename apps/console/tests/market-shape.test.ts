import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketShapeCurve } from "@/components/board-site/MarketShapeCurve";
import {
  SHAPE,
  excludedOutlierLabel,
  latestShape,
  shapeSentence,
  shapeThresholds,
  sparklinePoints,
  thresholdLabelUsd,
} from "@/lib/market-shape";

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1178 the market shape curve", () => {
  it("carries the five weekly thresholds and the named outlier in the committed series", () => {
    const latest = latestShape();
    expect(latest).not.toBeNull();
    expect(shapeThresholds()).toEqual([0.14, 1, 10, 100, 1000]);
    expect(shapeThresholds().map(thresholdLabelUsd)).toEqual(["$0.14", "$1", "$10", "$100", "$1,000"]);
    expect(latest!.population.excluded.length).toBeGreaterThan(0);
    expect(excludedOutlierLabel(latest!)).toContain("api.cleave.fi");
    expect(latest!.capture.used.at).toBe(latest!.at);
    for (const threshold of shapeThresholds()) {
      const entry = latest!.thresholds.find((item) => item.thresholdUsd === threshold);
      expect(entry, `threshold ${threshold}`).toBeDefined();
      expect(Number.isInteger(entry!.sellers)).toBe(true);
      expect(entry!.sellers).toBeLessThanOrEqual(latest!.population.sellers);
    }
    // The shape is monotone: clearing a higher bar can never count more sellers.
    for (let index = 1; index < latest!.thresholds.length; index += 1) {
      expect(latest!.thresholds[index].sellers).toBeLessThanOrEqual(latest!.thresholds[index - 1].sellers);
    }
  });

  it("formats the required sentence from the committed row, not from typed numbers", () => {
    const latest = latestShape()!;
    for (const threshold of shapeThresholds()) {
      const entry = latest.thresholds.find((item) => item.thresholdUsd === threshold)!;
      const sentence = shapeSentence(latest, threshold);
      expect(sentence).toMatch(/^of [\d,]+ sellers, [\d,]+ clear \$[\d,.]+ per week$/);
      expect(sentence).toContain(
        `of ${latest.population.sellers.toLocaleString("en-US")} sellers, ${entry.sellers.toLocaleString("en-US")} clear ${thresholdLabelUsd(threshold)} per week`,
      );
    }
  });

  it("draws a sparkline from a single point and keeps a flat series on the midline", () => {
    expect(sparklinePoints([5])).toBe("90.00,24.00");
    expect(sparklinePoints([5, 5, 5])).toBe("4.00,24.00 90.00,24.00 176.00,24.00");
    const rising = sparklinePoints([1, 2, 3]);
    const coords = rising.split(" ").map((point) => point.split(",").map(Number));
    expect(coords[0][1]).toBeGreaterThan(coords[2][1]); // SVG y falls as the count rises
  });

  it("renders five sparklines and the capture date, outlier and sentence on the board", () => {
    const latest = latestShape()!;
    const html = renderToStaticMarkup(createElement(MarketShapeCurve));
    const text = textOf(html);

    expect(html.match(/data-sparkline="/g)?.length).toBe(5);
    for (const threshold of shapeThresholds()) {
      expect(html).toContain(`data-sparkline="${threshold}"`);
      expect(html).toContain(`data-shape-threshold="${threshold}"`);
      expect(text).toContain(shapeSentence(latest, threshold));
    }
    expect(text).toContain(latest.at);
    expect(text).toContain("api.cleave.fi");
    expect(text).toContain("capture");
    expect(text).toContain("x402 is early");
    expect(text).toMatch(/not a forecast|never a forecast/);
    // #1791: a host listing's income is the payee's income, repeated on each host sharing the payee.
    expect(html).toContain("data-income-repeat-sentence");
    expect(text).toContain("the payee's income");
    expect(text).toContain("Income is the payee's total, repeated on each of its hosts");
    expect(SHAPE.series.length).toBeGreaterThan(1);
  });
});
