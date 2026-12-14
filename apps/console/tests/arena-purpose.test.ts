import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArenaPurpose } from "@/components/arena/ArenaPanels";
import {
  ARENA_CAPTURE_DATES,
  ARENA_PURPOSE,
  CARD_COUNT_PROVENANCE,
  CARD_COUNT_UNIT,
  CARD_SPLIT_PROVENANCE,
  LEDGER_SOURCE,
  STANDINGS_SOURCE,
} from "@/lib/arena";

/**
 * #715: a stranger's ten seconds, and the unit/provenance rule the row exists for.
 *
 * The ten-second answer is a fixture string rendered as the page's first paragraph below the app bar — not a
 * screenshot, not a tagline, and not something a reader has to assemble from panel headings. The label assertions
 * keep the Coins count from drifting back to a bare "settlements · 7d": the number is transfers, from the
 * Observatory snapshot, and the split beside it is our events index.
 */

const SRC = new URL("../src/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, SRC), "utf8");

describe("the ten-second answer", () => {
  it("is a fixture string that names the page, what it counts and what a stranger can do", () => {
    expect(ARENA_PURPOSE).toContain("the402pump");
    expect(ARENA_PURPOSE).toContain("x402 API sellers");
    expect(ARENA_PURPOSE).toContain("USDC transfers");
    expect(ARENA_PURPOSE).toContain("Base mainnet");
    expect(ARENA_PURPOSE).toContain("not by HTTP calls");
    expect(ARENA_PURPOSE).toContain("join with a handle");
    expect(ARENA_PURPOSE).toContain("all-time rank");
    expect(ARENA_PURPOSE).not.toMatch(/not open yet/i);
  });

  it("renders as the page's first paragraph", () => {
    const html = renderToStaticMarkup(createElement(ArenaPurpose));
    expect(html).toContain("data-arena-purpose");
    const paragraphs = [...html.matchAll(/<p[^>]*>(.*?)<\/p>/g)].map((match) =>
      (match[1] ?? "").replace(/<[^>]+>/g, ""),
    );
    expect(paragraphs[0]).toBe(ARENA_PURPOSE);
  });

  it("stays available to readers on the deck page as a screen-reader paragraph", () => {
    const page = read("app/arena/page.tsx");
    expect(page).toContain("ARENA_PURPOSE");
    expect(page).toContain('<p className="deck-sr-only">{ARENA_PURPOSE}</p>');
    // #1151: the visible shell is the three-column deck, not the old single-column arena grid.
    expect(page).toContain("<DeckTopBar />");
    expect(page).toContain("<DeckTicker");
    expect(page).toContain('<div className="deck-grid">');
    expect(page).toContain("<DeckFooter now={now} />");
    expect(page).not.toContain("ArenaHeader");
    expect(page).not.toContain("arena-grid");
  });
});

describe("every settlement figure carries its unit and provenance", () => {
  it("names the card count as transfers over 7 days, from the Observatory snapshot", () => {
    expect(CARD_COUNT_UNIT).toBe("reported transfers · relative index · 7d");
    expect(CARD_COUNT_UNIT).not.toMatch(/calls/i);
    expect(CARD_COUNT_UNIT).toMatch(/relative index/i);
    // #670: the displayed count is the later capture, so the provenance date is the later one.
    expect(CARD_COUNT_PROVENANCE).toContain(ARENA_CAPTURE_DATES.to);
    expect(CARD_COUNT_PROVENANCE).toContain("USDC transfers");
    expect(CARD_COUNT_PROVENANCE).toContain("not HTTP calls");
    expect(CARD_SPLIT_PROVENANCE).toContain("events-index");
    expect(CARD_SPLIT_PROVENANCE).toContain("not the capture's window");
  });

  it("no longer prints a bare 'settlements · 7d'", () => {
    expect(read("components/arena/ArenaPanels.tsx")).not.toContain("settlements · 7d");
  });

  it("names the ledger's source and the leaderboard's order", () => {
    expect(LEDGER_SOURCE).toContain("events index");
    expect(LEDGER_SOURCE).toContain("not from HTTP calls");
    expect(STANDINGS_SOURCE).toContain("USDC transfers");
    expect(STANDINGS_SOURCE).toContain("7 days");
    expect(STANDINGS_SOURCE).toContain("unknown");
  });
});
