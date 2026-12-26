import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketTrendPanel } from "@/components/board-site/MarketTrendPanel";
import {
  R820_SOURCE,
  THIRTY_DAY_HELD_SERIES,
  THIRTY_DAY_SUPPORT_PREFIX,
  thirtyDaySupportSentence,
} from "@/lib/market-thirty-day";
import fixture from "./fixtures/market-thirty-day.json";

/**
 * #1861 / R820 — the market's 30-day limit.
 *
 * The held series has 14 daily rows over 20 days (11 consecutive-day pairs), each a 7-day
 * window. The 7-day figure with its capture date is what the data supports; a 30-day
 * headline needs 30 consecutive daily snapshots or the observatory's own 30-day stat.
 * No page may publish a 30-day sum or a scaled distinct-payer count.
 */
describe("#1861 / R820 the market states the dated 7-day figure and refuses a 30-day sum", () => {
  it("names the R820 source and its read date", () => {
    expect(R820_SOURCE.id).toBe("R820");
    expect(R820_SOURCE.readDate).toBe("2026-12-22");
    expect(R820_SOURCE.file).toBe("docs/research/r820-thirty-day-sum-not-computable.md");
    expect(fixture.source.id).toBe(R820_SOURCE.id);
    expect(fixture.source.readDate).toBe(R820_SOURCE.readDate);
    expect(fixture.source.file).toBe(R820_SOURCE.file);
  });

  it("keeps the held-series counts R820 measured", () => {
    expect(THIRTY_DAY_HELD_SERIES.dailyRows).toBe(14);
    expect(THIRTY_DAY_HELD_SERIES.spanDays).toBe(20);
    expect(THIRTY_DAY_HELD_SERIES.firstDate).toBe("2026-11-30");
    expect(THIRTY_DAY_HELD_SERIES.lastDate).toBe("2026-12-20");
    expect(THIRTY_DAY_HELD_SERIES.consecutiveDayPairs).toBe(11);
    expect(THIRTY_DAY_HELD_SERIES.windowDays).toBe(7);
    expect(fixture.heldSeries.claim.rows).toHaveLength(THIRTY_DAY_HELD_SERIES.dailyRows);
  });

  it("states the 7-day figure with its capture date is what the data supports", () => {
    const sentence = thirtyDaySupportSentence("2026-12-14");
    expect(sentence).toContain("The 7-day figure with its capture date (2026-12-14) is what the data supports.");
    expect(sentence).toContain(THIRTY_DAY_SUPPORT_PREFIX);
    expect(sentence).toContain("30 consecutive daily snapshots");
    expect(sentence).toContain("observatory's own 30-day stat");
    expect(sentence).toContain("no 30-day sum is published");
    expect(sentence).toContain("R820, read 2026-12-22 NZDT");
  });

  it("renders the dated 7-day note on the market trend panel", () => {
    const html = renderToStaticMarkup(createElement(MarketTrendPanel));
    expect(html).toContain("data-market-window-support");
    expect(html).toContain("The 7-day figure with its capture date (2026-12-14) is what the data supports.");
    expect(html).toContain("30 consecutive daily snapshots");
    expect(html).toContain("30-day stat");
    expect(html).toContain("no 30-day sum is published");
    expect(html).toContain("R820, read 2026-12-22 NZDT");
    expect(html).toContain("data-market-trend-metric");
  });

  it("publishes no 30-day sum or scaled distinct-payer figure", () => {
    const html = renderToStaticMarkup(createElement(MarketTrendPanel));
    expect(html).not.toMatch(/\$\s*[\d.,]+\s*M?[^<]{0,40}\b30-day\b/i);
    expect(html).not.toMatch(/\b52,629 distinct[^<]{0,80}(?:scal|×\s*30|x\s*30)/i);
    expect(html).not.toContain("×30/7");
  });
});
