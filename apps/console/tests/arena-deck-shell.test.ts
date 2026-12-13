import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import ArenaLayout from "@/app/arena/layout";
import ArenaPage from "@/app/arena/page";
import { bindSearchShortcut, type ShortcutEvent } from "@/components/deck/search-shortcut";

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

function renderedShell(): string {
  return renderToStaticMarkup(createElement(ArenaLayout, null, createElement(ArenaPage)));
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

  it("renders exactly three columns, in the reference's order", () => {
    const columns = [...html.matchAll(/data-deck-column="([^"]+)"/g)].map((match) => match[1]);
    expect(columns).toEqual(["sellers", "callouts", "leaderboard"]);
    expect(html).toContain("data-deck-container");
  });

  it("has no arena-deck-topbar and no old single-column grid markup", () => {
    expect(html).not.toContain("arena-deck-topbar");
    expect(html).not.toContain("arena-grid");
    // The banner and purpose band are gone from the page; the shell owns the top of the viewport.
    expect(html).not.toContain("data-arena-purpose");
  });

  it("uses our mark and wordmark, not a pill logo or a vendor asset", () => {
    expect(html).toContain("/brand/402-mark.svg");
    expect(html).toContain("the402pump");
    expect(html).not.toContain("pump.fun/logo");
    expect(html).not.toMatch(/pill-logo|pump-logo/i);
  });

  it("carries the measured geometry tokens the column boxes consume", () => {
    for (const token of [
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
    expect(CSS).toContain("min-width: 360px");
    expect(CSS).toContain("gap: 4px");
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

describe("every mock row is marked, and the manifest names its replacement", () => {
  const html = renderedShell();
  const rows = [...html.matchAll(/<li class="deck-row"[^>]*>/g)].map((match) => match[0]);

  it("renders mock rows and gives every one data-mock=true", () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const tag of rows) expect(tag).toContain('data-mock="true"');
    expect((html.match(/data-mock="true"/g) ?? []).length).toBeGreaterThanOrEqual(rows.length);
  });

  it("marks the callout cards and the leaderboard top card too", () => {
    const callouts = [...html.matchAll(/<article class="deck-callout"[^>]*>/g)].map((match) => match[0]);
    expect(callouts.length).toBeGreaterThan(0);
    for (const tag of callouts) expect(tag).toContain('data-mock="true"');
    expect(html).toMatch(/<section class="deck-boost" data-mock="true"/);
  });

  it("lists the replacement work packages in MOCKS.md", () => {
    expect(MOCKS).toContain("#1151-B1");
    expect(MOCKS).toContain("#1151-B2");
    expect(MOCKS).toContain("#1151-B3");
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
    expect(html).toContain(">For you<");
    expect(html).toContain(">Most recent<");
    expect(html).toContain(">Best<");
    expect(html).toContain(">Traders<");
    expect(html).toContain(">Rewards<");
    expect(CSS).toContain("gap: 24px");
    expect(CSS).toMatch(/\.deck-tab[\s\S]*?font-size: 14px;[\s\S]*?font-weight: 600/);
  });
});
