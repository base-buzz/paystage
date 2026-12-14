import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CalloutsColumn } from "@/components/deck/CalloutsColumn";
import { DeckTopBar } from "@/components/deck/DeckTopBar";
import { LeaderboardColumn, type LeaderboardRow } from "@/components/deck/LeaderboardColumn";
import { SellersColumn } from "@/components/deck/SellersColumn";
import { ARENA_CAPTURE_DATES, type ArenaCard } from "@/lib/arena";
import { deriveDeckTotals, formatNzdt } from "@/lib/deck";

/**
 * #1151 — the deck clone's acceptance properties, pinned without a browser.
 *
 * The screenshot parity and the vision-model review live in the lane report; these tests pin the
 * measurable half: column basis and gaps, the 64/32/33/56/45/36 pixel rhythm, the published colour
 * tokens, the twelve named animations with their durations, the reduced-motion switch, the mock
 * manifest, and as-of/window/n on every aggregate.
 */

const NOW = Date.parse(`${ARENA_CAPTURE_DATES.to}T12:00:00Z`);
const CSS = readFileSync(new URL("../src/components/deck/deck.css", import.meta.url), "utf8");
const PAGE = readFileSync(new URL("../src/app/arena/page.tsx", import.meta.url), "utf8");

function card(over: Partial<ArenaCard> & Pick<ArenaCard, "rank" | "host">): ArenaCard {
  return {
    settlements7d: 1000,
    payers7d: 3,
    heat: null,
    split: { external: 2, selfFunded: 0, unknown: 0 },
    deltaPct: 12.5,
    ...over,
  };
}

const TOTALS = deriveDeckTotals(
  [],
  null,
  { settlements: 17, grossUsd: 12.34, externalUsd: 8, selfFundedUsd: 4.34, unknownUsd: 0, tape: [] },
  NOW,
);

const ROWS: LeaderboardRow[] = [
  { rank: 1, handle: "ada", points: 420, split: { external: 300, selfFunded: 120, unknown: 0 } },
  { rank: 2, handle: "grace", points: 310, split: { external: 80, selfFunded: 230, unknown: 0 } },
];

describe("the deck shell measures to the reference and uses the published tokens", () => {
  it("defines the published colour tokens and shell dimensions in deck.css", () => {
    for (const hex of ["#0a0b0d", "#0e0f11", "#1e2024", "#ebebeb", "#9196a1", "#3fe081", "#ff5f6d"]) {
      expect(CSS.toLowerCase()).toContain(hex);
    }
    expect(CSS).toContain("--deck-topbar-h: 64px");
    expect(CSS).toContain("--deck-ticker-h: 32px");
    expect(CSS).toContain("--deck-footer-h: 33px");
    expect(CSS).toContain("--deck-row-h: 56px");
    expect(CSS).toContain("--deck-avatar: 36px");
    expect(CSS).toContain("height: 44px");
    expect(CSS).toContain("height: 45px");
    expect(CSS).toContain("gap: 4px");
    expect(CSS).toContain("padding: 4px 16px");
    expect(CSS).toContain("calc(100dvh - 109px - 33px)");
  });

  it("uses flex columns at 360 / 450 / 360 with min-width 360px, never a CSS grid", () => {
    expect(CSS).toContain("flex: 1 1 360px");
    expect(CSS).toContain("flex: 1 1 450px");
    expect(CSS).toContain("min-width: 360px");
    expect(CSS).toContain("display: flex");
    expect(CSS).not.toMatch(/\.deck-grid\s*\{[^}]*display:\s*grid/s);
  });

  it("renders the 64px top bar with our own mark and wordmark, not a pill logo", () => {
    const html = renderToStaticMarkup(createElement(DeckTopBar));
    expect(html).toContain("the402pump");
    expect(html).toContain("/brand/402-mark.svg");
    expect(html).toContain("⌘K");
    expect(html).toContain("Search sellers, tools, agents");
    expect(html).toContain("Sign in");
    for (const label of ["Home", "Sellers", "Leaderboard", "Ledger", "More"]) {
      expect(html).toContain(`>${label}`); // More has a chevron inside its button
    }
    expect(html).not.toContain("pump.fun/");
  });
});

