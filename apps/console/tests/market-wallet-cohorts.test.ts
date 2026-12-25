import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import ChainSplitPage from "@/app/market/chain-split/page";
import { WalletCohortTable } from "@/components/WalletCohortTable";
import PAYER from "@/lib/market-payer-concentration.generated.json";
import PAYEES from "@/lib/market-payees.generated.json";
import {
  HIGH_REPEAT_COLUMN_LABEL,
  HIGH_REPEAT_MIN_TRANSFERS,
  REPEAT_SOURCE,
  assertCohortsReconcile,
  assertHighRepeatThresholdStated,
  assertWalletCohortTraceable,
  payeeMarketRepeatRows,
  repeatSource,
  walletCohortTotals,
  type RepeatSellerRow,
  type WalletCohortTotals,
} from "@/lib/market-repeat-payers";
import type { PayerApp } from "@/lib/market-payer-concentration";

/**
 * #971 — the wallet-cohort table (one-off / repeat / high-repeat) must be a view of the #970 rows,
 * and every rendered count must carry its population and capture date.
 *
 * The tests are two-sided:
 *  - the rendered /market/payees table is parsed row by row: exactly the measured subset, a totals
 *    row, three cohort cells per row, and each cell carries its population and the artefact date;
 *  - the guard is driven red with a fabricated row whose cohorts do not sum, whose high-repeat is not
 *    a subset of repeat, whose source is missing, or a not-measurable row carrying a cohort number.
 */

const SOURCE_PATH = "apps/console/src/lib/market-payer-concentration.generated.json";

function fabricatedRow(overrides: Partial<RepeatSellerRow> = {}): RepeatSellerRow {
  return {
    seller: "fabricated.example",
    hosts: ["fabricated.example"],
    payoutAddress: "0x0000000000000000000000000000000000000001",
    status: "measured",
    distinctPayers: 10,
    repeatWallets: 7,
    oneOffWallets: 3,
    highRepeatWallets: 4,
    repeatWalletShare: 0.7,
    topPayerShare: 0.5,
    topTenShare: 0.9,
    transfers: 42,
    transfersPerPayer: 4.2,
    source: repeatSource(),
    missingFields: [],
    reason: null,
    ...overrides,
  };
}

function cohortSection(markup: string, endMarker: string | null = null): string {
  const start = markup.indexOf("data-wallet-cohorts");
  if (start < 0) return "";
  const end = endMarker === null ? -1 : markup.indexOf(endMarker, start);
  return markup.slice(start, end <= start ? undefined : end);
}

function cohortRows(section: string): string[] {
  return section
    .split("<tr")
    .slice(1)
    .map((chunk) => chunk.slice(0, chunk.indexOf("</tr>")))
    .filter((row) => row.includes("data-wallet-cohort-row") || row.includes("data-wallet-cohort-total"));
}

function cohortCounts(rowChunk: string): Record<string, number> {
  const values: Record<string, number> = {};
  for (const match of rowChunk.matchAll(/data-wallet-cohort-count="([^"]+)"[^>]*>\s*<span[^>]*>([\d,]+)<\/span>/g)) {
    values[match[1]] = Number(match[2].replace(/,/g, ""));
  }
  return values;
}

/** The figures re-derived straight from the committed payer rows, independent of the module. */
function expectedCohorts() {
  const marketAddresses = new Set(PAYEES.payees.map((payee) => payee.address.toLowerCase()));
  return (PAYER.apps as unknown as PayerApp[])
    .filter(
      (app) => app.status === "measured" && app.payoutAddress !== null && marketAddresses.has(app.payoutAddress.toLowerCase()),
    )
    .map((app) => {
      const counts = Object.values(app.payers6h ?? {}).map((payer) => payer.transfers6h);
      return {
        seller: app.host,
        population: counts.length,
        oneOff: counts.filter((count) => count === 1).length,
        repeat: counts.filter((count) => count >= 2).length,
        highRepeat: counts.filter((count) => count >= HIGH_REPEAT_MIN_TRANSFERS).length,
      };
    })
    // A measured seller with no paying wallet has no cohort row (the repeat panel still shows it).
    .filter((entry) => entry.population > 0);
}

