import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import ChainSplitPage from "@/app/market/chain-split/page";
import { RepeatPayerPanel } from "@/components/RepeatPayerPanel";
import PAYER from "@/lib/market-payer-concentration.generated.json";
import PAYEES from "@/lib/market-payees.generated.json";
import {
  MISSING_PAYER_FIELD,
  NOT_MEASURABLE_FROM_COMMITTED_CAPTURES,
  REPEAT_SOURCE,
  SUPPLY_CAPTURE,
  assertRepeatTraceable,
  classifySeller,
  formatRepeatShare,
  payeeMarketCoverage,
  payeeMarketRepeatRows,
  repeatRowsFromSample,
  repeatSource,
  repeatSummary,
  type RepeatSellerRow,
} from "@/lib/market-repeat-payers";
import type { PayerApp } from "@/lib/market-payer-concentration";

/**
 * #970 — a repeat/one-off figure must have a source and a date, and the page must never claim a
 * measurability the committed data does not support.
 *
 * The tests are deliberately two-sided:
 *  - the rendered market page is parsed row by row: every measured row must carry the artefact path
 *    and capture date, every not-measurable row must carry the sentence and the missing field;
 *  - the guard is driven red with a fabricated measured row that has a number but no source, so a
 *    future change that drops provenance fails here instead of shipping a sourced-looking number.
 */

const SOURCE_PATH = "apps/console/src/lib/market-payer-concentration.generated.json";

function tableRows(markup: string): string[] {
  return markup
    .split("<tr")
    .slice(1)
    .map((chunk) => chunk.slice(0, chunk.indexOf("</tr>")))
    .filter((row) => row.includes("data-repeat-row"));
}

function measuredRows(markup: string): string[] {
  return tableRows(markup).filter((row) => row.includes('data-repeat-status="measured"'));
}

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

describe("#970 the market page classifies repeat vs one-off only where payer identity exists", () => {
  const markup = renderToStaticMarkup(createElement(PayeeMarketPage));
  const rows = payeeMarketRepeatRows();
  const coverage = payeeMarketCoverage();
  const section = markup.slice(markup.indexOf("data-repeat-payers"), markup.indexOf("What this measurement can and cannot say"));

  it("renders the section, the definition and the measured-row count the artefact supports", () => {
    expect(section.length).toBeGreaterThan(0);
    expect(section).toContain("Repeat vs one-off paying wallets, per seller");
    expect(section.replace(/<[^>]+>/g, " ")).toContain("same wallet address made two or more transfers");
    expect(measuredRows(markup)).toHaveLength(coverage.measured);
    expect(coverage.measured + coverage.unmeasured).toBe(coverage.total);
    expect(coverage.measured).toBeGreaterThan(0);
    expect(coverage.unmeasured).toBe(PAYEES.payees.length - coverage.measured);
  });

  it("never renders a repeat/one-off figure without its source file and capture date", () => {
    const rowsWithNumbers = tableRows(markup).filter((row) => row.includes("data-repeat-figure"));
    expect(rowsWithNumbers.length).toBeGreaterThan(0);
    for (const row of rowsWithNumbers) {
      expect(row).toContain(`data-repeat-source="${SOURCE_PATH}"`);
      expect(row).toContain(`data-repeat-capture-date`);
      expect(row).toContain(REPEAT_SOURCE.captureDate);
      expect(row).toContain(REPEAT_SOURCE.windowLabel);
    }
    // And no figure cell lives outside one of those sourced rows.
    const figureCells = markup.match(/data-repeat-figure/g)?.length ?? 0;
    const sourcedCells = rowsWithNumbers.reduce((sum, row) => sum + (row.match(/data-repeat-figure/g)?.length ?? 0), 0);
    expect(figureCells).toBe(sourcedCells);
  });

  it("keeps the not-measurable state explicit and names the missing field and the capture's real keys", () => {
    const block = markup.slice(markup.indexOf("data-repeat-gap-count"), markup.indexOf("What this measurement can and cannot say"));
    expect(block).toContain(NOT_MEASURABLE_FROM_COMMITTED_CAPTURES);
    expect(block).toContain(MISSING_PAYER_FIELD);
    expect(block).toContain(SUPPLY_CAPTURE.file);
    for (const key of SUPPLY_CAPTURE.itemKeys) {
      expect(block).toContain(key);
    }
    // The field list must include the fields a future measurement needs, not just "payer".
    expect(block).toContain("timestamp");
    expect(block).toContain("payee");
    // A not-measurable row renders no figure cell.
    for (const row of tableRows(markup).filter((value) => value.includes('data-repeat-status="not measurable"'))) {
      expect(row).not.toContain("data-repeat-figure");
      expect(row).toContain(NOT_MEASURABLE_FROM_COMMITTED_CAPTURES);
      expect(row).toContain(MISSING_PAYER_FIELD);
    }
  });

  it("re-derives each measured seller's repeat count from the committed payer rows, not from a typed share", () => {
    const apps = PAYER.apps as unknown as PayerApp[];
    for (const row of rows.filter((value) => value.status === "measured")) {
      const app = apps.find((value) => value.payoutAddress?.toLowerCase() === row.payoutAddress?.toLowerCase());
      expect(app).toBeDefined();
      const counts = Object.values(app?.payers6h ?? {}).map((payer) => payer.transfers6h);
      expect(row.distinctPayers).toBe(counts.length);
      expect(row.repeatWallets).toBe(counts.filter((count) => count >= 2).length);
      expect(row.oneOffWallets).toBe(counts.filter((count) => count === 1).length);
      expect(row.transfers).toBe(counts.reduce((sum, count) => sum + count, 0));
      expect(formatRepeatShare(row.repeatWalletShare)).toBe(
        counts.length === 0 ? NOT_MEASURABLE_FROM_COMMITTED_CAPTURES : `${(((row.repeatWallets as number) / counts.length) * 100).toFixed(1)}%`,
      );
    }
    expect(repeatSummary(rows)).toContain("paying wallets are repeat");
  });

  it("renders a measured seller with no paying wallet as a measured zero, not as not-measurable prose in every cell", () => {
    const zeroRows = rows.filter((value) => value.status === "measured" && value.distinctPayers === 0);
    expect(zeroRows.length).toBeGreaterThan(0);
    const zeroSellers = new Set(zeroRows.map((value) => value.seller));
    const markupRows = tableRows(markup).filter((row) =>
      [...zeroSellers].some((seller) => row.includes(`<strong>${seller}</strong>`)),
    );
    expect(markupRows.length).toBeGreaterThan(0);
    for (const row of markupRows) {
      expect(row).toContain('data-repeat-status="measured"');
      expect(row).not.toContain(NOT_MEASURABLE_FROM_COMMITTED_CAPTURES);
      expect(row).toContain("no paying wallet in the window");
    }
  });

  it("does not print a zero for a seller the committed data cannot classify", () => {
    for (const row of repeatRowsFromSample(PAYER.apps as unknown as PayerApp[]).filter((value) => value.status === "not measurable")) {
      expect(row.repeatWalletShare).toBeNull();
      expect(row.repeatWallets).toBeNull();
      expect(row.missingFields.length).toBeGreaterThan(0);
    }
    const chainSplit = renderToStaticMarkup(createElement(ChainSplitPage));
    for (const row of tableRows(chainSplit).filter((value) => value.includes('data-repeat-status="not measurable"'))) {
      expect(row).not.toContain("data-repeat-figure");
      expect(row).not.toMatch(/>\s*0\s*</);
      expect(row).toContain(NOT_MEASURABLE_FROM_COMMITTED_CAPTURES);
    }
  });
});

