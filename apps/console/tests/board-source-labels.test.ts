import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BoardLivePipeline } from "@/components/board-site/BoardLivePipeline";
import { BoardArena, ReplayPanel } from "@/components/board-site/BoardArena";
import { ProbeTabContent } from "@/components/board-site/BoardSections";
import { MarketTabContent } from "@/components/board-site/MarketSections";
import {
  BOARD_INDEX_WINDOW,
  BOARD_SOURCES,
  OBSERVATORY_CAPTURE_DATE,
  arenaSourceLegend,
  arenaTabLabel,
  marketSourceLegend,
  probeSourceLegend,
} from "@/lib/board-source";
import {
  deriveBoard,
  deriveMarket,
  probeTabLabel,
  type Settlement,
  type Seller,
} from "@/lib/board-model";
import { marketSellers, marketTabLabel } from "@/lib/listings";
import { selectReplay } from "@/lib/board-arena";

/**
 * **#1093: the board's two sources and our probe are labelled in markup, not only in hover titles.**
 *
 * A visitor cannot hover a `title`, and an agent reading the page cannot hover at all. This test renders the three
 * tabs (server-side; the page is a server component), walks every numeric `<td>`/`<dd>` cell, and fails when one loses
 * its `data-source`, when an observatory/probe cell loses its capture date, or when a tab loses its legend.
 *
 * The tab labels are asserted from the same helpers the page renders, so a label that stops naming its source fails
 * here rather than only in a browser.
 */
const NOW = Date.parse("2026-12-24T12:00:00Z");
const ALPHA = "0x1111111111111111111111111111111111111111";

const SELLER: Seller = {
  host: "alpha.test",
  category: "data",
  mpp: null,
  payees: [ALPHA],
  prices: [0.001],
  priceMin: 0.001,
  priceMax: 0.001,
  routes: 1,
  route: "/x",
  verifiedOn: "2026-11-27",
  probeStatus: "verified",
};

const SETTLEMENT: Settlement = {
  tx: `0x${"a".repeat(64)}`,
  at: NOW - 30 * 60_000,
  payee: ALPHA,
  payer: `0x${"9".repeat(40)}`,
  amountUsd: 0.001,
  provenance: "our-probe",
};

const board = deriveBoard([SETTLEMENT], [SELLER], NOW);
const market = deriveMarket(marketSellers(), [], NOW);
const replay = selectReplay([SETTLEMENT], NOW)!;
const pipelineInitial = {
  cursor: "2026-12-24T11:00:00Z",
  generatedAt: "2026-12-24T11:00:00Z",
  mode: "snapshot",
  cards: [],
  totals: { transfers1h: 2, cards: 1, usdc: 0.002, addresses: 1, buyers: 1 },
};

const marketMarkup = renderToStaticMarkup(
  createElement(MarketTabContent, { market, testnetSettled: null, order: "settlements" }),
);
const probeMarkup = renderToStaticMarkup(
  createElement(ProbeTabContent, { board, marketTotal: "5,705", testnetSettled: null }),
);
const arenaMarkup = renderToStaticMarkup(createElement(BoardArena, { lastSettlementAt: SETTLEMENT.at, replay }));
const replayMarkup = renderToStaticMarkup(createElement(ReplayPanel, { selection: replay }));
const pipelineMarkup = renderToStaticMarkup(createElement(BoardLivePipeline, { initial: pipelineInitial as never }));

function attribute(attrs: string, name: string): string | null {
  const match = new RegExp(`${name}="([^"]*)"`).exec(attrs);
  return match?.[1] ?? null;
}