describe("the twelve named animations exist with their durations", () => {
  const names: Array<[string, string]> = [
    ["value-flash-up", "900ms"],
    ["value-flash-down", "900ms"],
    ["terminal-cell-flash-gain", "600ms"],
    ["terminal-cell-flash-loss", "600ms"],
    ["board-fade-in", "240ms"],
    ["callout-highlight-blink", "0.5s"],
    ["boost-glow-pulse", "2.4s"],
    ["boost-grad-flow", "6s"],
    ["ticker-marquee", "60s"],
    ["live-dot-pulse", "1.4s"],
    ["hot-flame-flicker", "1.6s"],
    ["packs-shimmer", "4.6s"],
    ["toast-life", "4s"],
  ];

  it("defines every keyframe by name", () => {
    for (const [name] of names) {
      expect(CSS).toContain(`@keyframes ${name}`);
    }
    expect(CSS).toContain("120ms ease");
    expect(CSS).toContain("300ms");
  });

  it("pairs each animation with its measured duration", () => {
    expect(CSS).toContain(".deck-value-flash-up { animation: value-flash-up 900ms");
    expect(CSS).toContain(".deck-value-flash-down { animation: value-flash-down 900ms");
    expect(CSS).toContain(".deck-terminal-cell-flash-gain { animation: terminal-cell-flash-gain 600ms");
    expect(CSS).toContain(".deck-terminal-cell-flash-loss { animation: terminal-cell-flash-loss 600ms");
    expect(CSS).toContain("animation: board-fade-in 240ms");
    expect(CSS).toContain("animation: callout-highlight-blink 0.5s");
    expect(CSS).toContain("animation: boost-glow-pulse 2.4s");
    expect(CSS).toContain("animation: boost-grad-flow 6s");
    expect(CSS).toContain("animation: ticker-marquee 60s");
    expect(CSS).toContain("animation: live-dot-pulse 1.4s");
    expect(CSS).toContain("animation: hot-flame-flicker 1.6s");
    expect(CSS).toContain("animation: packs-shimmer 4.6s");
    expect(CSS).toContain("animation: toast-life 4s");
    expect(CSS).toContain("toast-out 300ms");
  });

  it("has one reduced-motion block that disables all of the animations and transitions", () => {
    const matches = CSS.match(/@media \(prefers-reduced-motion: reduce\)/g) ?? [];
    expect(matches).toHaveLength(1);
    const block = CSS.slice(CSS.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(block).toContain(".deck,");
    expect(block).toContain(".deck *");
    expect(block).toContain("animation: none !important");
    expect(block).toContain("transition: none !important");
    // The live poll also refuses to apply a flash class under reduced motion.
    const pulse = readFileSync(new URL("../src/components/deck/DeckPulse.tsx", import.meta.url), "utf8");
    expect(pulse).toContain("prefers-reduced-motion: reduce");
    expect(pulse).toContain("if (!reduced)");
  });

  it("stops ambient animation in a stale panel", () => {
    expect(CSS).toContain('[data-freshness="stale"]');
    expect(CSS).toContain("animation: none");
  });
});

describe("the vision-review defects stay fixed", () => {
  it("leaves enough room in the row identity for the longest secondary label", () => {
    const rule = CSS.match(/\.deck-row-id\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("padding-right: 2px");
  });

  it("draws the HOT flame as an inline SVG, not an emoji glyph", () => {
    const html = renderToStaticMarkup(
      createElement(SellersColumn, {
        cards: [card({ rank: 1, host: "hot.example", settlements7d: 1000, split: { external: 3, selfFunded: 0, unknown: 0 } })],
        now: NOW,
        unavailable: false,
        reason: null,
        totals: TOTALS,
      }),
    );
    expect(html).toContain('<svg class="deck-hot-flame"');
    expect(html).not.toContain("🔥");
  });

  it("steps the counter type down by character count so 5.7K cannot spill out of its cell", () => {
    const totals = { ...TOTALS, settlements: 24, sellers: 5705, agents: 10 };
    const html = renderToStaticMarkup(
      createElement(LeaderboardColumn, {
        rows: ROWS,
        totals,
        seasonLabel: "Season 1",
        seasonPoints: 730,
        unavailable: false,
        reason: null,
      }),
    );
    expect(html).toContain('data-chars="4"');
    expect(CSS).toContain('.deck-counter-value[data-chars="4"] { font-size: 32px; }');
  });
});

describe("every aggregate carries as of, window and n", () => {
  it("stamps the sellers column with NZDT, 7d and n beside the row figures", () => {
    const html = renderToStaticMarkup(
      createElement(SellersColumn, {
        cards: [card({ rank: 1, host: "seller.example" })],
        now: NOW,
        unavailable: false,
        reason: null,
        totals: TOTALS,
      }),
    );
    expect(html).toContain("as of");
    expect(html).toContain("NZDT");
    expect(html).toContain("window 7d");
    expect(html).toContain("n 1");
    expect(html).toContain("data-arena-asof=");
    expect(html).toContain("data-arena-n=");
    expect(html).toContain('data-window="7d"');
    expect(html).toContain('class="deck-row"');
    expect(html).toContain('class="deck-avatar"');
    expect(html).toContain("no token");
    expect(html).toContain("pts unknown");
  });

  it("stamps the callouts sample column and marks every mock with an id in MOCKS.md", () => {
    const html = renderToStaticMarkup(createElement(CalloutsColumn, { totals: TOTALS }));
    expect(html).toContain("sample");
    expect(html).toContain("window 7d");
    expect(html).toContain("as of");
    expect(html).toContain("NZDT");
    const manifest = readFileSync(new URL("../src/app/arena/MOCKS.md", import.meta.url), "utf8");
    const mockTags = html.match(/<[^>]*data-mock="true"[^>]*>/g) ?? [];
    expect(mockTags.length).toBeGreaterThan(0);
    for (const tag of mockTags) {
      const id = /data-mock-id="([^"]+)"/.exec(tag)?.[1];
      expect(id, tag).toBeTruthy();
      expect(manifest).toContain(`\`${id}\``);
    }
    // No mock leaks outside a data-mock marker: the three sample cards are the only mock rows.
    expect((html.match(/data-mock="true"/g) ?? []).length).toBe(4);
  });

  it("stamps the leaderboard and gives every counter a window", () => {
    const html = renderToStaticMarkup(
      createElement(LeaderboardColumn, {
        rows: ROWS,
        totals: { ...TOTALS, live: true },
        seasonLabel: "Season 1",
        seasonPoints: 730,
        unavailable: false,
        reason: null,
      }),
    );
    expect(html).toContain("as of");
    expect(html).toContain("NZDT");
    expect(html).toContain("window 7d");
    expect(html).toContain("n 2");
    expect(html).toContain("Live");
    for (const figure of ["settlements", "sellers", "agents", "window"]) {
      expect(html).toContain(`data-figure="${figure}"`);
      expect(html).toContain('data-window="7d"');
    }
    expect(html).toContain("data-arena-n=");
    expect(html).toContain("Join with a handle");
    expect(html).not.toMatch(/countdown/i);
    expect(html).not.toMatch(/\$\d/);
  });

  it("renders an explicit absence rather than zeros when the read is unavailable", () => {
    const html = renderToStaticMarkup(
      createElement(SellersColumn, {
        cards: [],
        now: NOW,
        unavailable: true,
        reason: "unreachable",
        totals: { ...TOTALS, stale: true },
      }),
    );
    expect(html).toContain("No seller read");
    expect(html).toContain("absent rather than zero");
    expect(html).toContain("STALE");
    expect(html).toContain("n unknown");
  });
});

