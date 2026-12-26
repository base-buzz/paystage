import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HeadlineFigure } from "@/components/board-site/HeadlineFigure";
import { InflowBandPanel } from "@/components/board-site/InflowBandPanel";
import type { MarketView } from "@/lib/board-model";
import {
  INFLOW_CAPTURE,
  INFLOW_EXCLUSION,
  NON_RECEIVABLE_INFLOW_ROWS,
  PAYABLE_INFLOW_ROWS,
  inflowTotals,
  topInflowRows,
} from "@/lib/market-inflow";
import {
  NON_RECEIVABLE_LIST_COUNT,
  NON_RECEIVABLE_PAYEES,
  formatIncomeExclusion,
  incomeExcludingNonReceivable,
  isNonReceivablePayee,
  namesNonReceivablePayee,
} from "@/lib/non-receivable";
import { PAYEE_CLUSTERS, incomeExclusionSentence } from "@/lib/payee-clusters";

/**
 * #1788 / R725 — the zero address and the non-receivable set are never income.
 *
 * The failure this pins: the 2026-12-20 capture's `income7dUsd` sums to $563,701,967 over 6,081
 * host rows, and $562,703,952 of it (99.8%) is `api.cleave.fi`, whose payee is the non-receivable
 * zero address. A page that sums the field without excluding that set publishes a burn address as
 * the market's income. These assertions hold the four promises:
 *
 *   1. the exclusion is a payee rule from the shared non-receivable list;
 *   2. a fixture with a large zero-payee host drops it from the total and lists it as excluded;
 *   3. the headline prints the income excl. non-receivable beside the excluded amount;
 *   4. the band totals and the payee-cluster artefact both use the same exclusion.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const ZERO = "0x0000000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dead";
const SELLER = "0x7a20d99307172d8f6b80bf1e904bbf069c31c131";

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function marketStub(withKnownPayee = 27, ranked = 3787): MarketView {
  return {
    now: Date.parse("2026-12-09T00:00:00Z"),
    source: {
      source: "x402 Observatory",
      capturedOn: "2026-12-01",
      generatedAt: "2026-11-30T22:00:37.633Z",
      windowDays: 7,
      definition: "USDC transfers to payout addresses over 7 days",
    },
    rows: [],
    summary: {
      marketSellers: ranked,
      ranked,
      withKnownPayee,
      withoutPayee: ranked - withKnownPayee,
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

describe("#1788 the non-receivable set is the evaluator's, not a second list", () => {
  it("classifies the zero address and the burn sentinel in any case, and no ordinary seller", () => {
    expect(isNonReceivablePayee(ZERO)).toBe(true);
    expect(isNonReceivablePayee(ZERO.toUpperCase().replace("0X", "0x"))).toBe(true);
    expect(isNonReceivablePayee(DEAD)).toBe(true);
    expect(isNonReceivablePayee(SELLER)).toBe(false);
    expect(isNonReceivablePayee(null)).toBe(false);
    expect(isNonReceivablePayee("")).toBe(false);
  });

  it("reuses the list the deny-list manifest publishes", () => {
    expect(NON_RECEIVABLE_PAYEES).toContain(ZERO);
    expect(NON_RECEIVABLE_PAYEES).toContain(DEAD);
    expect(NON_RECEIVABLE_PAYEES).toHaveLength(NON_RECEIVABLE_LIST_COUNT);
  });

  it("drops a host whole when any advertised payee is non-receivable", () => {
    expect(namesNonReceivablePayee([SELLER, DEAD])).toBe(true);
    expect(namesNonReceivablePayee([SELLER])).toBe(false);
  });
});

describe("#1788 a zero-payee host with a large inflow is excluded and listed", () => {
  const fixture = JSON.parse(
    readFileSync(join(HERE, "fixtures", "zero-payee-large-inflow.json"), "utf8"),
  ) as {
    rows: Array<{ host: string; payee: string; payees: string[]; incomeUsd: number }>;
  };

  it("drops api.cleave.fi's $562.7M from the total and keeps every receivable row", () => {
    const result = incomeExcludingNonReceivable(fixture.rows);
    expect(result.excludedRows.map((row) => row.host)).toEqual(["api.cleave.fi"]);
    expect(result.includedRows.map((row) => row.host)).toEqual(["developers.ethos.network", "small.example"]);
    expect(result.includedSumUsd).toBe(391532.94);
    expect(result.excludedSumUsd).toBe(562703951.94);
    expect(result.rawSumUsd).toBe(563095484.88);
    expect(result.includedRows.every((row) => !isNonReceivablePayee(row.payee))).toBe(true);
  });

  it("states the excluded amount beside the total with the host named", () => {
    const result = incomeExcludingNonReceivable(fixture.rows);
    const line = formatIncomeExclusion({
      totalUsd: result.includedSumUsd,
      excludedUsd: result.excludedSumUsd,
      rawSumUsd: result.rawSumUsd,
      excludedShareOfRawSum: result.excludedShareOfRawSum,
      excludedHosts: result.excludedRows,
    });
    expect(line).toContain("income excl. non-receivable $391,533");
    expect(line).toContain("excluded $562.7M");
    expect(line).toContain("zero address");
    expect(line).toContain("api.cleave.fi");
    expect(line).toContain("raw host sum");
  });

  it("de-duplicates an identical per-payee value once, and still excludes the sink", () => {
    const rows = [
      { host: "one.example", payee: SELLER, payees: [SELLER], incomeUsd: 20 },
      { host: "two.example", payee: SELLER, payees: [SELLER], incomeUsd: 20 },
      { host: "burn.example", payee: ZERO, payees: [ZERO], incomeUsd: 99 },
    ];
    const result = incomeExcludingNonReceivable(rows);
    expect(result.includedSumUsd).toBe(40);
    expect(result.dedupedIncludedUsd).toBe(20);
    expect(result.excludedSumUsd).toBe(99);
    expect(result.rawSumUsd).toBe(139);
  });
});

describe("#1788 the committed 2026-12-20 capture and cluster record exclude the sink", () => {
  it("keeps api.cleave.fi out of the payable rows and the band total", () => {
    const cleave = INFLOW_CAPTURE.providers.find((row) => row.host === "api.cleave.fi");
    expect(cleave).toBeDefined();
    expect(cleave?.payee).toBe(ZERO);
    expect(cleave?.income7dUsd).toBeGreaterThan(500_000_000);
    expect(NON_RECEIVABLE_INFLOW_ROWS.some((row) => row.host === "api.cleave.fi")).toBe(true);
    expect(PAYABLE_INFLOW_ROWS.some((row) => row.host === "api.cleave.fi")).toBe(false);
    expect(INFLOW_EXCLUSION.excludedSumUsd).toBeGreaterThanOrEqual(562_703_951.94);
    expect(INFLOW_EXCLUSION.rawSumUsd).toBeCloseTo(563_701_967.48, 2);

    const totals = inflowTotals();
    expect(totals.hosts).toBe(PAYABLE_INFLOW_ROWS.length);
    const payableSum = PAYABLE_INFLOW_ROWS.reduce((sum, row) => sum + row.income7dUsd, 0);
    expect(totals.summedUsd).toBeCloseTo(payableSum, 2);
    expect(totals.summedUsd).toBeLessThan(INFLOW_EXCLUSION.rawSumUsd - 500_000_000);
    expect(topInflowRows(5, INFLOW_CAPTURE.providers).some((row) => row.host === "api.cleave.fi")).toBe(false);
  });

  it("keeps the non-receivable payees out of every cluster and publishes the excluded total", () => {
    expect(PAYEE_CLUSTERS.income7dUsd.totalUsd).toBeCloseTo(705_049.51, 2);
    expect(PAYEE_CLUSTERS.income7dUsd.rawHostSumUsd).toBeCloseTo(563_701_967.48, 2);
    expect(PAYEE_CLUSTERS.income7dUsd.excludedUsd).toBeCloseTo(562_703_951.94, 2);
    expect(PAYEE_CLUSTERS.excluded.some((row) => row.host === "api.cleave.fi")).toBe(true);
    expect(PAYEE_CLUSTERS.topClusters.flatMap((row) => row.payees).some(isNonReceivablePayee)).toBe(false);
    expect(PAYEE_CLUSTERS.income7dUsd.totalUsd).toBeLessThan(PAYEE_CLUSTERS.income7dUsd.rawHostSumUsd / 100);
    const sentence = incomeExclusionSentence();
    expect(sentence).toContain("income excl. non-receivable $705,050");
    expect(sentence).toContain("excluded $562.7M");
    expect(sentence).toContain("zero address");
    expect(sentence).toContain("api.cleave.fi");
  });
});

describe("#1788 the page prints the excl-sink total with the excluded amount beside it", () => {
  it("renders the headline exclusion line and the excluded host list", () => {
    const html = renderToStaticMarkup(createElement(HeadlineFigure, { market: marketStub() }));
    const text = textOf(html);
    expect(html).toContain("data-income-exclusion");
    expect(html).toContain('data-excluded-host="api.cleave.fi"');
    expect(text).toContain("income excl. non-receivable $705,050");
    expect(text).toContain("excluded $562.7M");
    expect(text).toContain("zero address");
    expect(text).toContain("api.cleave.fi");
    expect(text).toContain("raw host sum");
    expect(text).toContain("de-duplicated USDC inflow");
  });

  it("renders the band's excluded rows and never lists the sink among the top inflows", () => {
    const html = renderToStaticMarkup(createElement(InflowBandPanel));
    const text = textOf(html);
    expect(text).toContain("Non-receivable payees are not income");
    expect(text).toContain("Non-receivable excluded before the band");
    expect(text).toContain("api.cleave.fi $562.7M");
    expect(text).toContain("zero address");
    expect(text).toContain("raw host sum");
    // Named in the exclusion sentence and in the excluded list; never a row of the top-inflow table.
    expect(text.match(/api\.cleave\.fi/g) ?? []).toHaveLength(2);
    expect(html).not.toContain('data-row-key="api.cleave.fi"');
  });

  it("points the page and the total consumers at the shared helper", () => {
    const read = (path: string) => readFileSync(join(HERE, "..", path), "utf8");
    expect(read("src/lib/market-inflow.ts")).toContain("incomeExcludingNonReceivable");
    expect(read("src/lib/market-inflow.ts")).toContain("for (const row of excluded.includedRows)");
    expect(read("src/components/board-site/HeadlineFigure.tsx")).toContain("formatIncomeExclusion");
    expect(read("src/app/market/payees/page.tsx")).toContain("incomeExclusionSentence()");
  });
});
