import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import ArenaLayout from "@/app/arena/layout";
import { ArenaDeck } from "@/components/deck/ArenaDeck";
import { bindSearchShortcut, type ShortcutEvent } from "@/components/deck/search-shortcut";
import { isSettlementLive, LIVE_WINDOW_MS } from "@/components/deck/StocksColumn";
import type { ArenaLedger } from "@/lib/arena";
import type { ArenaCardSeries } from "@/lib/arena-card-series";
import type { LoopBoard } from "@/lib/arena-loop-contract";

/**
 * Lane A — the shell's non-negotiables, asserted at the markup and stylesheet level.
 *
 * The numbers themselves are measured from `docs/plan/pumpfun-deck-clone.md`: 64px bar, 32px ticker, 360/450/360
 * columns, 45px header and tab strip, 56px rows, 33px footer. A browser measures the rendered box; this test pins the
 * tokens those boxes consume, the three columns and the exact absence of the old `arena-deck-topbar`. The row rhythm and
 * the mock marker are asserted on the rendered page, not on the source we wrote.
 */

const CSS = readFileSync(new URL("../src/components/deck/deck.css", import.meta.url), "utf8");
const MOCKS = readFileSync(new URL("../src/app/arena/MOCKS.md", import.meta.url), "utf8");

const NOW = Date.now();
const LEDGER: ArenaLedger = {
  settlements: 1,
  grossUsd: 1.5,
  externalUsd: 1.5,
  selfFundedUsd: 0,
  unknownUsd: 0,
  tape: [
    {
      at: NOW - 60_000,
      host: "one.example",
      payee: "0x1111111111111111111111111111111111111111",
      amountUsd: 1.5,
      provenance: "external",
      tx: `0x${"a".repeat(64)}`,
    },
  ],
};


function card(over: Partial<ArenaCardSeries> = {}): ArenaCardSeries {
  return {
    rank: 1,
    host: "seller.example",
    settlements7d: 100,
    payers7d: 3,
    heat: null,
    split: { external: 4, selfFunded: 1, unknown: 0 },
    deltaPct: 2.5,
    window: "24h",
    value24h: 4,
    previous24h: 2,
    changePct: 100,
    direction: "up",
    moved: true,
    sparkline: new Array(24).fill(0).map((_, i) => (i === 23 ? 4 : 0)),
    ...over,
  };
}

const BOARD: LoopBoard = {
  generatedAt: new Date(NOW).toISOString(),
  window: "24h",
  readiness: { ok: true, reason: null },
  tabs: {
    new: {
      available: true,
      n: 1,
      reason: null,
      rows: [
        {
          rowId: 1150,
          title: "Re-probe the status-400 hosts",
          state: "queued",
          kind: "product",
          repo: "ops",
          ageMinutes: 120,
          figure: {
            label: "events",
            window: "24h",
            value: 3,
            previous: 1,
            deltaPct: 200,
            direction: "up",
            moved: true,
            sparkline: new Array(24).fill(0).map((_, i) => (i === 22 ? 1 : i === 23 ? 2 : 0)),
          },
          take: { href: "/admin?tab=queue&row=1150", command: "node bin/lane-spawn.mjs --row 1150 --repo ops", preset: "ops" },
        },
      ],
    },
    oneConditionFromDone: { available: true, n: 0, reason: null, rows: [] },
    closed: {
      available: true,
      n: 1,
      reason: null,
      rows: [
        {
          rowId: 1142,
          title: "Give the loop an unblock path",
          state: "closed",
          kind: "loop_fix",
          repo: "ops",
          ageMinutes: 300,
          figure: { label: "events", window: "24h", value: 4, previous: 0, deltaPct: null, direction: "up", moved: true, sparkline: new Array(24).fill(0) },
          take: { href: "/admin?tab=queue&row=1142", command: "", preset: "ops" },
        },
      ],
    },
  },
  ticker: [
    { id: 2, at: new Date(NOW - 60_000).toISOString(), verdict: "closed", rowId: 1142, title: "Give the loop an unblock path", reason: "shipped" },
    { id: 1, at: new Date(NOW - 120_000).toISOString(), verdict: "refused", rowId: 1149, title: "A refused lane", reason: "short host" },
  ],
};

function renderedShell(): string {
  return renderToStaticMarkup(
    createElement(
      ArenaLayout,
      null,
      createElement(ArenaDeck, {
        ledger: LEDGER,
        now: NOW,
        unavailable: false,
        cards: [
          card(),
          card({
            rank: 2,
            host: "flat.example",
            value24h: 0,
            previous24h: 0,
            changePct: null,
            direction: "flat",
            moved: false,
            sparkline: new Array(24).fill(0),
          }),
        ],
        board: BOARD,
        boardReason: null,
      }),
    ),
  );
}