describe("#971 the wallet-cohort table splits the measured wallets and states its threshold", () => {
  let section!: string;
  let rows!: RepeatSellerRow[];
  let totals!: WalletCohortTotals | null;
  let expected!: ReturnType<typeof expectedCohorts>;

  // Rendered once; a guard failure during this render fails every test in the block (and the file goes red),
  // which is the negative-proof path when a fabricated/broken cohort is introduced.
  beforeAll(() => {
    const markup = renderToStaticMarkup(createElement(PayeeMarketPage));
    section = cohortSection(markup, "What this measurement can and cannot say");
    rows = payeeMarketRepeatRows();
    totals = walletCohortTotals(rows);
    expected = expectedCohorts();
  });

  it("renders one row per measured seller plus a totals row, with the seven stated columns", () => {
    expect(section.length).toBeGreaterThan(0);
    expect(section).toContain("data-wallet-cohort-table");
    const rendered = cohortRows(section);
    expect(rendered.filter((row) => row.includes("data-wallet-cohort-row"))).toHaveLength(expected.length);
    expect(rendered.filter((row) => row.includes("data-wallet-cohort-total"))).toHaveLength(1);
    for (const header of [
      "one-off (exactly 1 transfer)",
      "repeat (2+ transfers)",
      HIGH_REPEAT_COLUMN_LABEL,
      "measured paying wallets",
      "population",
      "capture date",
    ]) {
      expect(section).toContain(header);
    }
    // Every row carries the artefact it was counted from and the capture date.
    for (const row of rendered) {
      expect(row).toContain(`data-wallet-cohort-source="${SOURCE_PATH}"`);
      expect(row).toContain(`data-wallet-cohort-capture-date="${REPEAT_SOURCE.captureDate}"`);
    }
  });

  it("prints the population and capture date under every cohort count, totals row included", () => {
    for (const row of cohortRows(section)) {
      const cells = row.split('data-wallet-cohort-count="').slice(1);
      expect(cells).toHaveLength(3);
      for (const cell of cells) {
        const cellMarkup = cell.slice(0, cell.indexOf("</td>"));
        const population = cellMarkup.match(/data-wallet-cohort-population="(\d+)"/);
        expect(population).not.toBeNull();
        expect(Number(population?.[1])).toBeGreaterThan(0);
        expect(cellMarkup).toContain(`data-wallet-cohort-capture-date="${REPEAT_SOURCE.captureDate}"`);
        expect(cellMarkup).toContain(REPEAT_SOURCE.captureDate);
      }
    }
  });

  it("re-derives every seller count from the artefact and sums the cohorts to the measured total", () => {
    const rendered = cohortRows(section)
      .filter((row) => row.includes("data-wallet-cohort-row"))
      .map((row) => ({
        seller: row.match(/data-wallet-cohort-seller="([^"]+)"/)?.[1],
        counts: cohortCounts(row),
      }));
    for (const entry of expected) {
      const row = rendered.find((candidate) => candidate.seller === entry.seller);
      expect(row).toBeDefined();
      expect(row?.counts["one-off"]).toBe(entry.oneOff);
      expect(row?.counts["repeat"]).toBe(entry.repeat);
      expect(row?.counts["high-repeat"]).toBe(entry.highRepeat);
    }

    expect(totals).not.toBeNull();
    const measured = totals as WalletCohortTotals;
    expect(measured.population).toBe(expected.reduce((sum, row) => sum + row.population, 0));
    expect(measured.oneOffWallets).toBe(expected.reduce((sum, row) => sum + row.oneOff, 0));
    expect(measured.repeatWallets).toBe(expected.reduce((sum, row) => sum + row.repeat, 0));
    expect(measured.highRepeatWallets).toBe(expected.reduce((sum, row) => sum + row.highRepeat, 0));
    // The partition sums to the measured wallet total, and repeat (2+) = below-threshold + high-repeat.
    expect(measured.oneOffWallets + measured.repeatWallets).toBe(measured.population);
    expect(
      measured.oneOffWallets + (measured.repeatWallets - measured.highRepeatWallets) + measured.highRepeatWallets,
    ).toBe(measured.population);
    expect(measured.highRepeatWallets).toBeLessThanOrEqual(measured.repeatWallets);

    const totalRow = cohortRows(section).find((row) => row.includes("data-wallet-cohort-total"));
    expect(totalRow).toBeDefined();
    expect(cohortCounts(totalRow as string)).toMatchObject({
      "one-off": measured.oneOffWallets,
      repeat: measured.repeatWallets,
      "high-repeat": measured.highRepeatWallets,
    });
  });

  it("states the high-repeat threshold in words in the header and beside the table", () => {
    expect(HIGH_REPEAT_COLUMN_LABEL).toBe(`high-repeat (${HIGH_REPEAT_MIN_TRANSFERS}+ transfers)`);
    expect(section).toContain(HIGH_REPEAT_COLUMN_LABEL);
    const text = section.replace(/<[^>]+>/g, " ");
    expect(text).toContain(`${HIGH_REPEAT_MIN_TRANSFERS} or more transfers`);
    expect(text).toContain("subset");
    expect(() => assertHighRepeatThresholdStated(HIGH_REPEAT_COLUMN_LABEL)).not.toThrow();
    expect(() => assertHighRepeatThresholdStated("high-repeat")).toThrow(/threshold/);
  });

  it("renders no cohort number for a seller the committed captures cannot classify", () => {
    const chainSplit = renderToStaticMarkup(createElement(ChainSplitPage));
    const chainSection = cohortSection(chainSplit, "data-repeat-not-measurable");
    const chainRows = cohortRows(chainSection);
    expect(chainRows.length).toBeGreaterThan(0);
    for (const row of chainRows) {
      expect(row).not.toContain('data-wallet-cohort-status="not measurable"');
      if (row.includes("data-wallet-cohort-row")) {
        expect(row).toContain(`data-wallet-cohort-status="measured"`);
      }
    }
    // A not-measurable row with a cohort number is refused by the guard.
    const bad = fabricatedRow({
      status: "not measurable",
      distinctPayers: null,
      repeatWallets: null,
      oneOffWallets: null,
      highRepeatWallets: 2,
      repeatWalletShare: null,
      topPayerShare: null,
      topTenShare: null,
      transfers: null,
      transfersPerPayer: null,
      source: null,
      missingFields: ["payer"],
    });
    expect(() => assertWalletCohortTraceable([bad])).toThrow(/repeat figure/);
  });

  it("goes red when the cohorts do not sum to the measured wallet total (negative proof)", () => {
    // Distinct payers changed to 11 while one-off + repeat still total 10: the table must not render.
    expect(() =>
      renderToStaticMarkup(
        createElement(WalletCohortTable, {
          rows: [fabricatedRow({ distinctPayers: 11 })],
          scope: "the test",
        }),
      ),
    ).toThrow(/does not equal/);

    const measured = totals as WalletCohortTotals;
    expect(() => assertCohortsReconcile({ ...measured, oneOffWallets: measured.oneOffWallets + 1 })).toThrow(
      /does not equal the measured paying-wallet population/,
    );
    expect(() => assertCohortsReconcile({ ...measured, highRepeatWallets: measured.repeatWallets + 1 })).toThrow(
      /subset of repeat/,
    );
    expect(() => assertWalletCohortTraceable([fabricatedRow({ highRepeatWallets: 8 })])).toThrow(/subset/);
    expect(() =>
      renderToStaticMarkup(
        createElement(WalletCohortTable, {
          rows: [fabricatedRow({ source: null })],
          scope: "the test",
        }),
      ),
    ).toThrow(/no source/);
  });
});
