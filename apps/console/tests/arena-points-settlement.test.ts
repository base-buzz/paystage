import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ArenaLayout from "@/app/arena/layout";
import { ArenaDeck } from "@/components/deck/ArenaDeck";
import { SellersColumn } from "@/components/deck/SellersColumn";
import { StocksColumn } from "@/components/deck/StocksColumn";
import { SEASON_POINTS_NOTE } from "@/lib/arena-social";
import { deriveLedger, type ArenaLedger } from "@/lib/arena";
import { largestSettlement, topSettlementOf } from "@/lib/arena-ledger";
import type { MarketView, Settlement } from "@/lib/board-model";
import type { ArenaCardSeries } from "@/lib/arena-card-series";

/**
 * #1309 — the two defects Gemini read off the live page:
 *
 *  - every seller card said `pts unknown` without saying what a Season 1 point is;
 *  - the top settlement had no BaseScan transaction link, and the Ledger tab did not carry it either.
 *
 * These are contracts on the rendered markup and the derived ledger, not on a screenshot: the browser checks live in
 * the lane report.
 */

const NOW = Date.parse("2026-12-15T07:00:00Z");
const TX_TOP = `0x${"a".repeat(64)}`;
const TX_OTHER = `0x${"b".repeat(64)}`;

const MARKET: MarketView = {
  now: NOW,
  source: { capturedOn: "2026-12-14", definition: "fixture" } as unknown as MarketView["source"],
  rows: [
    {
      rank: 1,
      host: "ax1-new.vercel.app",
      name: null,
      settlements7d: 20,
      payers7d: 2,
      income7dUsd: null,
      networks: ["Base"],
      base: true,
      checkedAt: null,
      provenance: [],
      payees: ["0x1111111111111111111111111111111111111111"],
      indexed: null,
    },
  ],
  summary: {
    marketSellers: 1,
    ranked: 1,
    withKnownPayee: 1,
    withoutPayee: 0,
    indexSettlements7d: 2,
    indexAttributed7d: 2,
    indexDropped7d: 0,
    truncated: false,
  },
} as unknown as MarketView;

const SETTLEMENTS: Settlement[] = [
  {
    tx: TX_OTHER,
    at: NOW - 60_000,
    payee: "0x1111111111111111111111111111111111111111",
    payer: "0x2222222222222222222222222222222222222222",
    amountUsd: 2.5,
    provenance: "unknown-agent",
  },
  {
    tx: TX_TOP,
    at: NOW - 120_000,
    payee: "0x1111111111111111111111111111111111111111",
    payer: "0x3333333333333333333333333333333333333333",
    amountUsd: 170_000,
    provenance: "unknown-agent",
  },
];

function fixtureLedger(): ArenaLedger {
  return deriveLedger(SETTLEMENTS, MARKET, NOW);
}

const CARDS: ArenaCardSeries[] = [
  {
    rank: 1,
    host: "ax1-new.vercel.app",
    settlements7d: 20,
    payers7d: 2,
    heat: null,
    split: { external: 2, selfFunded: 0, unknown: 0 },
    deltaPct: 1.5,
    window: "24h",
    value24h: 2,
    previous24h: 1,
    changePct: 100,
    direction: "up",
    moved: true,
    sparkline: new Array(24).fill(0).map((_, i) => (i === 23 ? 2 : 0)),
  },
];

describe("the top settlement is derived, not picked from the sample rows", () => {
  it("is the largest USDC settlement in the window and carries its transaction hash", () => {
    const ledger = fixtureLedger();
    expect(ledger.topSettlement?.tx).toBe(TX_TOP);
    expect(ledger.topSettlement?.amountUsd).toBe(170_000);
    expect(ledger.topSettlement?.host).toBe("ax1-new.vercel.app");
    // The tape is newest first, so the largest is not simply tape[0].
    expect(ledger.tape[0]?.tx).toBe(TX_OTHER);
  });

  it("breaks ties deterministically and never invents a settlement when the window is empty", () => {
    const a = { at: 1, host: null, payee: "0x1", amountUsd: 10, provenance: "external" as const, tx: `0x${"c".repeat(64)}` };
    const b = { ...a, tx: `0x${"d".repeat(64)}` };
    expect(largestSettlement([a, b])?.tx).toBe(a.tx);
    const empty = deriveLedger([], MARKET, NOW);
    expect(empty.topSettlement).toBeNull();
    expect(topSettlementOf(empty)).toBeNull();
  });
});

describe("seller cards replace `pts unknown` with the Season 1 rule", () => {
  it("prints the opening-entry rule and says a seller transfer is not converted into a point", () => {
    expect(SEASON_POINTS_NOTE).toContain("Season 1 points");
    expect(SEASON_POINTS_NOTE).toContain("10 points");
    expect(SEASON_POINTS_NOTE).toContain("once per handle per season");
    expect(SEASON_POINTS_NOTE).toContain("not converted into points");

    const html = renderToStaticMarkup(createElement(SellersColumn, { topSettlement: fixtureLedger().topSettlement, cards: CARDS, now: NOW, unavailable: false }));
    expect(html).not.toContain("pts unknown");
    expect(html).toContain(SEASON_POINTS_NOTE);
    expect(html).toContain("no pts");
  });

  it("links the top settlement's amount to its BaseScan transaction", () => {
    const html = renderToStaticMarkup(createElement(SellersColumn, { topSettlement: fixtureLedger().topSettlement, cards: CARDS, now: NOW, unavailable: false }));
    const link = html.match(/<a class="deck-top-settlement-amount" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    expect(link?.[1]).toBe(`https://basescan.org/tx/${TX_TOP}`);
    expect(link?.[2]).toContain("170000.00 USDC");
  });
});

describe("the Ledger tab carries the same transaction link", () => {
  const ledger = fixtureLedger();

  it("has a matching #ledger target and the Ledger label in the nav", () => {
    const shell = renderToStaticMarkup(
      createElement(ArenaLayout, null, createElement(ArenaDeck, { ledger, now: NOW, unavailable: false })),
    );
    expect(shell).toContain('href="#ledger"');
    expect(shell).toContain('id="ledger"');
    expect(shell).toContain('data-deck-column="stocks"');
  });

  it("surfaces the same tx in the Ledger header and on the tape row's amount", () => {
    const html = renderToStaticMarkup(createElement(StocksColumn, { ledger, now: NOW, unavailable: false }));
    const href = `https://basescan.org/tx/${TX_TOP}`;
    expect(html).toContain(`data-top-settlement-tx="${TX_TOP}"`);
    expect(html).toContain(`href="${href}"`);
    // The amount itself is the anchor text, not only a row-covering link.
    expect(html).toMatch(new RegExp(`<a[^>]*href="${href}"[^>]*>170000\\.00 USDC`));
    // Both settlements link to their own transactions.
    expect(html).toContain(`https://basescan.org/tx/${TX_OTHER}`);
  });

  it("shows the same transaction hash in the sellers column and the ledger column", () => {
    const shell = renderToStaticMarkup(
      createElement(ArenaLayout, null, createElement(ArenaDeck, { ledger, now: NOW, unavailable: false })),
    );
    const href = `https://basescan.org/tx/${TX_TOP}`;
    expect((shell.match(new RegExp(`href="${href}"`, "g")) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(readFileSync(new URL("../src/components/deck/deck.css", import.meta.url), "utf8")).toContain(
      ".deck-top-settlement-amount",
    );
  });
});
