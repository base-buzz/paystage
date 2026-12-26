import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";


import { X402StatsParityPanel } from "@/components/X402StatsParityPanel";
import { X402_STATS_PARITY } from "@/lib/x402stats-parity";

const html = renderToStaticMarkup(createElement(X402StatsParityPanel));

describe("x402stats parity table (#1546)", () => {
  it("carries all 26 weekly points and marks exactly the three overlaps with our series", () => {
    expect(X402_STATS_PARITY.history).toHaveLength(26);
    expect(X402_STATS_PARITY.history[0]?.date).toBe("2026-07-01");
    expect(X402_STATS_PARITY.history[25]?.date).toBe("2026-12-14");
    expect(X402_STATS_PARITY.overlaps).toHaveLength(3);
    expect(X402_STATS_PARITY.overlaps.map((row) => row.x402statsDate)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
    expect(X402_STATS_PARITY.overlaps.map((row) => row.ourDate)).toEqual(["2026-11-30", "2026-12-06", "2026-12-14"]);
    expect(X402_STATS_PARITY.overlaps.map((row) => row.ourVsImpliedPct)).toEqual([6.6, 18.6, 23.2]);

    const rowCount = (html.match(/data-parity-week=/g) ?? []).length;
    const overlapCount = (html.match(/data-parity-overlap="true"/g) ?? []).length;
    expect(rowCount).toBe(26);
    expect(overlapCount).toBe(3);
  });

  it("states the ratio, both directions, the read date and the window/definition notes", () => {
    expect(html).toContain("data-x402stats-parity");
    for (const needle of [
      "+6.6%",
      "+18.6%",
      "+23.2%",
      "+7% → +23%",
      "+0.8%",
      "+16.5%",
      "9.6%",
      "12.0%",
      "82.5% → 74.5%",
      "2026-12-17",
      "30-day",
      "7-day",
      "window",
      "on-chain active seller wallets",
      "listed directory hostnames",
      "not like-for-like",
      "2026-12-16",
      "$596,815",
      "one-sided",
      "2026-07-01.v1",
    ]) {
      expect(html, `parity table should state ${needle}`).toContain(needle);
    }
  });

  it("refuses the forbidden agreement and falling-sellers claims", () => {
    expect(html).not.toMatch(/x402stats agrees? with us/i);
    expect(html).not.toMatch(/sellers are falling/i);
    expect(html).toContain("two windows, two definitions");
  });

  it("keeps every derived figure re-derivable from the rows it quotes", () => {
    // The artifact is a publication, so a hand-edited number is the failure mode this pins: each overlap's
    // ratio is its counted income over the implied weekly, and each point's share is its organic over raw.
    for (const point of X402_STATS_PARITY.history) {
      expect(point.impliedWeeklyUsd).toBeCloseTo((point.volumeUsd * 7) / 30, 1);
      expect(point.organicShare).toBeCloseTo(point.organicVolumeUsd / point.volumeUsd, 3);
    }
    for (const overlap of X402_STATS_PARITY.overlaps) {
      expect(overlap.ourVsImpliedPct).toBeCloseTo((overlap.ourCountedUsd / overlap.impliedWeeklyUsd - 1) * 100, 0);
    }
    const first = X402_STATS_PARITY.overlaps[0];
    const last = X402_STATS_PARITY.overlaps.at(-1)!;
    expect(X402_STATS_PARITY.threeWeek.levelGapFromPct).toBe(first.ourVsImpliedPct);
    expect(X402_STATS_PARITY.threeWeek.levelGapToPct).toBe(last.ourVsImpliedPct);
    expect(X402_STATS_PARITY.threeWeek.overlaps).toBe(X402_STATS_PARITY.overlaps.length);
  });

  it("wraps its caption at the viewport instead of inside the sideways-scrolling table", () => {
    // Mobile vision review caught the <caption> laid out at the 1228px table width inside the overflow-x wrapper,
    // so its sentence was cut at the viewport edge. It lives outside the wrapper and wraps in the 340px column.
    expect(html).toContain('data-parity-caption="true"');
    expect(html).not.toContain("<caption");
    expect(html).toMatch(/<table aria-label="[^"]+"[^>]*>/);
  });

  it("is rendered beside the series on the 402board market page and on /lab", () => {
    const board = readFileSync(new URL("../src/components/board-site/MarketSections.tsx", import.meta.url), "utf8");
    const labPanel = readFileSync(new URL("../src/components/MarketObservatoryPanel.tsx", import.meta.url), "utf8");
    expect(board).toContain("X402StatsParityPanel");
    expect(board).toContain("<X402StatsParityPanel");
    expect(labPanel).toContain("X402StatsParityPanel");
    expect(labPanel).toContain("<X402StatsParityPanel");
  });
});
