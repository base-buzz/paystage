import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { CoinsPanel, StandingsPanel } from "@/components/arena/ArenaPanels";
import {
  ARENA_CARDS,
  ARENA_CAPTURE_DATES,
  deltaClass,
  formatDelta,
  type ArenaCard,
  type Standing,
} from "@/lib/arena";

/**
 * #670's vibrance, pinned without a browser.
 *
 * The row had two honest placeholders and one missing colour: `#FF6680` reached the alert but no row, and
 * the delta slot said `—` because the page had one capture and a percentage needs two. Now the capture file
 * carries both dates, so a row can print `+x%` in the accent and `−y%` in the loss token.
 *
 * These tests are the substitute for a 20-second recording: the same component is rendered with one rising
 * and one falling value, and the sign and the colour class are asserted from the markup it produces.
 */

const NOW = Date.parse("2026-12-09T00:00:00Z");

function card(over: Partial<ArenaCard> & Pick<ArenaCard, "rank" | "host">): ArenaCard {
  return {
    settlements7d: 1000,
    payers7d: 1,
    heat: null,
    split: { external: 1, selfFunded: 0, unknown: 0 },
    deltaPct: null,
    ...over,
  };
}

function standing(over: Partial<Standing> & Pick<Standing, "rank" | "host">): Standing {
  return {
    split: { external: 1, selfFunded: 0, unknown: 0 },
    settlements7d: 1,
    usd7d: 1,
    deltaPct: null,
    ...over,
  };
}

describe("a signed delta is a real number or it is nothing", () => {
  it("prints an explicit plus for a rise and U+2212 for a fall", () => {
    expect(formatDelta(16.59)).toBe("+16.6%");
    expect(formatDelta(-26.32)).toBe("−26.3%");
    // U+2212, not the hyphen the page's typography would otherwise pick up.
    expect(formatDelta(-26.32).charCodeAt(0)).toBe(0x2212);
    expect(formatDelta(0)).toBe("0.0%");
    expect(formatDelta(Number.NaN)).toBe("—");
  });

  it("maps the sign to the palette the spec already requires", () => {
    expect(deltaClass(16.6)).toBe("arena-delta-up");
    expect(deltaClass(-26.3)).toBe("arena-delta-down");
    expect(deltaClass(0)).toBe("arena-delta-flat");
  });

  it("publishes the two capture dates so the percentage is never undated", () => {
    expect(ARENA_CAPTURE_DATES.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ARENA_CAPTURE_DATES.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ARENA_CAPTURE_DATES.from).not.toBe(ARENA_CAPTURE_DATES.to);
  });
});

describe("the first screen carries twelve rows, not six", () => {
  it("renders one row per card and reaches the ≥10 first-screen condition", () => {
    const cards = Array.from({ length: ARENA_CARDS }, (_, i) =>
      card({ rank: i + 1, host: `seller-${i}.example`, deltaPct: i === 0 ? 16.6 : -26.3 }),
    );
    const html = renderToStaticMarkup(createElement(CoinsPanel, { cards, now: NOW, unavailable: false }));
    const rows = html.match(/class="arena-card"/g) ?? [];
    expect(rows).toHaveLength(ARENA_CARDS);
    expect(rows.length).toBeGreaterThanOrEqual(10);
  });

  it("renders a positive and a negative value from the same component, in two colours", () => {
    const html = renderToStaticMarkup(
      createElement(CoinsPanel, {
        cards: [
          card({ rank: 1, host: "up.example", deltaPct: 16.6 }),
          card({ rank: 2, host: "down.example", deltaPct: -26.3 }),
        ],
        now: NOW,
        unavailable: false,
      }),
    );
    expect(html).toContain("+16.6%");
    expect(html).toContain("−26.3%");
    expect(html).toContain("arena-delta-up");
    expect(html).toContain("arena-delta-down");
  });
});

describe("the leaderboard renders entries and its delta slot", () => {
  it("renders three standings and both signs", () => {
    const rows = [
      standing({ rank: 1, host: "up.example", deltaPct: 29.8 }),
      standing({ rank: 2, host: "down.example", deltaPct: -39.2 }),
      standing({ rank: 3, host: "flat.example", deltaPct: null }),
    ];
    const html = renderToStaticMarkup(createElement(StandingsPanel, { standings: rows, now: NOW, unavailable: false }));
    expect((html.match(/class="arena-standing"/g) ?? []).length).toBe(3);
    expect(html).toContain("+29.8%");
    expect(html).toContain("−39.2%");
    expect(html).toContain("arena-delta-up");
    expect(html).toContain("arena-delta-down");
    // The host without two captures keeps the honest em dash rather than a zero.
    expect(html).toContain("—");
  });
});
