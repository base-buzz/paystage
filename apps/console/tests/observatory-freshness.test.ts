import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PriceIndexPage from "@/app/price-index/page";
import { MARKET } from "@/lib/listings";
import {
  LISTINGS_FRESHNESS,
  STALE_AFTER_DAYS,
  daysBetween,
  fieldFreshness,
  figureDateLabel,
  figureMustRenderOwnDate,
  priceColumnFrozenSentence,
  seriesPriceDateSentence,
  stalenessCounterSentence,
} from "@/lib/observatory-freshness";
import { PRICED_HOST_POPULATION } from "@/lib/priced-hosts";

/**
 * #775 / R124 — a field's date is the field's, not the file's.
 *
 * R124 found `cheapestUsd` moved on **0 of 5,048 hosts** across three captures while transfers and
 * income moved on 2,514, because every host carries the same `checkedAt` of 2026-11-20. The price
 * column is therefore stale by construction and reads as current. These tests pin four things:
 *
 *  1. every count in the freshness record re-derives from the committed listings capture;
 *  2. the price column names the row date and says it is frozen, with the capture date distinct;
 *  3. the staleness counter counts rows older than the capture by more than N days;
 *  4. a figure whose row is older than its capture renders the row's date, and the frozen sentence
 *     exists while — and only while — the column is frozen.
 */

const isPriced = (row: Record<string, unknown>): boolean =>
  (typeof row.cheapestUsd === "number" && Number.isFinite(row.cheapestUsd)) ||
  (typeof row.minPriceUsd === "number" && Number.isFinite(row.minPriceUsd));

const dateOnly = (value: unknown): string | null =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;

/** What the committed bytes say, recomputed here so the module cannot drift from its artefact. */
function fromArtefact() {
  const captureDate = MARKET.generatedAt.slice(0, 10);
  const rows = MARKET.listings as unknown as Record<string, unknown>[];
  const dated = rows.filter((row) => dateOnly(row.checkedAt) !== null);
  const priced = rows.filter(isPriced);
  const datedPriced = priced.filter((row) => dateOnly(row.checkedAt) !== null);
  const age = (row: Record<string, unknown>) => daysBetween(dateOnly(row.checkedAt), captureDate);
  return {
    captureDate,
    totalRows: rows.length,
    datedRows: dated.length,
    staleRows: dated.filter((row) => (age(row) ?? 0) > STALE_AFTER_DAYS).length,
    undatedRows: rows.length - dated.length,
    pricedRows: priced.length,
    datedPricedRows: datedPriced.length,
    stalePricedRows: datedPriced.filter((row) => (age(row) ?? 0) > STALE_AFTER_DAYS).length,
    undatedPricedRows: priced.length - datedPriced.length,
    rowDate: dateOnly(dated[0]?.checkedAt),
  };
}

describe("the observatory price column's freshness (#775)", () => {
  it("derives every count from the committed capture, not from a typed number", () => {
    const expected = fromArtefact();
    expect(LISTINGS_FRESHNESS.captureDate).toBe(expected.captureDate);
    expect(LISTINGS_FRESHNESS.totalRows).toBe(expected.totalRows);
    expect(LISTINGS_FRESHNESS.datedRows).toBe(expected.datedRows);
    expect(LISTINGS_FRESHNESS.staleRows).toBe(expected.staleRows);
    expect(LISTINGS_FRESHNESS.undatedRows).toBe(expected.undatedRows);
    expect(LISTINGS_FRESHNESS.pricedRows).toBe(expected.pricedRows);
    expect(LISTINGS_FRESHNESS.pricedRows).toBe(PRICED_HOST_POPULATION.priced);
    expect(LISTINGS_FRESHNESS.datedPricedRows).toBe(expected.datedPricedRows);
    expect(LISTINGS_FRESHNESS.stalePricedRows).toBe(expected.stalePricedRows);
    expect(LISTINGS_FRESHNESS.undatedPricedRows).toBe(expected.undatedPricedRows);
  });

  it("names one row date, 2026-11-20, and a later capture date", () => {
    expect(LISTINGS_FRESHNESS.rowDate).toBe("2026-11-20");
    expect(LISTINGS_FRESHNESS.rowDates).toEqual(["2026-11-20"]);
    expect(LISTINGS_FRESHNESS.captureDate).toBe("2026-11-30");
    expect(LISTINGS_FRESHNESS.daysStale).toBe(10);
    expect(LISTINGS_FRESHNESS.frozen).toBe(true);
  });

  it("counts hosts older than the capture by more than N days as stale", () => {
    const sentence = stalenessCounterSentence();
    expect(sentence).toMatch(/^Staleness counter:/);
    expect(sentence).toContain(`${LISTINGS_FRESHNESS.staleRows.toLocaleString("en-US")} of ${LISTINGS_FRESHNESS.totalRows.toLocaleString("en-US")} hosts`);
    expect(sentence).toContain(`${LISTINGS_FRESHNESS.stalePricedRows.toLocaleString("en-US")} of ${LISTINGS_FRESHNESS.pricedRows.toLocaleString("en-US")} priced`);
    expect(sentence).toContain(`more than ${STALE_AFTER_DAYS} days`);
    expect(sentence).toContain(`${LISTINGS_FRESHNESS.undatedRows.toLocaleString("en-US")} hosts`);
    expect(sentence).toContain("unknown rather than fresh");
  });

  it("states that the price column is frozen at 2026-11-20, and why", () => {
    const sentence = priceColumnFrozenSentence();
    expect(sentence).not.toBeNull();
    expect(sentence).toContain("The price column is frozen at 2026-11-20");
    expect(sentence).toContain("checkedAt");
    expect(sentence).toContain("no dated row is newer than it");
    expect(sentence).toContain(LISTINGS_FRESHNESS.captureDate!);
    expect(sentence).toContain(`at least ${LISTINGS_FRESHNESS.daysStale} days old`);
    expect(sentence).toContain("never the price on the capture date");
  });

  it("stamps every series price figure with the row's checkedAt, not the capture date", () => {
    const sentence = seriesPriceDateSentence();
    expect(sentence).toContain(`checkedAt (${LISTINGS_FRESHNESS.rowDate})`);
    expect(sentence).toContain("not the capture date it sits under");
    expect(sentence).toContain("transfers and income move");
  });
});

