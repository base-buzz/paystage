import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CoinsPanel, LedgerPanel, StandingsPanel } from "@/components/arena/ArenaPanels";
import { ARENA_CAPTURE_DATES, type ArenaCard, type Standing } from "@/lib/arena";

/**
 * #1098 — the deck slice's non-negotiables, checked at the markup and stylesheet level.
 *
 * The page is allowed to look like pump.fun now. What it is not allowed to do is lose the evidence layer that keeps a
 * copy from reading as a fake: every panel shows `as of <time NZDT>` and its window, every aggregate shows `n`, a stale
 * panel says STALE, and no figure is printed without the window it belongs to. The motion is CSS, so the reduced-motion
 * switch is asserted against the sheet rather than a browser.
 */

const NOW = Date.parse("2026-12-13T07:43:37Z");
const CAPTURE_NOW = Date.parse(`${ARENA_CAPTURE_DATES.to}T12:00:00Z`);
// Three days after the committed capture is past its 2-day freshness limit; a fixed date tied to an old capture
// would silently stop testing staleness the next time the capture moves.
const STALE_NOW = CAPTURE_NOW + 3 * 86_400_000;

function card(over: Partial<ArenaCard> & Pick<ArenaCard, "rank" | "host">): ArenaCard {
  return {
    settlements7d: 1000,
    payers7d: 1,
    heat: null,
    split: { external: 1, selfFunded: 0, unknown: 0 },
    deltaPct: 12.5,
    ...over,
  };
}

function standings(): Standing[] {
  return [
    { rank: 1, host: "one.example", split: { external: 1, selfFunded: 0, unknown: 0 }, settlements7d: 1, usd7d: 1.5, deltaPct: 12.5 },
    { rank: 2, host: "two.example", split: { external: 0, selfFunded: 1, unknown: 0 }, settlements7d: 1, usd7d: 0.5, deltaPct: -4.2 },
  ];
}

const LEDGER = {
  settlements: 17,
  grossUsd: 12.34,
  externalUsd: 8.0,
  selfFundedUsd: 4.34,
  unknownUsd: 0,
  tape: [
    {
      at: NOW - 60_000,
      host: "one.example",
      payee: "0x1111111111111111111111111111111111111111",
      amountUsd: 1.5,
      provenance: "external" as const,
      tx: `0x${"a".repeat(64)}`,
    },
  ],
};

function figuresHaveWindows(html: string): boolean {
  const tags = html.match(/<[^>]*data-figure="[^"]*"[^>]*>/g) ?? [];
  return tags.length > 0 && tags.every((tag) => /data-window="[^"]+"/.test(tag));
}

describe("every panel carries as of, its window and n", () => {
  it("stamps the Coins rows with NZDT, 7d and n", () => {
    const html = renderToStaticMarkup(
      createElement(CoinsPanel, {
        cards: [card({ rank: 1, host: "seller.example" })],
        now: CAPTURE_NOW,
        unavailable: false,
      }),
    );
    expect(html).toContain("as of");
    expect(html).toContain("NZDT");
    expect(html).toContain("7d");
    expect(html).toContain("data-arena-n=");
    expect(html).toContain('data-window="7d"');
    expect(html).toContain("arena-row-watch");
    expect(html).toContain("arena-avatar");
  });

  it("stamps the leaderboard and ledger, and gives each figure a window", () => {
    const board = renderToStaticMarkup(
      createElement(StandingsPanel, { standings: standings(), now: NOW, unavailable: false, ledger: LEDGER }),
    );
    const ledger = renderToStaticMarkup(
      createElement(LedgerPanel, { ledger: LEDGER, now: NOW, unavailable: false, reason: null }),
    );
    for (const html of [board, ledger]) {
      expect(html).toContain("data-arena-asof");
      expect(html).toContain("NZDT");
      expect(html).toContain("data-arena-n=");
      expect(figuresHaveWindows(html)).toBe(true);
    }
    expect(ledger).toContain("n 17");
    expect(board).toContain("n 2");
  });

  it("does not render a figure without a window", () => {
    const html = renderToStaticMarkup(
      createElement(LedgerPanel, {
        ledger: LEDGER,
        now: NOW,
        unavailable: false,
        reason: null,
        chains: [{ chain: "Base", sellers: 3 }],
        sellersTotal: 3,
      }),
    );
    expect(figuresHaveWindows(html)).toBe(true);
  });
});

describe("a stale panel is visibly stale", () => {
  it("prints STALE when the observatory capture is past its freshness limit", () => {
    const html = renderToStaticMarkup(
      createElement(CoinsPanel, { cards: [card({ rank: 1, host: "old.example" })], now: STALE_NOW, unavailable: false }),
    );
    expect(html).toContain("STALE");
    expect(html).toContain("is-stale");
  });

  it("prints STALE when the read is unavailable", () => {
    const html = renderToStaticMarkup(
      createElement(LedgerPanel, { ledger: LEDGER, now: NOW, unavailable: true, reason: "unreachable" }),
    );
    expect(html).toContain("STALE");
  });
});

