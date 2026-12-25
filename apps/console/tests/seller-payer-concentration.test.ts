import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { MarketCoverage, MarketTable } from "@/components/board-site/MarketSections";
import type { MarketView } from "@/lib/board-model";
import {
  SELLER_PAYER_CONCENTRATION,
  assertSellerPayerConcentration,
  formatSellerPayerShare,
  sellerPayerConcentrationByHost,
  sellerPayerWindowLabel,
  type SellerPayerConcentrationRow,
} from "@/lib/seller-payer-concentration";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const REGISTER_FILE = join(ROOT, "apps/console/src/lib/figure-register.generated.json");

function marketStub(): MarketView {
  return {
    now: Date.parse("2026-12-09T00:00:00Z"),
    source: {
      source: "x402 Observatory",
      capturedOn: "2026-12-01",
      generatedAt: "2026-11-30T22:00:37.633Z",
      windowDays: 7,
      definition: "USDC transfers to payout addresses over 7 days",
    },
    rows: [
      {
        rank: 1,
        host: "ax1-new.vercel.app",
        name: null,
        settlements7d: 1314138,
        payers7d: 3202,
        income7dUsd: 1000,
        networks: ["eip155:8453"],
        base: true,
        checkedAt: "2026-12-01",
        provenance: ["observatory"],
        payees: ["0x7284d41b5b852f2bd4c99bdf95043d84452d299c"],
        indexed: null,
        heat: null,
        firstAt: null,
        behind: null,
      },
      {
        rank: 2,
        host: "stormstation247.com",
        name: null,
        settlements7d: 71294,
        payers7d: 1,
        income7dUsd: 100,
        networks: ["eip155:8453"],
        base: true,
        checkedAt: "2026-12-01",
        provenance: ["observatory"],
        payees: [],
        indexed: null,
        heat: null,
        firstAt: null,
        behind: null,
      },
    ],
    summary: {
      marketSellers: 2,
      ranked: 2,
      withKnownPayee: 1,
      withoutPayee: 1,
      indexSettlements7d: 0,
      indexAttributed7d: 0,
      indexDropped7d: 0,
      settledLastHour: 0,
      hot: [],
      excludedFromRanking: 0,
      truncated: false,
    },
  } as unknown as MarketView;
}

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&#x3D;/g, "=")
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1100 per-seller payer concentration", () => {
  it("publishes the committed 7-day Base cohort with its window and no invented zero", () => {
    assertSellerPayerConcentration(SELLER_PAYER_CONCENTRATION);
    expect(SELLER_PAYER_CONCENTRATION.schema).toBe("seller-payer-concentration/v1");
    expect(SELLER_PAYER_CONCENTRATION.window.chain).toBe("base");
    expect(SELLER_PAYER_CONCENTRATION.window.label).toBe("7 days");
    expect(SELLER_PAYER_CONCENTRATION.window.baseOnly).toBe(true);
    expect(SELLER_PAYER_CONCENTRATION.scope.caveat).toMatch(/Base only/);
    expect(SELLER_PAYER_CONCENTRATION.scope.caveat).toMatch(/wallets, not buyers/i);
    expect(SELLER_PAYER_CONCENTRATION.scope.notMeasured).toMatch(/not measured/);
    const byHost = sellerPayerConcentrationByHost(SELLER_PAYER_CONCENTRATION);
    const ax1 = byHost.get("ax1-new.vercel.app");
    expect(ax1).toBeTruthy();
    expect(ax1?.top1Share).toBeGreaterThan(0);
    expect((ax1?.top10Share as number) >= (ax1?.top1Share as number)).toBe(true);
    expect(byHost.get("stormstation247.com")).toBeUndefined();
    const zero = SELLER_PAYER_CONCENTRATION.rows.find((row) => row.baseTransfers === 0);
    if (zero) {
      expect(zero.top1Share).toBeNull();
      expect(zero.top10Share).toBeNull();
      expect(formatSellerPayerShare(zero.top1Share)).toBe("—");
    }
  });

  it("renders payer concentration on every seller row, with its window, and not measured outside the cohort", () => {
    const html = renderToStaticMarkup(createElement(MarketTable, { market: marketStub() }));
    const text = textOf(html);
    const byHost = sellerPayerConcentrationByHost(SELLER_PAYER_CONCENTRATION);
    const ax1 = byHost.get("ax1-new.vercel.app") as SellerPayerConcentrationRow;
    expect(text).toContain("Payer concentration · 7d");
    expect(text).toContain("top-1");
    expect(text).toContain("top-10");
    expect(text).toContain(formatSellerPayerShare(ax1.top1Share));
    expect(text).toContain(formatSellerPayerShare(ax1.top10Share));
    expect(text).toContain("not measured");
    expect(text).toContain(sellerPayerWindowLabel());
    expect(text).toContain("Base only");
    expect(text).toContain("wallets, not buyers");
    for (const row of marketStub().rows) {
      expect(html).toContain(`data-row-key="${row.host}"`);
    }
  });

  it("renames the challenges figure to Accepts concentration and never calls it bare Concentration", () => {
    const html = renderToStaticMarkup(createElement(MarketCoverage, { market: marketStub() }));
    const text = textOf(html);
    expect(html).toContain('data-metric="accepts-concentration"');
    expect(html).not.toContain('data-metric="concentration"');
    expect(text).toContain("Accepts concentration");
    expect(text).toContain("counts catalogue accepts, not payer wallets");
    expect(text).not.toMatch(/(?:^|\s)Concentration(?:\s|$)/);
  });

  it("keeps one label per definition: the two concentration figures carry distinct denominators", () => {
    const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8")) as {
      figures: Array<{ id: string; label: string; population: string; unit: string; window: string; source: string }>;
    };
    const accepts = register.figures.find((entry) => entry.id === "board.acceptsConcentration");
    const payer = register.figures.find((entry) => entry.id === "board.payerConcentration");
    expect(accepts?.label).toBe("Accepts concentration");
    expect(payer?.label).toBe("Payer concentration · 7 days");
    expect(accepts?.label).not.toBe(payer?.label);
    expect(accepts?.population).not.toBe(payer?.population);
    const byLabel = new Map<string, Set<string>>();
    for (const entry of register.figures) {
      const tuple = JSON.stringify([entry.population, entry.unit, entry.window, entry.source]);
      const set = byLabel.get(entry.label) ?? new Set();
      set.add(tuple);
      byLabel.set(entry.label, set);
    }
    const collisions = [...byLabel.entries()].filter(([, tuples]) => tuples.size > 1).map(([label]) => label);
    expect(collisions).toEqual([]);
  });
});