describe("the rendered shell is the deck, not the old list page", () => {
  const html = renderedShell();

  it("renders the 64px top bar, the ticker band and the 33px footer", () => {
    expect(html).toContain("data-deck-topbar");
    expect(html).toContain("data-deck-ticker");
    expect(html).toContain("data-deck-footer");
    expect(html).toContain('placeholder="Search sellers, tools, agents"');
    expect(html).toContain("⌘K");
    expect(html).toContain("season 1");
    expect(html).toContain("Mint");
    expect(html).toContain("Sign in");
  });

  it("renders exactly four columns, in the reference's order", () => {
    const columns = [...html.matchAll(/data-deck-column="([^"]+)"/g)].map((match) => match[1]);
    expect(columns).toEqual(["sellers", "callouts", "leaderboard", "stocks"]);
    expect(html).toContain("data-deck-container");
  });

  it("renders the 36px promo bar above the top bar, linking to /mobile", () => {
    expect(html).toContain("data-deck-promo");
    expect(html).toContain('href="/mobile"');
    expect(html).toContain("Trade faster. the402pump is better on mobile.");
    expect(html.indexOf("data-deck-promo")).toBeLessThan(html.indexOf("data-deck-topbar"));
    expect(CSS).toContain("--deck-promo-height: 36px");
  });

  it("has no arena-deck-topbar and no old single-column grid markup", () => {
    expect(html).not.toContain("arena-deck-topbar");
    expect(html).not.toContain("arena-grid");
    // The banner and purpose band are gone from the page; the shell owns the top of the viewport.
    expect(html).not.toContain("data-arena-purpose");
  });

  it("uses the fingerprint icon alone, with no wordmark and no 402-mark image", () => {
    expect(html).toContain("deck-logo-icon");
    expect(html).toMatch(/class="deck-logo" href="\/" aria-label="the402pump"/);
    expect(html).not.toContain("deck-wordmark");
    expect(html).not.toContain("/brand/402-mark.svg");
    expect(html).not.toContain("pump.fun/logo");
    expect(html).not.toMatch(/pill-logo|pump-logo/i);
  });

  it("renders the search after the nav and before the icon-only + and Sign in", () => {
    const nav = html.indexOf('class="deck-nav"');
    const search = html.indexOf('class="deck-search"');
    const mint = html.indexOf('class="deck-mint"');
    const signin = html.indexOf('class="deck-signin"');
    expect(nav).toBeGreaterThan(-1);
    expect(nav).toBeLessThan(search);
    expect(search).toBeLessThan(mint);
    expect(mint).toBeLessThan(signin);
    expect(CSS).toContain("margin-left: auto");
  });

  it("makes the + icon-only with an accessible name and a tooltip", () => {
    expect(html).toContain('aria-label="Mint an endpoint"');
    expect(html).toContain('class="deck-tooltip"');
    expect(html).not.toContain("Mint +");
    expect(html).not.toContain(">Mint <");
    expect(html).toContain("mint402.xyz");
    expect(CSS).toMatch(/\.deck-mint[\s\S]*?width: 30px;/);
  });

  it("carries the measured geometry tokens the column boxes consume", () => {
    for (const token of [
      "--deck-promo-height: 36px",
      "--deck-topbar-height: 64px",
      "--deck-ticker-height: 32px",
      "--deck-footer-height: 33px",
      "--deck-column-header-height: 44px",
      "--deck-tabs-height: 45px",
      "--deck-row-height: 56px",
      "--deck-row-edge: 20px",
      "--deck-row-gap: 12px",
      "--deck-avatar: 36px",
    ]) {
      expect(CSS).toContain(token);
    }
    // Flex, not grid: a grid gives visibly different widths once grow distributes the free space.
    expect(CSS).toContain("flex-basis: 360px");
    expect(CSS).toContain("flex-basis: 450px");
    expect(CSS).toContain("flex-basis: 360px");
    expect(CSS).toContain("min-width: 360px");
    expect(CSS).toContain("gap: 4px");
    expect(CSS).toContain(".deck-column--stocks");
    // Four panels, flex-basis and grow — never a hard-coded pixel width on a column.
    expect(CSS).not.toMatch(/\.deck-column\s*{[^}]*\n\s*width:\s*\d+px/);
  });
});

