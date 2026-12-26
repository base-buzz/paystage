import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CalloutsColumn } from "@/components/deck/CalloutsColumn";
import { StocksColumn, VerdictTicker } from "@/components/deck/StocksColumn";
import { deriveCardSeries } from "@/lib/arena-card-series";
import { parseLoopBoard, type LoopBoard } from "@/lib/arena-loop-contract";
import type { ArenaLedger, ArenaCard } from "@/lib/arena";
import type { MarketView, Settlement } from "@/lib/board-model";

const NOW = Date.parse("2026-12-14T06:00:00Z");
const HOUR = 3_600_000;

function card(over: Partial<ArenaCard> = {}): ArenaCard {
  return {
    rank: 1,
    host: "seller.example",
    settlements7d: 10,
    payers7d: 1,
    heat: null,
    split: { external: 1, selfFunded: 0, unknown: 0 },
    deltaPct: 1,
    ...over,
  };
}

function market(): MarketView {
  return {
    rows: [
      { rank: 1, host: "seller.example", payees: ["0xAAA"], settlements7d: 10, payers7d: 1, heat: null },
      { rank: 2, host: "flat.example", payees: ["0xBBB"], settlements7d: 0, payers7d: 0, heat: null },
    ],
  } as unknown as MarketView;
}

function settlement(at: number, payee = "0xaaa"): Settlement {
  return { at, payee, host: "seller.example", amountUsd: 0.01, provenance: "external", tx: `0x${at}` } as unknown as Settlement;
}

describe("#1098 — the card figure is derived from stored settlements", () => {
  it("counts the last 24h and the previous 24h, and returns 24 fixed buckets", () => {
    const out = deriveCardSeries([card()], market(), [settlement(NOW - 1 * HOUR), settlement(NOW - 2 * HOUR), settlement(NOW - 30 * HOUR)], NOW);
    expect(out).toHaveLength(1);
    expect(out[0]!.sparkline).toHaveLength(24);
    expect(out[0]!.value24h).toBe(2);
    expect(out[0]!.previous24h).toBe(1);
    expect(out[0]!.changePct).toBe(100);
    expect(out[0]!.direction).toBe("up");
    expect(out[0]!.moved).toBe(true);
  });

  it("says a card has not moved instead of inventing a flat percentage", () => {
    const out = deriveCardSeries([card({ host: "flat.example" })], market(), [], NOW);
    expect(out[0]!.value24h).toBe(0);
    expect(out[0]!.previous24h).toBe(0);
    expect(out[0]!.changePct).toBeNull();
    expect(out[0]!.moved).toBe(false);
  });
});

const BOARD_RAW = {
  generated_at: new Date(NOW).toISOString(),
  readiness: { ok: true, reason: null },
  tabs: {
    new: {
      available: true,
      n: 1,
      rows: [
        {
          row_id: 1150,
          title: "Re-probe the status-400 hosts",
          state: "queued",
          kind: "product",
          repo: "ops",
          age_minutes: 120,
          figure: {
            label: "events",
            value: 3,
            previous: 1,
            delta_pct: 200,
            direction: "up",
            moved: true,
            sparkline: new Array(24).fill(0).map((_, i) => (i === 23 ? 3 : 0)),
          },
          next_action: { kind: "take", href: "/admin?tab=queue&row=1150", command: "node bin/lane-spawn.mjs --row 1150 --repo ops", preset: "ops" },
        },
      ],
    },
    one_condition_from_done: { available: false, n: null, reason: "loop.explain_ready did not answer", rows: [] },
    closed: { available: true, n: 0, rows: [] },
  },
  ticker: [
    { id: 2, at: new Date(NOW - 60_000).toISOString(), verdict: "closed", row_id: 1142, title: "Give the loop an unblock path", reason: "shipped" },
    { id: 1, at: new Date(NOW - 120_000).toISOString(), verdict: "refused", row_id: 1149, title: "A refused lane", reason: "short host" },
  ],
};

const BOARD: LoopBoard = parseLoopBoard(BOARD_RAW)!;

describe("#1098 — the tabs are queries and the take action is on the card", () => {
  it("parses a board and keeps the three tab keys", () => {
    expect(BOARD.tabs.new.n).toBe(1);
    expect(BOARD.tabs.oneConditionFromDone.available).toBe(false);
    expect(BOARD.tabs.oneConditionFromDone.n).toBeNull();
    expect(BOARD.tabs.closed.n).toBe(0);
  });

  it("renders new / one condition from done / closed as tabs, not labels", () => {
    const html = renderToStaticMarkup(createElement(CalloutsColumn, { board: BOARD, reason: null, now: NOW }));
    expect(html).toContain(">new<");
    expect(html).toContain(">one condition from done<");
    expect(html).toContain(">closed<");
    expect(html).toContain("#1150");
    expect(html).toContain("data-take-row=\"1150\"");
    expect(html).toContain("data-lane-preset=\"ops\"");
    expect(html).toContain("3 events · 24h");
  });

  it("says the middle tab is unavailable when explain_ready did not answer, never a zero", () => {
    const html = renderToStaticMarkup(
      createElement(CalloutsColumn, {
        board: { ...BOARD, tabs: { ...BOARD.tabs, new: { ...BOARD.tabs.new, available: false, reason: "no session" } } },
        reason: null,
        now: NOW,
      }),
    );
    expect(html).toContain("no session");
  });
});

describe("#1098 — the verdict ticker is on the right rail, newest first", () => {
  it("lists closures and refusals with row ids and times", () => {
    const html = renderToStaticMarkup(createElement(VerdictTicker, { board: BOARD, reason: null, now: NOW }));
    expect(html).toContain("#1142");
    expect(html).toContain("#1149");
    expect(html.indexOf("#1142")).toBeLessThan(html.indexOf("#1149"));
    expect(html).toContain("data-verdict=\"closed\"");
    expect(html).toContain("data-verdict=\"refused\"");
  });

  it("renders the ticker above the settlement tape in the rail", () => {
    const ledger: ArenaLedger = { settlements: 0, grossUsd: 0, externalUsd: 0, selfFundedUsd: 0, unknownUsd: 0, tape: [] };
    const html = renderToStaticMarkup(createElement(StocksColumn, { ledger, now: NOW, unavailable: false, board: BOARD }));
    expect(html).toContain("data-verdict-ticker=\"live\"");
    expect(html.indexOf("data-verdict-ticker")).toBeLessThan(html.indexOf("no USDC settlement in the window"));
  });
});