describe("the page is the three-column deck, not the old single-column stack", () => {
  it("renders the deck shell in order and keeps the settlement derivations as the only data source", () => {
    expect(PAGE).toContain('<main className="deck"');
    expect(PAGE.indexOf("<DeckTopBar />")).toBeLessThan(PAGE.indexOf("<DeckTicker"));
    expect(PAGE.indexOf("<DeckTicker")).toBeLessThan(PAGE.indexOf('<div className="deck-grid">'));
    expect(PAGE.indexOf('<div className="deck-grid">')).toBeLessThan(PAGE.indexOf("<DeckFooter"));
    expect(PAGE).toContain("<SellersColumn");
    expect(PAGE).toContain("<CalloutsColumn");
    expect(PAGE).toContain("<LeaderboardColumn");
    expect(PAGE).toContain("deriveCards(market, settlements, now)");
    expect(PAGE).toContain("deriveStandings(settlements, market, now)");
    expect(PAGE).toContain("deriveLedger(settlements, market, now)");
    expect(PAGE).not.toContain("arena-deck-topbar");
    expect(PAGE).not.toContain("arena-panel");
    expect(PAGE).not.toContain("arena-grid");
  });

  it("uses no legacy arena-* classes in the new deck components", () => {
    for (const file of [
      "../src/components/deck/DeckTopBar.tsx",
      "../src/components/deck/DeckTicker.tsx",
      "../src/components/deck/DeckColumn.tsx",
      "../src/components/deck/SellersColumn.tsx",
      "../src/components/deck/CalloutsColumn.tsx",
      "../src/components/deck/LeaderboardColumn.tsx",
      "../src/components/deck/DeckFooter.tsx",
      "../src/app/arena/page.tsx",
    ]) {
      const text = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(text, file).not.toMatch(/className="[^"]*\barena-/);
    }
  });

  it("formats the footer as-of in New Zealand time, never UTC", () => {
    expect(formatNzdt(NOW)).toContain("NZDT");
    expect(formatNzdt(NOW)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} NZD[TS]$/);
  });
});
