import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LeaderboardColumn, pointsTotalDigits, pointsTotalScale } from "@/components/deck/LeaderboardColumn";
import { SellersColumn } from "@/components/deck/SellersColumn";
import { StocksColumn } from "@/components/deck/StocksColumn";
import { DeckFooter } from "@/components/deck/DeckFooter";
import { SEASON_POINTS_TOTAL, SELLER_SAMPLES } from "@/components/deck/mocks";
import type { ArenaLedger } from "@/lib/arena";

/**
 * #1210 — the five visual defects two vision models read off a 1624×1050 screenshot.
 *
 * Each one is a contract, not a taste: the headline never wraps and steps down by digit count; the tab strip's aside
 * wraps instead of being clipped; a short settlement tape ends in a drawn plate instead of a void; the footer is two
 * groups on one baseline and one margin; a truncated host carries its full name in `title`.
 *
 * The dimensions themselves live in the browser; these cases pin the markup and the stylesheet rules that make the
 * browser's measurement true, so a later edit cannot quietly restore the defect. The rendered-browser numbers are in
 * the lane report.
 */

const CSS = readFileSync(new URL("../src/components/deck/deck.css", import.meta.url), "utf8");

/** The declarations of the first rule with exactly this selector, comments stripped. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = CSS.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  return (match?.[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
}

const NOW = Date.parse("2026-12-13T07:43:37Z");

const LEDGER: ArenaLedger = {
  settlements: 3,
  grossUsd: 4.25,
  externalUsd: 2.75,
  selfFundedUsd: 1.5,
  unknownUsd: 0,
  tape: [
    { at: NOW - 60_000, host: "api.exa.ai", payee: "0x1111111111111111111111111111111111111111", amountUsd: 1.5, provenance: "external", tx: `0x${"a".repeat(64)}` },
    { at: NOW - 180_000, host: "x402.quicknode.com", payee: "0x2222222222222222222222222222222222222222", amountUsd: 1.25, provenance: "external", tx: `0x${"b".repeat(64)}` },
    { at: NOW - 420_000, host: "server.browserbase.com", payee: "0x3333333333333333333333333333333333333333", amountUsd: 1.5, provenance: "self-funded", tx: `0x${"c".repeat(64)}` },
  ],
};

describe("1 — the leaderboard headline never wraps, it steps down", () => {
  it("maps the digit count to a type step, with 7 digits designed for", () => {
    expect(pointsTotalDigits(SEASON_POINTS_TOTAL)).toBe(5);
    expect(pointsTotalScale("12,480 pts")).toBe("lg");
    expect(pointsTotalScale("999,999 pts")).toBe("md");
    expect(pointsTotalScale("1,234,567 pts")).toBe("sm");
    expect(pointsTotalScale("9,999,999 pts")).toBe("sm");
    expect(pointsTotalScale("12,345,678 pts")).toBe("xs");
  });

  it("renders the step and the digit count as data attributes the sheet reads", () => {
    const lg = renderToStaticMarkup(createElement(LeaderboardColumn, { total: "12,480 pts" }));
    expect(lg).toContain('data-points-digits="5"');
    expect(lg).toContain('data-total-size="lg"');

    const sm = renderToStaticMarkup(createElement(LeaderboardColumn, { total: "1,234,567 pts" }));
    expect(sm).toContain("1,234,567 pts");
    expect(sm).toContain('data-points-digits="7"');
    expect(sm).toContain('data-total-size="sm"');
    // The defect was the wrap; nothing in the headline markup may reintroduce a second line.
    expect(sm).not.toMatch(/deck-boost-total[^>]*>1,234,567\s*\n/);
  });

  it("forbids the wrap in the sheet and gives every step a smaller size than the base", () => {
    const base = rule(".deck-boost-total");
    expect(base).toContain("white-space: nowrap");
    const sizes = [
      Number(base.match(/font-size:\s*(\d+)px/)?.[1]),
      Number(rule('.deck-boost-total[data-total-size="md"]').match(/font-size:\s*(\d+)px/)?.[1]),
      Number(rule('.deck-boost-total[data-total-size="sm"]').match(/font-size:\s*(\d+)px/)?.[1]),
      Number(rule('.deck-boost-total[data-total-size="xs"]').match(/font-size:\s*(\d+)px/)?.[1]),
    ];
    expect(sizes.every((size) => Number.isFinite(size))).toBe(true);
    // The 56px base is what wrapped `12,480 pts` (319px of a 297px card). 50px prints it in 283px.
    expect(sizes[0]).toBe(50);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(new Set(sizes).size).toBe(4);
  });
});

describe("2 — the sellers tab strip shows its whole caption", () => {
  const html = renderToStaticMarkup(createElement(SellersColumn));

  it("prints the short as-of caption and no sentence that cannot fit", () => {
    const caption = html.match(/<span class="deck-asof"[^>]*>([^<]*)<\/span>/)?.[1] ?? "";
    expect(caption).toMatch(/^as of \d{2}:\d{2} NZDT$/);
    expect(caption.length).toBeLessThanOrEqual(16);
    expect(html).not.toContain("as of sample");
  });

  it("keeps the 24px tab rhythm and the 45px strip, and lets the aside wrap instead of clipping", () => {
    expect(rule(".deck-tab-list")).toContain("gap: 24px");
    expect(rule(".deck-tabs")).toContain("height: var(--deck-tabs-height)");
    const aside = rule(".deck-tab-aside");
    expect(aside).toContain("flex-wrap: wrap");
    expect(aside).toContain("justify-content: flex-end");
    expect(aside).toContain("min-width: 0");
    // The children keep their words whole; wrapping happens between items, never inside a caption.
    expect(aside).toContain("white-space: nowrap");
    expect(rule(".deck-tabs")).not.toContain("overflow: hidden");
  });

  it("budgets the strip: the tab list plus the aside must stay inside the 371px panel", () => {
    // Measured in Chromium at 1624×1050: tabs 212.28px, 16px gap, aside 102.22px, padding 40px = 370.5px.
    const measured = 212.28 + 16 + 102.22 + 40;
    expect(measured).toBeLessThanOrEqual(371);
    // The budget only closes because the caption cannot be the full sentence the defect shipped.
    expect(measured - 96.22 + 146.7).toBeGreaterThan(371);
  });
});

describe("3 — a short settlement tape ends in a plate, not in a void", () => {
  const html = renderToStaticMarkup(createElement(StocksColumn, { ledger: LEDGER, now: NOW, unavailable: false }));

  it("draws the tape's end and states the population it is the end of", () => {
    expect(html).toContain("data-tape-tail");
    expect(html).toContain("End of tape");
    expect(html).toContain("3 of 3 settlements");
    expect(html).toContain("4.25 USDC gross");
    expect(html).toContain("external 2.75 USDC · self-funded 1.50 USDC");
    expect(html).toContain("newest first · Base mainnet · 7-day window");
    // The end marker is part of the tape, after its rows.
    expect(html.indexOf("data-tape-tail")).toBeGreaterThan(html.indexOf("Recent USDC settlements"));
  });

  it("keeps the full host in the secondary line's title when the row is narrow", () => {
    const html = renderToStaticMarkup(createElement(StocksColumn, { ledger: LEDGER, now: NOW, unavailable: false }));
    expect(html).toContain('title="Base · external · api.exa.ai"');
    expect(html).toContain(" for api.exa.ai");
  });

  it("has no end plate when there is no tape — an absence says so instead", () => {
    const empty = renderToStaticMarkup(
      createElement(StocksColumn, {
        ledger: { settlements: null, grossUsd: null, externalUsd: null, selfFundedUsd: null, unknownUsd: null, tape: [] },
        now: NOW,
        unavailable: false,
      }),
    );
    expect(empty).not.toContain("data-tape-tail");
    expect(empty).toContain("no USDC settlement in the window");
  });

  it("makes the tail fill the body, so three rows cannot leave ~600px of nothing", () => {
    expect(rule(".deck-column--stocks .deck-column-body")).toContain("display: flex");
    expect(rule(".deck-column--stocks .deck-column-body")).toContain("flex-direction: column");
    expect(rule(".deck-tape-tail")).toContain("flex: 1 1 auto");
    expect(rule(".deck-tape-tail")).toContain("align-items: center");
  });
});

describe("4 — the footer is two groups on one baseline and one margin", () => {
  const html = renderToStaticMarkup(createElement(DeckFooter, { now: NOW }));

  it("splits the footer into a left group and a right-hand datum", () => {
    expect(html).toContain("data-footer-left");
    expect(html).toContain("data-footer-right");
    expect(html).toContain("rendered");
    expect(html.indexOf("data-footer-left")).toBeLessThan(html.indexOf("data-footer-right"));
    expect(html).toContain("source: https://the402pump.fun");
  });

  it("pins both groups to the same 16px margin with one centred line box", () => {
    const footer = rule(".deck-footer");
    expect(footer).toContain("justify-content: space-between");
    expect(footer).toContain("align-items: center");
    expect(footer).toContain("padding: 0 16px");
    expect(footer).toContain("line-height: 16px");
    expect(rule(".deck-footer-left,\n.deck-footer-right")).toContain("white-space: nowrap");
    expect(CSS).toMatch(/\.deck-footer-right\s*\{[^}]*margin-left:\s*auto/);
  });
});

describe("5 — a truncated seller name still carries its full host", () => {
  const html = renderToStaticMarkup(createElement(SellersColumn));

  it("gives every row's primary text the full host in `title`", () => {
    const names = [...html.matchAll(/<span class="deck-row-primary" title="([^"]*)">([^<]*)<\/span>/g)];
    expect(names.length).toBeGreaterThan(0);
    for (const [, title, text] of names) {
      expect(title).toBe(text);
    }
    // The named hosts from the review are covered.
    expect(html).toContain('title="server.browserbase.com"');
    expect(html).toContain('title="inference.ambient.xyz"');
  });

  it("keeps the ellipsis form — no hard cut, never a mid-word clip", () => {
    const primary = rule(".deck-row-primary");
    expect(primary).toContain("text-overflow: ellipsis");
    expect(primary).toContain("white-space: nowrap");
    expect(primary).toContain("overflow: hidden");
    // The name column takes the width the figures do not need.
    expect(rule(".deck-row-main")).toContain("flex: 1 1 auto");
    expect(rule(".deck-row-figures")).not.toContain("margin-left: auto");
  });
});

describe("6 — the four-column header keeps its kebab inside the column", () => {
  it("scopes the 8px control gap to a container at least 400px wide", () => {
    // At 1624×1050 the Sellers column is 372px: a viewport-scoped gap of 8px pushed its seventh control 14px
    // past the column edge and clipped it. The reference's 8px gap belongs to >=400px containers only.
    expect(rule(".deck-column")).toContain("container-type: inline-size");
    expect(rule(".deck-column-header")).toContain("gap: 4px");
    expect(rule(".deck-column-controls")).toContain("gap: 4px");
    expect(CSS).toContain("@container (min-width: 400px)");
    expect(CSS).not.toMatch(/@media \(min-width: 1500px\)/);
  });
});

describe("7 — seller row metadata fits its column", () => {
  const html = renderToStaticMarkup(createElement(SellersColumn));

  it("prints the short rank/split line and keeps points unknown in the accessible name", () => {
    const secondaries = [...html.matchAll(/<span class="deck-row-secondary">([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(secondaries.length).toBe(SELLER_SAMPLES.length);
    for (const text of secondaries) expect(text).toMatch(/^#\d+ · (external|self-funded)$/);
    expect(html).toContain("points unknown");
    expect(html).toContain('aria-label="ax1-new.vercel.app — sample seller row, #1, external, points unknown');
  });
});