describe("a figure whose row is older than its capture renders its own date (#775)", () => {
  it("says the figure must render its own date and labels it with that date", () => {
    expect(figureMustRenderOwnDate()).toBe(true);
    expect(figureDateLabel()).toBe(`row checkedAt ${LISTINGS_FRESHNESS.rowDate}`);
  });

  it("renders the row date under every captured price cell on the page", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    // The series prices carry the label every time they are rendered, including the ones that repeat.
    const labels = (markup.match(/row checkedAt 2026-11-20/g) ?? []).length;
    expect(labels).toBeGreaterThanOrEqual(2);
    expect(markup).toContain('data-series-price-date');
    expect(markup).toContain("no dated row is newer than it");
  });

  it("renders the frozen-column sentence and the staleness counter", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    expect(markup).toContain('data-frozen-price-column');
    expect(markup).toContain("The price column is frozen at 2026-11-20");
    expect(markup).toContain('data-staleness-counter');
    expect(markup).toContain("Staleness counter:");
    // The per-row table already shows each row's own date.
    expect(markup).toContain("last checked");
    expect(markup).toContain("2026-11-20");
  });

  it("drops the frozen sentence once the rows advance to the capture date", () => {
    const advancing = fieldFreshness({
      generatedAt: "2026-12-05T00:00:00.000Z",
      listings: [
        { host: "a.example", cheapestUsd: 0.01, checkedAt: "2026-12-05T01:00:00.000Z" },
        { host: "b.example", cheapestUsd: 0.02, checkedAt: "2026-12-05T02:00:00.000Z" },
      ],
    });
    expect(advancing.frozen).toBe(false);
    expect(priceColumnFrozenSentence(advancing)).toBeNull();
    expect(figureMustRenderOwnDate(advancing)).toBe(false);
  });

  it("keeps a one-day-old row dated and frozen when it is behind a newer capture", () => {
    const behind = fieldFreshness({
      generatedAt: "2026-12-05T00:00:00.000Z",
      listings: [
        { host: "a.example", cheapestUsd: 0.01, checkedAt: "2026-12-04T01:00:00.000Z" },
        { host: "b.example", cheapestUsd: 0.02, checkedAt: "2026-12-04T02:00:00.000Z" },
      ],
    });
    expect(behind.daysStale).toBe(1);
    expect(behind.frozen).toBe(true);
    expect(figureMustRenderOwnDate(behind)).toBe(true);
    expect(figureDateLabel(behind)).toBe("row checkedAt 2026-12-04");
    expect(priceColumnFrozenSentence(behind)).toContain("frozen at 2026-12-04");
    expect(priceColumnFrozenSentence(behind)).toContain("2026-12-05");
  });

  it("calls the counter's threshold a parameter, so N is testable and not a magic 7", () => {
    const capture = {
      generatedAt: "2026-12-05T00:00:00.000Z",
      listings: [
        { host: "a.example", cheapestUsd: 0.01, checkedAt: "2026-12-01T01:00:00.000Z" },
        { host: "b.example", cheapestUsd: 0.02, checkedAt: "2026-12-04T02:00:00.000Z" },
      ],
    };
    expect(fieldFreshness(capture, 3).staleRows).toBe(1);
    expect(fieldFreshness(capture, 0).staleRows).toBe(2);
    expect(fieldFreshness(capture, 30).staleRows).toBe(0);
  });

  it("labels a column whose rows disagree with a range, never one row's date", () => {
    const mixed = fieldFreshness({
      generatedAt: "2026-12-05T00:00:00.000Z",
      listings: [
        { host: "a.example", cheapestUsd: 0.01, checkedAt: "2026-12-01T01:00:00.000Z" },
        { host: "b.example", cheapestUsd: 0.02, checkedAt: "2026-12-04T02:00:00.000Z" },
      ],
    });
    expect(mixed.rowDate).toBeNull();
    expect(mixed.frozen).toBe(false);
    expect(figureDateLabel(mixed)).toBe("row checkedAt 2026-12-01–2026-12-04");
    expect(priceColumnFrozenSentence(mixed)).toBeNull();
  });
});
