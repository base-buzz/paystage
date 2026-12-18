import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ConcentrationDenominatorPanel } from "@/components/ConcentrationDenominatorPanel";
import { MarketObservatoryPanel } from "@/components/MarketObservatoryPanel";
import {
  MARKET_CONCENTRATION,
  ORGANIC_SELLER_TREND,
  ORGANIC_VOLUME_TREND,
  X402STATS_CONCENTRATION,
  concentrationDenominatorSentence,
  formatShare,
  summarizeOrganicSellers,
  summarizeOrganicVolume,
  x402statsProvenanceLine,
} from "@/lib/market-concentration";
import fallingFixture from "./fixtures/organic-sellers-falling.json";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  selectRowsStrict: async () => ({ ok: true, rows: [] }),
}));

import LabPage from "@/app/lab/page";

/**
 * #1511 — the two concentration percentages must travel with their own windows, populations and
 * denominators, and the falling organic-seller count must be drawn, not hidden behind the volume rise.
 *
 * The unit tests pin the committed snapshots and the pure trend logic (including a falling fixture with
 * rising volume). The rendered tests prove `/lab` prints 64.4% and 89.4% in separate denominated
 * blocks, dates and links the x402stats figure, and draws the 173 → 81 organic-seller line.
 */
const panelHtml = renderToStaticMarkup(createElement(ConcentrationDenominatorPanel));
const observatoryHtml = renderToStaticMarkup(createElement(MarketObservatoryPanel));

function section(html: string, side: "ours" | "x402stats"): string {
  const marker = `data-concentration-side="${side}"`;
  const at = html.indexOf(marker);
  expect(at).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<div", at);
  // Walk the divs so nested wrappers are included and the sibling card is excluded.
  let depth = 0;
  for (let i = start; i < html.length; i += 1) {
    if (html.startsWith("<div", i)) depth += 1;
    else if (html.startsWith("</div>", i)) {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + "</div>".length);
    }
  }
  throw new Error("unterminated concentration card");
}

describe("the committed concentration snapshots", () => {
  it("carries our 2026-12-16 7-day top-10 share over 5,801 providers", () => {
    expect(MARKET_CONCENTRATION.at).toBe("2026-12-16");
    expect(MARKET_CONCENTRATION.window).toBe("7 days");
    expect(MARKET_CONCENTRATION.providers).toBe(5801);
    expect(formatShare(MARKET_CONCENTRATION.top10Share)).toBe("64.4%");
  });

  it("carries x402stats' dated 30-day snapshot with its population and sources", () => {
    const x = X402STATS_CONCENTRATION;
    expect(x.source).toBe("https://x402stats.io/api/stats");
    expect(x.methodologyUrl).toBe("https://x402stats.io/methodology");
    expect(x.methodologyVersion).toBe("2026-07-01.v1");
    expect(x.readOn).toBe("2026-12-16");
    expect(x.computedAt.startsWith("2026-12-16")).toBe(true);
    expect(x.windowDays).toBe(30);
    expect(x.reported.sellers).toBe(12594);
    expect(x.reported.volumeUsd).toBe(2114080);
    expect(x.organic.sellers).toBe(81);
    expect(x.organic.volumeUsd).toBe(1573965);
    expect(x.medianSellerRevenueUsd).toBe(0.04);
    expect(formatShare(x.top10VolumeShare)).toBe("89.4%");
    expect(x.top10WalletsPublished).toBe(false);
  });

  it("summarises the committed weekly history as 173 → 81 organic sellers while volume rose", () => {
    expect(ORGANIC_SELLER_TREND.first).toMatchObject({ date: "2026-07-01", organicSellers: 173 });
    expect(ORGANIC_SELLER_TREND.latest).toMatchObject({ date: "2026-12-14", organicSellers: 81 });
    expect(ORGANIC_SELLER_TREND.direction).toBe("falling");
    expect(ORGANIC_SELLER_TREND.delta).toBe(-92);
    expect(ORGANIC_SELLER_TREND.points).toHaveLength(26);
    expect(ORGANIC_VOLUME_TREND.firstUsd).toBe(432169);
    expect(ORGANIC_VOLUME_TREND.latestUsd).toBe(1573965);
    expect(ORGANIC_VOLUME_TREND.multiple).toBeGreaterThan(3.6);
    expect(ORGANIC_VOLUME_TREND.multiple).toBeLessThan(3.7);
    expect(ORGANIC_VOLUME_TREND.direction).toBe("rising");
  });
});