function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/** Walk every `<td>`/`<dd>` in the rendered markup and return the numeric ones with their attributes. */
function numericCells(html: string): { tag: string; attrs: string; text: string }[] {
  const cells: { tag: string; attrs: string; text: string }[] = [];
  for (const match of html.matchAll(/<(td|dd)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const text = textOf(match[3]);
    if (!/\d/.test(text)) continue;
    cells.push({ tag: match[1], attrs: match[2], text });
  }
  return cells;
}

/** Numeric spans/cards outside a table: amounts, counters, block height and heads. */
function numericFigures(html: string): { tag: string; attrs: string; text: string }[] {
  const figures: { tag: string; attrs: string; text: string }[] = [];
  const classes = [
    "board-pipeline-amount",
    "board-pipeline-count",
    "board-heartbeat-number",
    "board-heartbeat-heads",
    "board-ticker-amount",
    "board-sprint-count",
    "board-sprint-num",
  ];
  for (const match of html.matchAll(/<([a-z]+)\b([^>]*)>([\s\S]*?)<\/[a-z]+>/g)) {
    const cls = attribute(match[2], "class") ?? "";
    if (!classes.some((name) => cls.split(/\s+/).includes(name))) continue;
    figures.push({ tag: match[1], attrs: match[2], text: textOf(match[3]) });
  }
  return figures;
}

function assertCellsLabeled(html: string, label: string) {
  const problems: string[] = [];
  for (const cell of numericCells(html)) {
    const source = attribute(cell.attrs, "data-source");
    if (!source) {
      problems.push(`<${cell.tag}> without data-source: ${cell.text.slice(0, 80)}`);
      continue;
    }
    if (!(BOARD_SOURCES as readonly string[]).includes(source)) {
      problems.push(`<${cell.tag}> has unknown data-source="${source}": ${cell.text.slice(0, 80)}`);
    }
    if (!attribute(cell.attrs, "data-captured-at")) {
      problems.push(`<${cell.tag} data-source="${source}"> without data-captured-at: ${cell.text.slice(0, 80)}`);
    }
  }
  for (const figure of numericFigures(html)) {
    const source = attribute(figure.attrs, "data-source");
    if (!source) {
      problems.push(`<${figure.tag}> numeric figure without data-source: ${figure.text.slice(0, 80)}`);
    } else if (!(BOARD_SOURCES as readonly string[]).includes(source)) {
      problems.push(`<${figure.tag}> has unknown data-source="${source}": ${figure.text.slice(0, 80)}`);
    }
  }
  expect(problems, `${label}: every numeric cell must carry data-source (+ capture date)`).toEqual([]);
}

function assertLegend(html: string, tab: "market" | "arena" | "probe", text: string, label: string) {
  const match = new RegExp(`<p[^>]*data-source-legend="${tab}"[^>]*>([\\s\\S]*?)</p>`).exec(html);
  expect(match, `${label}: the ${tab} tab must render its source legend`).not.toBeNull();
  const legend = textOf(match?.[1] ?? "");
  expect(legend).toBe(textOf(text));
  const legendAt = html.indexOf(`data-source-legend="${tab}"`);
  const firstFigure = html.indexOf("<table");
  const firstFigureOrCard = firstFigure === -1 ? html.indexOf("board-heartbeat") : firstFigure;
  expect(legendAt, `${label}: the legend must sit above the figures`).toBeLessThan(firstFigureOrCard);
}

describe("#1093 each tab names its source and renders a legend above the figures", () => {
  it("renders the market legend with the observatory capture date", () => {
    assertLegend(marketMarkup, "market", marketSourceLegend(market.source.capturedOn), "market tab");
    expect(textOf(marketMarkup).toLowerCase()).toContain(`source: observatory-reported capture, ${OBSERVATORY_CAPTURE_DATE}`);
    expect(OBSERVATORY_CAPTURE_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("renders the arena legend with our settlements index and its window", () => {
    assertLegend(arenaMarkup, "arena", arenaSourceLegend(), "arena tab");
    expect(textOf(arenaMarkup).toLowerCase()).toContain(`source: our settlements index, ${BOARD_INDEX_WINDOW}`);
  });

  it("renders the probe legend with our probe date, and says where settlement counts come from", () => {
    assertLegend(probeMarkup, "probe", probeSourceLegend(), "probe tab");
    expect(textOf(probeMarkup).toLowerCase()).toContain("source: our probe, captured");
    expect(textOf(probeMarkup)).toContain("our settlements index");
  });

  it("makes the tab labels say which source each tab is", () => {
    expect(marketTabLabel()).toMatch(/observatory/i);
    expect(probeTabLabel(377)).toMatch(/probe/i);
    expect(arenaTabLabel()).toMatch(/settlements index/i);
  });
});

describe("#1093 every numeric cell carries data-source (and its capture date)", () => {
  it("labels every numeric cell on the market tab", () => {
    assertCellsLabeled(marketMarkup, "market tab");
  });

  it("labels every numeric cell on the probe tab", () => {
    assertCellsLabeled(probeMarkup, "probe tab");
  });

  it("labels the arena heartbeat and replay figures", () => {
    assertCellsLabeled(arenaMarkup, "arena tab");
    assertCellsLabeled(replayMarkup, "arena replay");
  });

  it("labels the live pipeline totals", () => {
    assertCellsLabeled(pipelineMarkup, "live pipeline");
  });

  it("uses only the three declared source values", () => {
    expect([...BOARD_SOURCES]).toEqual(["observatory", "settlements-index", "probe"]);
    for (const html of [marketMarkup, probeMarkup, arenaMarkup, replayMarkup, pipelineMarkup]) {
      for (const match of html.matchAll(/data-source="([^"]+)"/g)) {
        expect((BOARD_SOURCES as readonly string[]).includes(match[1])).toBe(true);
      }
    }
  });

  it("fails its own walker when a numeric cell loses data-source", () => {
    expect(() => assertCellsLabeled("<table><tr><td>42</td></tr></table>", "fixture")).toThrow();
    expect(() =>
      assertCellsLabeled('<table><tr><td data-source="observatory">42</td></tr></table>', "fixture"),
    ).toThrow();
  });
});