describe("the settlement rail's LIVE state is a freshness fact", () => {
  it("is on only while the newest settlement is under ten minutes old", () => {
    expect(LIVE_WINDOW_MS).toBe(10 * 60 * 1000);
    expect(isSettlementLive(NOW, NOW)).toBe(true);
    expect(isSettlementLive(NOW - (LIVE_WINDOW_MS - 1), NOW)).toBe(true);
    expect(isSettlementLive(NOW - LIVE_WINDOW_MS, NOW)).toBe(false);
    expect(isSettlementLive(undefined, NOW)).toBe(false);
  });
});

describe("/mobile is a real page, not a waitlist form", () => {
  const page = readFileSync(new URL("../src/app/mobile/page.tsx", import.meta.url), "utf8");

  it("says the build is coming soon, offers a mail link, and has a back link", () => {
    expect(page).toContain("The mobile build is coming soon.");
    expect(page).toContain("mailto:");
    expect(page).toContain("Back to the deck");
    expect(page).not.toContain("<form");
    expect(page).not.toMatch(/type="email"|action=/);
  });
});

describe("the ⌘K binding actually focuses the search", () => {
  it("binds meta-K and control-K, prevents the browser default, and focuses the field", () => {
    const listeners = new Map<string, (event: ShortcutEvent) => void>();
    const target = {
      addEventListener: (type: "keydown", listener: (event: ShortcutEvent) => void) => {
        listeners.set(type, listener);
      },
      removeEventListener: vi.fn(),
    };
    const input = { focus: vi.fn(), select: vi.fn() };
    const unbind = bindSearchShortcut(target, input);

    const metaK: ShortcutEvent = { key: "k", metaKey: true, preventDefault: vi.fn() };
    listeners.get("keydown")?.(metaK);
    expect(metaK.preventDefault).toHaveBeenCalledOnce();
    expect(input.focus).toHaveBeenCalledOnce();
    expect(input.select).toHaveBeenCalledOnce();

    const ctrlK: ShortcutEvent = { key: "K", ctrlKey: true, preventDefault: vi.fn() };
    listeners.get("keydown")?.(ctrlK);
    expect(ctrlK.preventDefault).toHaveBeenCalledOnce();
    expect(input.focus).toHaveBeenCalledTimes(2);

    // A plain `k` types a letter; it must not steal focus or stop the keystroke.
    const plainK: ShortcutEvent = { key: "k", preventDefault: vi.fn() };
    listeners.get("keydown")?.(plainK);
    expect(plainK.preventDefault).not.toHaveBeenCalled();
    expect(input.focus).toHaveBeenCalledTimes(2);

    unbind();
    expect(target.removeEventListener).toHaveBeenCalledWith("keydown", expect.any(Function));
  });

  it("renders the search input and the kbd chip the binding belongs to", () => {
    const html = renderedShell();
    expect(html).toContain('id="deck-search"');
    expect(html).toContain('type="search"');
    expect(html).toContain('class="deck-kbd"');
  });
});

describe("the one remaining sample is marked, and the real rows are not", () => {
  const html = renderedShell();
  const rows = [...html.matchAll(/<li class="deck-row"[^>]*>/g)].map((match) => match[0]);

  it("renders real seller and callout rows without data-mock", () => {
    expect(rows.length).toBeGreaterThan(0);
    expect(html).toContain("seller.example");
    expect(html).toContain("#1150");
    const sellerStart = html.indexOf('data-deck-column="sellers"');
    const calloutStart = html.indexOf('data-deck-column="callouts"');
    const leaderboardStart = html.indexOf('data-deck-column="leaderboard"');
    expect(html.slice(sellerStart, calloutStart)).not.toContain('data-mock="true"');
    expect(html.slice(calloutStart, leaderboardStart)).not.toContain('data-mock="true"');
    const stocks = html.slice(html.indexOf('data-deck-column="stocks"'));
    expect(stocks).toMatch(/<li class="deck-row" data-row-host=/);
    expect(stocks).not.toContain('data-mock="true"');
  });

  it("marks the leaderboard sample rows and its top card, which are still mocked", () => {
    const leaderboardStart = html.indexOf('data-deck-column="leaderboard"');
    const stocksStart = html.indexOf('data-deck-column="stocks"');
    const leaderboard = html.slice(leaderboardStart, stocksStart);
    expect(leaderboard).toContain('data-mock="true"');
    expect(leaderboard).toMatch(/<section class="deck-boost" data-mock="true"/);
  });

  it("passes the panel-specific avatar shape, and differs on purpose", () => {
    const slice = (column: string) => {
      const start = html.indexOf(`data-deck-column="${column}"`);
      const end = html.indexOf("data-deck-column=", start + 1);
      return html.slice(start, end === -1 ? undefined : end);
    };
    expect(slice("sellers")).toContain('data-avatar-shape="square"');
    expect(slice("callouts")).toContain('data-avatar-shape="circle"');
    expect(slice("leaderboard")).toContain('data-avatar-shape="circle"');
    expect(slice("stocks")).toContain('data-avatar-shape="square"');
    expect(slice("stocks")).not.toContain("deck-sample");
    expect(CSS).toContain(".deck-avatar--square {\n  border-radius: 8px;\n}");
    expect(CSS).toContain(".deck-avatar--circle {\n  border-radius: 9999px;\n}");
  });

  it("gives the comp card a 3:4 portrait ratio that fills the column height", () => {
    expect(CSS).toMatch(/\.deck-boost\s*{[^}]*aspect-ratio:\s*3 \/ 4;/);
    expect(CSS).toMatch(/\.deck-boost\s*{[^}]*justify-content:\s*space-between;/);
  });

  it("lists the replacement work package that is still open in MOCKS.md", () => {
    expect(MOCKS).toContain("#1151-B3");
    expect(MOCKS).toContain("#1098");
    expect(MOCKS).toContain("data-mock");
  });
});

