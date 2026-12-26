import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BoardCategories } from "@/components/board-site/BoardCategories";
import {
  BOARD_CATEGORIES,
  CATEGORY_CAPTURE,
  STOCK_EQUITY_RWA,
  categoryHostName,
  categoryVolumeSentence,
  formatCategoryPrice,
  formatCategoryShare,
  formatCategoryUsd,
  tokenizedEquityRows,
  type CategoryHostRow,
} from "@/lib/board-categories";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";

/**
 * #1271 — the stock/equity/RWA category on 402board.
 *
 * These assertions read the committed artefact and render the same component the /categories page
 * renders, so a regenerated capture changes the expected strings rather than being silently accepted.
 */
function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

function text(fragment: string): string {
  return fragment
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const rendered = html(createElement(BoardCategories));
const visible = text(rendered);

describe("#1271 the committed category is the 16-host stock/equity/RWA cohort", () => {
  it("carries the capture date, population and the selection rule", () => {
    expect(BOARD_CATEGORIES.schema).toBe("paystage.board-categories/1");
    expect(CATEGORY_CAPTURE.at).toBe("2026-12-13");
    expect(CATEGORY_CAPTURE.providers).toBe(5635);
    expect(STOCK_EQUITY_RWA.label).toBe("stock/equity/RWA");
    expect(STOCK_EQUITY_RWA.hosts).toHaveLength(16);
    expect(STOCK_EQUITY_RWA.totals.hosts).toBe(16);
  });

  it("derives both measured volumes from the rows and keeps the capture date beside them", () => {
    expect(STOCK_EQUITY_RWA.totals.transfers7d).toBe(798);
    expect(STOCK_EQUITY_RWA.totals.payers7d).toBe(106);
    expect(STOCK_EQUITY_RWA.totals.income7dUsd).toBe(47.795875);
    expect(formatCategoryUsd(STOCK_EQUITY_RWA.totals.income7dUsd)).toBe("$47.80");
    expect(formatCategoryShare(STOCK_EQUITY_RWA)).toBe("0.28%");
    const sentence = categoryVolumeSentence(STOCK_EQUITY_RWA);
    expect(sentence).toContain("798 transfers");
    expect(sentence).toContain("$47.80");
    expect(sentence).toContain("2026-12-13");
  });

  it("sums the host rows to the published totals", () => {
    const rows = STOCK_EQUITY_RWA.hosts;
    expect(rows.reduce((sum, row) => sum + row.transfers7d, 0)).toBe(STOCK_EQUITY_RWA.totals.transfers7d);
    expect(rows.reduce((sum, row) => sum + row.payers7d, 0)).toBe(STOCK_EQUITY_RWA.totals.payers7d);
    expect(rows.reduce((sum, row) => sum + row.income7dUsd, 0)).toBeCloseTo(STOCK_EQUITY_RWA.totals.income7dUsd, 6);
    expect(new Set(rows.map((row) => row.host)).size).toBe(rows.length);
  });

  it("names the one endpoint that names tokenized equities", () => {
    const rows = tokenizedEquityRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].host).toBe("x402-accelerometer-feed.fly.dev");
    expect(rows[0].name).toBe("ST0x Tokenized Equities");
    expect(rows[0].transfers7d).toBe(8);
    expect(formatCategoryPrice(rows[0].priceUsd)).toBe("$0.001");
  });
});

describe("#1271 /categories renders the category, its 16 hosts and both dated volumes", () => {
  it("shows the category label, host count and both volume values", () => {
    expect(visible).toContain("stock/equity/RWA");
    expect(visible).toContain("16 hosts");
    expect(visible).toContain("0.28% of 5,635 providers");
    expect(visible).toContain("798 transfers in 7 days");
    expect(visible).toContain("$47.80 USDC inflow in 7 days");
    expect(visible).toContain("observatory capture 2026-12-13");
  });

  it("lists every one of the 16 hosts, including the zero-transfer rows", () => {
    for (const row of STOCK_EQUITY_RWA.hosts) {
      expect(visible).toContain(row.host);
    }
    expect(visible).toContain("navigator-stocks.up.railway.app");
    expect(visible).toContain("rwa-data-api.dave-a-bear.workers.dev");
  });

  it("names the tokenized-equity endpoint as such in its own block", () => {
    const block = rendered.match(/<aside[^>]*data-tokenized-equity[\s\S]*?<\/aside>/)?.[0] ?? "";
    expect(block).not.toBe("");
    const blockText = text(block);
    expect(blockText).toContain("The tokenized-equity endpoint");
    expect(blockText).toContain("x402-accelerometer-feed.fly.dev");
    expect(blockText).toContain("ST0x Tokenized Equities");
    expect(blockText).toContain("8 transfers in 7 days");
  });

  it("links both measured volumes to the source and dates each with a time element", () => {
    const volumeLinks = [...rendered.matchAll(/<a[^>]*class="bs-cat-volume"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
    expect(volumeLinks).toHaveLength(2);
    expect(volumeLinks.every((href) => href === CATEGORY_CAPTURE.source)).toBe(true);
    expect(rendered).toContain(`<time dateTime="${CATEGORY_CAPTURE.at}">${CATEGORY_CAPTURE.at}</time>`);
  });

  it("labels the transfer figure as the shared relative index, not settled value", () => {
    expect(visible).toContain(TRANSFERS_INDEX_LABEL);
    expect(visible).toContain("not a chain-verifiable transaction count or settled value");
  });

  it("states an absent name and an absent price instead of leaving a cell blank", () => {
    const row: CategoryHostRow = {
      host: "example.test",
      name: null,
      live: true,
      checkedAt: "2026-12-07T00:00:00Z",
      priceUsd: null,
      transfers7d: 0,
      payers7d: 0,
      income7dUsd: 0,
      networks: [],
      payoutAddressShared: false,
      lastCheck: null,
    };
    expect(categoryHostName(row)).toBe("name not stated");
    expect(formatCategoryPrice(row.priceUsd)).toBe("price not stated");
  });
});