describe("#970 the guard is red when a figure has no source", () => {
  it("classifies a payer that paid twice as repeat and once as one-off", () => {
    const row = classifySeller({
      seller: "seller.example",
      hosts: ["seller.example"],
      payoutAddress: "0x0000000000000000000000000000000000000001",
      payers: {
        "0x000000000000000000000000000000000000000a": { transfers6h: 2, valueAtomic: "1" },
        "0x000000000000000000000000000000000000000b": { transfers6h: 1, valueAtomic: "1" },
      },
      reason: null,
      source: repeatSource(),
    });
    expect(row.status).toBe("measured");
    expect(row.distinctPayers).toBe(2);
    expect(row.repeatWallets).toBe(1);
    expect(row.oneOffWallets).toBe(1);
    expect(row.repeatWalletShare).toBe(0.5);
    expect(row.source?.captureDate).toBe(REPEAT_SOURCE.captureDate);
  });

  it("refuses a payer map with no source: not measurable, never a typed share", () => {
    const row = classifySeller({
      seller: "seller.example",
      hosts: ["seller.example"],
      payoutAddress: "0x0000000000000000000000000000000000000001",
      payers: { "0x000000000000000000000000000000000000000a": { transfers6h: 9, valueAtomic: "1" } },
      reason: null,
      source: null,
    });
    expect(row.status).toBe("not measurable");
    expect(row.repeatWalletShare).toBeNull();
    expect(row.missingFields).toContain(MISSING_PAYER_FIELD);
  });

  it("throws when a measured row is fabricated without a source (negative proof)", () => {
    expect(() => assertRepeatTraceable([fabricatedRow({ source: null })])).toThrow(/no source|not-measurable/);
  });

  it("throws when a not-measurable row loses its named missing field (negative proof)", () => {
    const row = fabricatedRow({
      status: "not measurable",
      distinctPayers: null,
      repeatWallets: null,
      oneOffWallets: null,
      highRepeatWallets: null,
      repeatWalletShare: null,
      topPayerShare: null,
      topTenShare: null,
      transfers: null,
      transfersPerPayer: null,
      source: null,
      missingFields: [],
    });
    expect(() => assertRepeatTraceable([row])).toThrow(/missing field/);
  });

  it("throws at render time instead of printing a share with no source (negative proof)", () => {
    expect(() =>
      renderToStaticMarkup(
        createElement(RepeatPayerPanel, {
          rows: [fabricatedRow({ source: null })],
          scope: "the test",
          gapLabel: "no other seller",
          gapCount: 0,
        }),
      ),
    ).toThrow(/no source/);
  });

  it("throws when repeat + one-off does not equal the distinct payer count", () => {
    expect(() => assertRepeatTraceable([fabricatedRow({ distinctPayers: 11 })])).toThrow(/does not equal/);
  });
});
