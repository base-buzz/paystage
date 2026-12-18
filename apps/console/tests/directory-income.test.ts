import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DirectoryIncomeTable } from "@/components/board-site/DirectoryIncomeTable";
import {
  DIRECTORY_INCOME,
  directoryIncomeTotals,
  incomeDate,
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
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1288 the directory-income table carries six paid x402 directories", () => {
  it("has six rows, each with a decoded payTo and its figures", () => {
    expect(DIRECTORY_INCOME.directories).toHaveLength(6);
    for (const row of DIRECTORY_INCOME.directories) {
      expect(row.host).toMatch(/\S/);
      expect(row.payTo).toMatch(/^0x[0-9a-fA-F]{40}$/);
      expect(row.transfers).toBeGreaterThan(0);
      expect(row.payers).toBeGreaterThan(0);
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
    const page = readFileSync(
      new URL("../src/app/board-site/page.tsx", import.meta.url),
      "utf8",
    );
    expect(page).toContain("DirectoryIncomeTable");
    expect(page).toMatch(/<MarketTable[^>]*\/>\s*<DirectoryIncomeTable\s*\/>/);
  });
});