describe("the colour tokens and the twelve animations exist by name", () => {
  it("publishes the measured colours", () => {
    for (const colour of ["#0a0b0d", "#0e0f11", "#1e2024", "#ebebeb", "#9196a1", "#3fe081", "#ff5f6d"]) {
      expect(CSS.toLowerCase()).toContain(colour);
    }
  });

  it("defines every keyframe with its measured duration", () => {
    for (const name of [
      "value-flash-up",
      "value-flash-down",
      "terminal-cell-flash-gain",
      "terminal-cell-flash-loss",
      "board-fade-in",
      "callout-highlight-blink",
      "boost-glow-pulse",
      "boost-grad-flow",
      "ticker-marquee",
      "live-dot-pulse",
      "hot-flame-flicker",
      "packs-shimmer",
      "toast-life",
    ]) {
      expect(CSS).toContain(`@keyframes ${name}`);
    }
    for (const duration of ["900ms", "600ms", "240ms", "0.5s", "2.4s", "6s", "60s", "1.4s", "1.6s", "4.6s", "4s", "120ms"]) {
      expect(CSS).toContain(duration);
    }
  });

  it("has exactly one reduced-motion block that kills all animation and transition", () => {
    expect((CSS.match(/@media \(prefers-reduced-motion: reduce\)/g) ?? []).length).toBe(1);
    const block = CSS.slice(CSS.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(block).toContain("animation: none !important");
    expect(block).toContain("transition: none !important");
  });
});

describe("column chrome is the measured set, with no collapse chevron", () => {
  const html = renderedShell();

  it("renders the measured control sets in the measured order", () => {
    const controlOrder = (column: string) => {
      const start = html.indexOf(`data-deck-column="${column}"`);
      const end = html.indexOf("data-deck-column=", start + 1);
      const slice = html.slice(start, end === -1 ? undefined : end);
      return [...slice.matchAll(/data-control="([^"]+)"/g)].map((match) => match[1]);
    };
    expect(controlOrder("sellers")).toEqual([
      "legend",
      "filters",
      "split-down",
      "split-right",
      "expand",
      "close",
      "kebab",
    ]);
    expect(controlOrder("callouts")).toEqual(["filters", "split-down", "split-right", "expand", "close", "kebab"]);
    expect(controlOrder("leaderboard")).toEqual(["split-down", "split-right", "expand", "close", "kebab"]);
    expect(html).not.toContain("collapse");
  });

  it("renders the reference's tab labels with the 24px gap and 14/20 600 type in the sheet", () => {
    expect(html).toContain(">all<");
    expect(html).toContain(">movers<");
    expect(html).toContain(">unchanged<");
    expect(html).toContain(">new<");
    expect(html).toContain(">one condition from done<");
    expect(html).toContain(">closed<");
    expect(html).toContain(">Traders<");
    expect(html).toContain(">Rewards<");
    expect(CSS).toContain("gap: 24px");
    expect(CSS).toMatch(/\.deck-tab[\s\S]*?font-size: 14px;[\s\S]*?font-weight: 600/);
  });
});