describe("the falling seller-count fixture", () => {
  it("reports a falling count even when volume rises beside it", () => {
    const trend = summarizeOrganicSellers(fallingFixture.series);
    expect(trend.direction).toBe("falling");
    expect(trend.first?.organicSellers).toBe(220);
    expect(trend.latest?.organicSellers).toBe(96);
    expect(trend.delta).toBe(-124);
    expect(trend.span).toBe("2026-01-05 → 2026-01-26");
    const volume = summarizeOrganicVolume(fallingFixture.series);
    expect(volume.direction).toBe("rising");
    expect(volume.multiple).toBeGreaterThan(2.9);
  });

  it("sorts by date instead of trusting array order, and never turns an empty series into a zero", () => {
    const reversed = [...fallingFixture.series].reverse();
    expect(summarizeOrganicSellers(reversed).direction).toBe("falling");
    expect(summarizeOrganicSellers(reversed).delta).toBe(-124);
    expect(summarizeOrganicSellers([])).toMatchObject({ points: [], first: null, latest: null, delta: null, direction: "unavailable" });
    const rising = summarizeOrganicSellers([
      { date: "2026-01-01", organicSellers: 50 },
      { date: "2026-02-01", organicSellers: 60 },
    ]);
    expect(rising.direction).toBe("rising");
  });
});

describe("the rendered /lab concentration block", () => {
  it("shows 64.4% and 89.4% in separate blocks with their own windows and populations", () => {
    expect(panelHtml).toContain("64.4%");
    expect(panelHtml).toContain("89.4%");
    expect(panelHtml).toContain("2026-12-16");
    expect(panelHtml).toContain("7 days");
    expect(panelHtml).toContain("30 days");
    expect(panelHtml).toContain("5,801 providers");
    expect(panelHtml).toContain("12,594 sellers");

    const ours = section(panelHtml, "ours");
    const theirs = section(panelHtml, "x402stats");
    expect(ours).toContain("64.4%");
    expect(ours).toContain("5,801 providers");
    expect(ours).toContain("7-day");
    expect(ours).not.toContain("12,594");
    expect(theirs).toContain("89.4%");
    expect(theirs).toContain("12,594 sellers");
    expect(theirs).toContain("30-day");
    expect(theirs).not.toContain("5,801 providers");
  });

  it("names the denominators, dates and links x402stats, and refuses one-measure reading", () => {
    expect(panelHtml).toContain("data-concentration-not-same-measure");
    expect(panelHtml).toContain("not the same measure");
    expect(panelHtml).toContain(concentrationDenominatorSentence().replace(/'/g, "&#x27;"));
    expect(panelHtml).toContain("$0.04");
    expect(panelHtml).toContain("https://x402stats.io/api/stats");
    expect(panelHtml).toContain("https://x402stats.io/methodology");
    expect(panelHtml).toContain("2026-07-01.v1");
    expect(panelHtml).toContain("2026-12-16T22:29:56.070Z");
    expect(panelHtml).toContain("The ten wallets are not published");
    const provenance = x402statsProvenanceLine();
    expect(provenance).toContain("https://x402stats.io/api/stats");
    expect(provenance).toContain("2026-07-01.v1");
    expect(provenance).toContain("404");
  });

  it("renders the 173 → 81 organic-seller line and the weekly sparkline", () => {
    expect(panelHtml).toContain("data-organic-sellers-line");
    expect(panelHtml).toContain("<strong>173</strong> (2026-07-01) → <strong>81</strong>");
    expect(panelHtml).toContain("−92");
    expect(panelHtml).toContain("data-organic-sellers-sparkline=\"true\"");
    expect(panelHtml).toContain("data-organic-sellers-points=\"26\"");
    // Responsive SVG: a narrow viewBox and auto height keep the date/count labels legible at 390px.
    expect(panelHtml).toContain('viewBox="0 0 320 116"');
    expect(panelHtml).toContain("height:auto");
    expect(panelHtml).toContain("$432,169");
    expect(panelHtml).toContain("$1,573,965");
    expect(panelHtml).toContain("3.64×");
    expect(panelHtml).toContain("growth is not breadth");
  });

  it("is part of the observatory panel and shows the same 64.4% in its top-10 tile", () => {
    expect(observatoryHtml).toContain("data-concentration-denominators=\"true\"");
    expect(observatoryHtml).toContain("data-observatory-top10=\"64.4%\"");
    expect(observatoryHtml).toContain("5,801 providers · 2026-12-16");
  });

  it("renders on /lab", async () => {
    const lab = renderToStaticMarkup(await LabPage());
    expect(lab).toContain("data-concentration-denominators=\"true\"");
    expect(lab).toContain("data-own-top10=\"64.4%\"");
    expect(lab).toContain("data-x402stats-top10=\"89.4%\"");
    expect(lab).toContain("173</strong> (2026-07-01) → <strong>81</strong>");
    expect(lab).toContain("https://x402stats.io/api/stats");
  });
});
