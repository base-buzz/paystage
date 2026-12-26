import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarketTrendPanel } from "@/components/board-site/MarketTrendPanel";
import MARKET_TREND from "@/lib/market-trend.generated.json";
import fixture from "./fixtures/market-trend-series.json";

/**
 * #1273 / rule 48 — the Market tab's trend beside the dated level.
 *
 * The row's condition names two numbers (+12% providers, -26% transfers) and one sentence ("x402 is early").
 * The fixture holds the two series endpoints; the changes are derived here the same way the ops generator derives
 * them (rounded to whole percent, direction from the sign), and the generated JSON the panel renders must agree.
 * A hand-typed figure or a panel that drops the direction fails here.
 */

interface TrendMetric {
  key: string;
  from: number;
  to: number;
  delta: number;
  changePct: number | null;
  displayPct: string;
  displayMagnitude: string;
  direction: "up" | "down" | "flat";
  directionSymbol: string;
}

interface MarketTrendArtifact {
  asOf: string;
  from: string;
  spanDays: number;
  exactWindow: boolean;
  earlyStage: string;
  note: string;
  stageNote: string;
  spanLabel: string;
  metrics: Record<string, TrendMetric>;
}

const TREND = MARKET_TREND as unknown as MarketTrendArtifact;

const [past, latest] = fixture.series;

/** The ops generator's arithmetic: percent to two decimals, display rounded to a whole percent. */
function changePct(from: number, to: number): number {
  return Math.round(((to - from) / from) * 10000) / 100;
}
function displayPct(pct: number): string {
  const rounded = Math.round(pct);
  if (rounded === 0) return "0%";
  return `${rounded > 0 ? "+" : "-"}${Math.abs(rounded)}%`;
}
function displayMagnitude(pct: number): string {
  return `${Math.abs(Math.round(pct))}%`;
}
function direction(from: number, to: number): "up" | "down" | "flat" {
  return to > from ? "up" : to < from ? "down" : "flat";
}

const FIELDS = [
  { key: "providers", source: "providers" },
  { key: "payers", source: "payerAddresses7d" },
  { key: "transfers", source: "transfers7d" },
] as const;

describe("#1273 the generated trend agrees with the fixture's series endpoints", () => {
  it("pins +12% providers from the fixture", () => {
    expect(displayPct(changePct(past.providers, latest.providers))).toBe("+12%");
    expect(TREND.metrics.providers.from).toBe(past.providers);
    expect(TREND.metrics.providers.to).toBe(latest.providers);
    expect(TREND.metrics.providers.displayPct).toBe("+12%");
    expect(TREND.metrics.providers.displayMagnitude).toBe("12%");
    expect(TREND.metrics.providers.direction).toBe("up");
    expect(TREND.metrics.providers.directionSymbol).toBe("↑");
  });

  it("pins -26% transfers from the fixture", () => {
    expect(displayPct(changePct(past.transfers7d, latest.transfers7d))).toBe("-26%");
    expect(TREND.metrics.transfers.from).toBe(past.transfers7d);
    expect(TREND.metrics.transfers.to).toBe(latest.transfers7d);
    expect(TREND.metrics.transfers.displayPct).toBe("-26%");
    expect(TREND.metrics.transfers.displayMagnitude).toBe("26%");
    expect(TREND.metrics.transfers.direction).toBe("down");
    expect(TREND.metrics.transfers.directionSymbol).toBe("↓");
  });

  it("derives every artifact metric's delta, percent and direction from the fixture", () => {
    for (const { key, source } of FIELDS) {
      const metric = TREND.metrics[key];
      const from = past[source];
      const to = latest[source];
      const pct = changePct(from, to);
      expect(metric.from, key).toBe(from);
      expect(metric.to, key).toBe(to);
      expect(metric.delta, key).toBe(to - from);
      expect(metric.changePct, key).toBeCloseTo(pct, 2);
      expect(metric.displayPct, key).toBe(displayPct(pct));
      expect(metric.displayMagnitude, key).toBe(displayMagnitude(pct));
      expect(metric.direction, key).toBe(direction(from, to));
    }
  });

  it("states the real 14-day span instead of calling it a 7-day delta", () => {
    expect(TREND.spanDays).toBe(fixture.spanDays);
    expect(TREND.spanDays).toBe(14);
    expect(TREND.exactWindow).toBe(false);
    expect(TREND.asOf).toBe(latest.at);
    expect(TREND.from).toBe(past.at);
    expect(TREND.note).toContain("No capture on 2026-12-07");
    expect(TREND.note).toContain("not a 7-day delta");
    expect(TREND.spanLabel).toContain("14 days");
    expect(TREND.earlyStage).toBe("x402 is early");
  });
});

describe("#1273 the Market tab panel renders the deltas, the dates and the early-stage sentence", () => {
  const html = renderToStaticMarkup(createElement(MarketTrendPanel));

  function deltaBlock(key: string): string {
    const match = new RegExp(`<div data-market-trend-delta="${key}"[^>]*>([\\s\\S]*?)</div>`).exec(html);
    return match?.[0] ?? "";
  }

  it("marks the panel with the latest capture and the baseline dates", () => {
    expect(html).toContain("data-market-trend");
    expect(html).toContain('data-market-trend-asof="2026-12-14"');
    expect(html).toContain('data-market-trend-from="2026-11-30"');
    expect(html).toContain("latest capture 2026-12-14");
    expect(html).toContain("compared with 2026-11-30");
  });

  it("shows the providers level and the +12% up delta over the real span", () => {
    expect(deltaBlock("providers")).toContain('data-direction="up"');
    expect(deltaBlock("providers")).toContain("↑ 12% over 14 days");
    expect(html).toContain("5,680");
    expect(html).toContain("from 5,073 on");
  });

  it("shows the payers level and the -5% down delta", () => {
    expect(deltaBlock("payers")).toContain('data-direction="down"');
    expect(deltaBlock("payers")).toContain("↓ 5% over 14 days");
    expect(html).toContain("44,010");
    expect(html).toContain("from 46,455 on");
  });

  it("shows the transfers level and the -26% down delta", () => {
    expect(deltaBlock("transfers")).toContain('data-direction="down"');
    expect(deltaBlock("transfers")).toContain("↓ 26% over 14 days");
    expect(html).toContain("3,837,366");
    expect(html).toContain("from 5,182,043 on");
  });

  it("carries the early-stage sentence and the span note", () => {
    expect(html).toContain('data-market-trend-early');
    expect(html).toContain("<strong>x402 is early.</strong>");
    expect(html).toContain(TREND.stageNote);
    expect(html).toContain("not a 7-day delta");
    expect(html).toContain("Source: <code>docs/state/market-series.jsonl</code>");
    expect(html).toContain("span 14 days");
  });
});
