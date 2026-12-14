import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ArenaLayout from "@/app/arena/layout";
import { ArenaDeck } from "@/components/deck/ArenaDeck";
import type { ArenaLedger } from "@/lib/arena";

/**
 * #1151 — the deck's mock manifest and aggregate stamps are claims, so they are asserted on the rendered page.
 *
 * The shell renders three sample panels and one live settlement rail. Every sample element carries `data-mock="true"`
 * and is listed in `app/arena/MOCKS.md`; the manifest is checked against the source by `scripts/check-arena-mocks.mjs`
 * and against the rendered markup here. Every sample panel stamps its aggregate with the as-of instant (NZDT), the
 * 7d window and `n`, and the reduced-motion block disables every animation and transition in the deck.
 */

const CSS = readFileSync(new URL("../src/components/deck/deck.css", import.meta.url), "utf8");
const MOCKS = readFileSync(new URL("../src/app/arena/MOCKS.md", import.meta.url), "utf8");

const NOW = Date.parse("2026-12-14T07:43:37Z");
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

function renderedShell(): string {
  return renderToStaticMarkup(
    createElement(ArenaLayout, null, createElement(ArenaDeck, { ledger: LEDGER, now: NOW, unavailable: false })),
  );
}

/** Each mocked surface class must have the manifest row that names it in MOCKS.md. */
const MANIFEST_PHRASES: Record<string, string[]> = {
  "deck-sample": ["`sample` chip in the column header"],
  "deck-row": ["Seller rows", "Standings rows"],
  "deck-callout": ["Callout cards"],
  "deck-count-chip": ["tab count"],
  "deck-asof": ["as of sample"],
  "deck-boost": ["Leaderboard top card"],
};

function columnSlice(html: string, id: string): string {
  const start = html.indexOf(`data-deck-column="${id}"`);
  const end = html.indexOf("data-deck-column=", start + 1);
  return html.slice(start, end === -1 ? undefined : end);
}

describe("every mock is marked data-mock=true and listed in the manifest", () => {
  const html = renderedShell();
  const mockTags = html.match(/<[^>]*data-mock="true"[^>]*>/g) ?? [];

  it("renders mock markers on every sample surface", () => {
    expect(mockTags.length).toBeGreaterThanOrEqual(10);
    const classes = new Set(
      mockTags.map((tag) => /class="([^"]+)"/.exec(tag)?.[1] ?? "").map((name) => name.split(/\s+/)[0]),
    );
    for (const className of classes) {
      expect(Object.keys(MANIFEST_PHRASES)).toContain(className);
    }
    for (const className of Object.keys(MANIFEST_PHRASES)) {
      expect([...classes]).toContain(className);
    }
  });

  it("names every rendered mock surface in MOCKS.md", () => {
    for (const phrases of Object.values(MANIFEST_PHRASES)) {
      for (const phrase of phrases) expect(MOCKS).toContain(phrase);
    }
    expect(MOCKS).toContain("#1151-B1");
    expect(MOCKS).toContain("#1151-B2");
    expect(MOCKS).toContain("#1151-B3");
  });

  it("passes scripts/check-arena-mocks.mjs against the source and manifest", () => {
    const script = new URL("../../../scripts/check-arena-mocks.mjs", import.meta.url).pathname;
    const env = { ...process.env };
    delete env.PAYSTAGE_BACKLOG;
    const out = execFileSync(process.execPath, [script], { encoding: "utf8", env });
    expect(out).toContain("arena-mocks: ok");
    expect(out).toContain("5 mocked component(s)");
  });
});

describe("every aggregate carries as of, window and n", () => {
  const html = renderedShell();

  it("stamps each sample column with as-of NZDT, the 7d window and n", () => {
    for (const id of ["sellers", "callouts", "leaderboard"]) {
      const slice = columnSlice(html, id);
      expect(slice, `column ${id} is missing`).not.toBe("");
      expect(slice, `column ${id} has no data-window`).toContain('data-window="7d"');
      expect(slice, `column ${id} has no as-of stamp`).toContain("deck-asof");
      expect(slice, `column ${id} has no n count`).toContain("n ");
      expect(slice, `column ${id} as-of is not NZ time`).toMatch(/(NZDT|NZST)/);
      expect(slice, `column ${id} has no 7d window label`).toMatch(/7d/);
    }
  });

  it("stamps the real settlement rail with its window and n, and the footer with the render as-of", () => {
    const stocks = columnSlice(html, "stocks");
    expect(stocks).toContain('data-window="7d"');
    expect(stocks).toContain("n 1");
    expect(stocks).toContain("7-day window");
    expect(stocks).not.toContain('data-mock="true"');
    expect(html).toMatch(/rendered \d{2}:\d{2}(?::\d{2})? (NZDT|NZST)/);
  });
});

describe("reduced-motion disables all of it", () => {
  it("has one reduced-motion block that kills animation, transition and smooth scroll", () => {
    expect((CSS.match(/@media \(prefers-reduced-motion: reduce\)/g) ?? []).length).toBe(1);
    const start = CSS.indexOf("@media (prefers-reduced-motion: reduce)");
    const block = CSS.slice(start);
    expect(block).toContain(".deck-shell *");
    expect(block).toContain("animation: none !important");
    expect(block).toContain("transition: none !important");
    expect(block).toContain("scroll-behavior: auto !important");
    // Every named animation is declared before the single override, so the block covers all twelve.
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
      expect(CSS.lastIndexOf(`@keyframes ${name}`)).toBeLessThan(start);
    }
  });
});