describe("our content replaces the reference's, and HOT is defined", () => {
  it("labels a computed HOT row with what the state means", () => {
    const html = renderToStaticMarkup(
      createElement(CoinsPanel, {
        cards: [card({ rank: 1, host: "hot.example", heat: "hot" })],
        now: CAPTURE_NOW,
        unavailable: false,
      }),
    );
    expect(html).toContain("HOT");
    expect(html).toContain("3×");
    expect(html).toContain("aria-label=");
    // No invented price or ticker: the row explains the Season 1 points rule instead of printing an unknown.
    expect(html).not.toContain("pts unknown");
    expect(html).toContain("no pts");
    expect(html).toContain("Season 1 points");
    expect(html).not.toMatch(/\$\d/);
  });
});

describe("the motion inventory is CSS and reduced motion disables it", () => {
  const css = readFileSync(new URL("../src/app/arena/arena.css", import.meta.url), "utf8");

  it("defines the ported keyframes with the measured names", () => {
    for (const name of [
      "value-flash-up",
      "value-flash-down",
      "board-fade-in",
      "callout-highlight-blink",
      "boost-glow-pulse",
      "boost-grad-flow",
      "packs-shimmer",
      "callouts-marquee",
    ]) {
      expect(css).toContain(`@keyframes ${name}`);
    }
    expect(css).toContain("900ms");
    expect(css).toContain("240ms");
    expect(css).toContain("2.4s");
    expect(css).toContain("60s");
  });

  it("has one reduced-motion switch that turns every animation off", () => {
    const matches = css.match(/@media \(prefers-reduced-motion: reduce\)/g) ?? [];
    expect(matches).toHaveLength(1);
    const block = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(block).toContain("animation: none !important");
    expect(block).toContain(".arena *");
  });
});

describe("no countdown is shipped", () => {
  it("does not render a countdown or tick seconds anywhere in the deck", () => {
    const page = readFileSync(new URL("../src/app/arena/page.tsx", import.meta.url), "utf8");
    const panels = readFileSync(new URL("../src/components/arena/ArenaPanels.tsx", import.meta.url), "utf8");
    // The comments may explain why there is no countdown; no countdown element or ticking figure may exist.
    for (const source of [page, panels]) {
      expect(source).not.toMatch(/data-countdown|countdown-value|countdown-cell|<Countdown/);
      expect(source).not.toMatch(/setInterval\([^)]*1000/);
    }
    const column = readFileSync(new URL("../src/components/deck/LeaderboardColumn.tsx", import.meta.url), "utf8");
    expect(column).not.toMatch(/data-countdown|countdown-value|setInterval/);
    // There is no real deadline on this property: Season 1 has endsOn: null, so the honest answer is no timer.
    expect(readFileSync(new URL("../src/lib/arena-social.ts", import.meta.url), "utf8")).toContain(
      'endsOn: null',
    );
  });
});

describe("the arena owns the shell and the marketing header stays off it", () => {
  const root = readFileSync(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
  const layout = readFileSync(new URL("../src/app/arena/layout.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/app/arena/page.tsx", import.meta.url), "utf8");
  const deck = readFileSync(new URL("../src/components/deck/ArenaDeck.tsx", import.meta.url), "utf8");

  /**
   * These three cases pinned the *previous* shell — `arena-shell`, `arena-grid`, and a `ledger={ledger}` prop. The deck rebuild
   * (#1151) replaced all three, so the cases were asserting a structure that no longer exists: the deploy typecheck went red while
   * CI stayed green, because vitest transpiles without type-checking. What survives is the claim that matters — **the game host never
   * renders the marketing header, and the root layout keeps it for every other host** — so the cases now assert that, not the markup.
   */
  it("has an arena segment layout that renders the deck and no SiteHeader", () => {
    expect(layout).toContain("DeckTopBar");
    expect(layout).not.toContain("<SiteHeader");
    // The root layout keeps SiteHeader for the marketing routes, including the host rewrite guard.
    expect(root).toContain("<SiteHeader");
    // #1259: the header is an explicit host opt-in; the game host is not in SITE_HOSTS, so it gets none.
    expect(root).toContain("navPropertyForHost");
    expect(root).toContain('headers()');
    const navConfig = readFileSync(new URL("../src/lib/site-nav.ts", import.meta.url), "utf8");
    expect(navConfig).not.toContain('"the402pump.fun":');
  });

  it("renders the four deck columns and no Perps column", () => {
    expect(deck).toContain("SellersColumn");
    expect(deck).toContain("CalloutsColumn");
    expect(deck).toContain("LeaderboardColumn");
    expect(deck).toContain("StocksColumn");
    expect(deck).not.toMatch(/Perps|leverage/i);
  });

  it("keeps the settlement data flowing into the deck rather than dropping it", () => {
    // The fourth panel is fed real settlements, and the page still declares that it never counts HTTP calls.
    expect(page).toContain("readBoard");
    expect(page).toContain("deriveLedger");
    expect(page).toMatch(/never HTTP|not HTTP|never from HTTP/i);
  });
});

