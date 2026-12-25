import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DirectoryIncomeTable } from "@/components/board-site/DirectoryIncomeTable";
import {
  DIRECTORY_INCOME,
  directoryIncomeTotals,
  incomeDate,
  selfPaymentRows,
} from "@/lib/directory-income";

/**
 * #1288 — 402board's directory-income table.
 *
 * The row exists because the per-read product is the weakest directory line and the money is in submissions and
 * services. The table has to carry all six hosts, every decoded payTo, the 7-day USDC, transfers and payers, the
 * date, and two sentences a reader needs: the finding ("the read toll is the smallest line") and the footnote that
 * the census's own 7-day figures differ because they attribute across addresses and networks.
 */
function html(): string {
  return renderToStaticMarkup(createElement(DirectoryIncomeTable));
}

function text(fragment: string): string {
  return fragment
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1288 the directory-income table carries six paid x402 directories", () => {
  it("has six rows, each with a decoded payTo and its figures", () => {
    expect(DIRECTORY_INCOME.directories).toHaveLength(6);
    for (const row of DIRECTORY_INCOME.directories) {
      expect(row.host).toMatch(/\S/);
      expect(row.payTo).toMatch(/^0x[0-9a-fA-F]{40}$/);
      expect(row.transfers7d).toBeGreaterThan(0);
      expect(row.payers7d).toBeGreaterThan(0);
      expect(row.usdc).toBeGreaterThan(0);
    }
    expect(new Set(DIRECTORY_INCOME.directories.map((row) => row.payTo.toLowerCase())).size).toBe(6);
  });

  it("matches R394's measured total: 1,341 transfers and $155.28 across the six", () => {
    const totals = directoryIncomeTotals();
    expect(totals.directories).toBe(6);
    expect(totals.transfers).toBe(1341);
    expect(totals.usdc).toBe(155.28);
    expect(totals.allPaid).toBe(true);
  });

  it("renders all six hosts, their full payTo addresses and the total", () => {
    const markup = html();
    for (const row of DIRECTORY_INCOME.directories) {
      expect(markup).toContain(`data-directory-host="${row.host}"`);
      expect(markup).toContain(row.payTo);
    }
    expect((markup.match(/data-directory-host="/g) ?? []).length).toBe(6);
    expect(text(markup)).toContain("1,341");
    expect(text(markup)).toContain("$155.28");
  });

  it("states the date and the finding sentence", () => {
    const rendered = text(html());
    expect(incomeDate()).toBe("2026-12-15");
    expect(rendered).toContain("2026-12-15");
    expect(rendered).toContain(DIRECTORY_INCOME.window.start);
    expect(rendered).toContain(DIRECTORY_INCOME.window.end);
    expect(rendered).toContain("the read toll is the smallest line");
    expect(rendered).toContain("All 6 directories received USDC in the window");
  });

  it("carries the footnote about why the census 7-day figures differ", () => {
    const rendered = text(html());
    expect(rendered).toMatch(/census(?:\u2019|')s 7-day figures differ/i);
    expect(rendered).toMatch(/attributes across\s+addresses and networks/i);
  });

  it("is rendered by the 402board home page on the market tab", () => {
    // The market tab's figures moved into MarketSections' MarketTabContent so the tab can carry its source
    // legend above them (#1093); the table must still sit directly below the market table in that tab.
    const tab = readFileSync(
      new URL("../src/components/board-site/MarketSections.tsx", import.meta.url),
      "utf8",
    );
    expect(tab).toContain("DirectoryIncomeTable");
    expect(tab).toMatch(/<MarketTable[^>]*\/>\s*<DirectoryIncomeTable\s*\/>/);
  });
});

describe("#1314 the directory-income table carries payer counts and the overlap line", () => {
  it("carries R401's per-row payers, overlapping payers, top-payer share and self-payment flag", () => {
    const expected: Record<
      string,
      { payers: number; overlap: number; topShare: number; self: boolean }
    > = {
      "www.x402scan.com": { payers: 18, overlap: 4, topShare: 32, self: false },
      "402registry.com": { payers: 10, overlap: 2, topShare: 55, self: false },
      "registry.frames.ag": { payers: 4, overlap: 0, topShare: 90, self: true },
      "x402.agentindex.world": { payers: 10, overlap: 4, topShare: 48, self: false },
      "bazaar.agentexchange.work": { payers: 10, overlap: 4, topShare: 53, self: false },
      "api.nohumans.directory": { payers: 18, overlap: 0, topShare: 81, self: false },
    };
    expect(DIRECTORY_INCOME.directories.map((row) => row.host).sort()).toEqual(
      Object.keys(expected).sort(),
    );
    for (const row of DIRECTORY_INCOME.directories) {
      expect(typeof row.selfPayment).toBe("boolean");
      expect(row.payersInMoreThanOneDirectory).toBe(expected[row.host].overlap);
      expect(row.topPayerSharePct).toBe(expected[row.host].topShare);
      expect(row.selfPayment).toBe(expected[row.host].self);
      expect(row.payersInMoreThanOneDirectory).toBeGreaterThanOrEqual(0);
      expect(row.payersInMoreThanOneDirectory).toBeLessThanOrEqual(row.payers7d);
      expect(row.topPayerSharePct).toBeGreaterThan(0);
      expect(row.topPayerSharePct).toBeLessThanOrEqual(100);
    }
  });

  it("agrees with R401: 61 distinct payers, 70 directory appearances, 5 payers in >1 directory, 9 repeat links", () => {
    const totals = directoryIncomeTotals();
    const overlap = DIRECTORY_INCOME.overlap;
    expect(totals.payerDirectoryAppearances).toBe(70);
    expect(overlap.payerDirectoryAppearances).toBe(70);
    expect(totals.payerDirectoryAppearances).toBe(overlap.payerDirectoryAppearances);
    expect(overlap.distinctPayers).toBe(61);
    expect(overlap.payersInMoreThanOneDirectory).toBe(5);
    expect(overlap.repeatLinks).toBe(overlap.payerDirectoryAppearances - overlap.distinctPayers);
    expect(overlap.repeatLinks).toBe(9);
    expect(overlap.multiDirectoryTotalUsd).toBe(0.32);
    expect(overlap.largestMultiDirectoryPayerUsd).toBe(0.12);
    expect(overlap.noWalletPaysAllSix).toBe(true);
    expect(totals.multiDirectoryPayerAppearances).toBe(14);
  });

  it("flags exactly one self-payment: frames' own payTo paying itself $1.25 across 5 transfers", () => {
    const selfRows = selfPaymentRows();
    expect(selfRows).toHaveLength(1);
    expect(selfRows[0].host).toBe("registry.frames.ag");
    expect(selfRows[0].selfPaymentUsd).toBe(1.25);
    expect(selfRows[0].selfPaymentTransfers).toBe(5);
    const totals = directoryIncomeTotals();
    expect(totals.selfPayments).toBe(1);
    expect(totals.selfPaymentUsd).toBe(1.25);
  });

  it("renders every row's payer count, overlap count, top-payer share and self-payment flag", () => {
    const markup = html();
    const rendered = text(markup);
    expect(rendered).toContain("Payers >1 directory");
    expect(rendered).toContain("Top-payer share");
    expect(rendered).toContain("Self-payment");
    for (const row of DIRECTORY_INCOME.directories) {
      expect(markup).toContain(`data-directory-host="${row.host}"`);
      expect(markup).toContain(`data-top-payer-share="${row.topPayerSharePct}"`);
      expect(markup).toContain(`data-self-payment="${row.selfPayment ? "true" : "false"}"`);
    }
    expect((markup.match(/data-self-payment="true"/g) ?? []).length).toBe(1);
    expect((markup.match(/data-self-payment="false"/g) ?? []).length).toBe(5);
  });

  it("renders the overlap line, the date and window, and the wallet-not-person copy", () => {
    const rendered = text(html());
    expect(rendered).toContain(
      "no buyer cohort yet — 5 of 61 payers pay more than one, together $0.32",
    );
    expect(rendered).toContain("largest $0.12");
    expect(rendered).toContain("no wallet pays all six");
    expect(rendered).toContain("1 self-payment");
    expect(rendered).toContain("$1.25");
    expect(rendered).toContain("A payer is a wallet, not a person.");
    expect(rendered).toContain("2026-12-15");
    expect(rendered).toContain(DIRECTORY_INCOME.window.start);
    expect(rendered).toContain(DIRECTORY_INCOME.window.end);
    expect(rendered).toContain("3,024,000");
  });
});
