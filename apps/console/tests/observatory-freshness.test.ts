import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PriceIndexPage from "@/app/price-index/page";
import { MARKET } from "@/lib/listings";
import {
  LISTINGS_FRESHNESS,
  OBSERVATORY_MOVEMENT,
  STALE_AFTER_DAYS,
  daysBetween,
  fieldFreshness,
  priceDateLabel,
  priceDateSentence,
  seriesPriceDateSentence,
  seriesPriceFreshness,
  stalenessCounterSentence,
} from "@/lib/observatory-freshness";
import { PRICED_HOST_POPULATION, pricedHosts } from "@/lib/priced-hosts";

/**
 * #776 / R125 — a price's date is its capture's, not the row's `checkedAt`.
 *
 * R125 compared four observatory captures and found `cheapestUsd` moved on **22 of 5,005 hosts**
 * while `checkedAt`, `uptime72h`, `live` and `lastCheck` moved on **none**. A date that never moves
 * cannot date a value that does, so these tests pin five things:
 *
 *  1. every count in the freshness record re-derives from the committed listings capture;
 *  2. the price's date is the capture date, and the row's `checkedAt` stays a separate record date;
 *  3. R125's movement table is committed and says price moved while the record date did not;
 *  4. the copy names the capture date as the price's date and never the row date;
 *  5. the rendered page stamps every price with its capture date, not `checkedAt`.
 */

const dateOnly = (value: unknown): string | null =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;

const isPriced = (row: Record<string, unknown>): boolean =>
  (typeof row.cheapestUsd === "number" && Number.isFinite(row.cheapestUsd)) ||
  (typeof row.minPriceUsd === "number" && Number.isFinite(row.minPriceUsd));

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

describe("the observatory's two dates (#776)", () => {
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

  it("puts the price on the capture date and keeps checkedAt as the record date", () => {
    expect(LISTINGS_FRESHNESS.priceDate).toBe("2026-11-30");
    expect(LISTINGS_FRESHNESS.captureDate).toBe("2026-11-30");
    expect(LISTINGS_FRESHNESS.rowDate).toBe("2026-11-20");
    expect(LISTINGS_FRESHNESS.priceDate).not.toBe(LISTINGS_FRESHNESS.rowDate);
    expect(LISTINGS_FRESHNESS.daysStale).toBe(10);
    expect(LISTINGS_FRESHNESS.recordDateFrozen).toBe(true);
  });

  it("dates every priced row by the capture and every flag by the record date", () => {
    for (const row of pricedHosts()) {
      expect(row.priceDate).toBe(LISTINGS_FRESHNESS.priceDate);
      // A row with no check date is undated, not fresh: its record date is null, never the capture date.
      if (row.checkedOn !== null) expect(row.checkedOn).toBe("2026-11-20");
    }
  });
});

describe("R125's four-capture movement is committed, not remembered (#776)", () => {
  it("records 22 of 5,005 prices moving while the record date moved on none", () => {
    expect(OBSERVATORY_MOVEMENT.hostsInAllFour).toBe(5009);
    expect(OBSERVATORY_MOVEMENT.fields.cheapestUsd).toEqual({ comparable: 5005, moved: 22 });
    expect(OBSERVATORY_MOVEMENT.fields.checkedAt).toEqual({ comparable: 3832, moved: 0 });
    expect(OBSERVATORY_MOVEMENT.fields.uptime72h.moved).toBe(0);
    expect(OBSERVATORY_MOVEMENT.fields.live.moved).toBe(0);
  });
});

describe("the copy dates the price by its capture, not by checkedAt (#776)", () => {
  it("labels a price with its capture date", () => {
    expect(priceDateLabel()).toBe("price captured 2026-11-30");
    expect(priceDateLabel("2026-12-05")).toBe("price captured 2026-12-05");
    expect(priceDateLabel(null)).toBe("price date unknown");
  });

  it("says the price is dated by the capture and why checkedAt cannot date it", () => {
    const sentence = priceDateSentence();
    expect(sentence).toContain("dated by the capture that observed it (2026-11-30)");
    expect(sentence).toContain("not by the row's checkedAt");
    expect(sentence).toContain("cheapestUsd moved on 22 of 5,005");
    expect(sentence).toContain("checkedAt moved on 0 of 3,832");
    expect(sentence).toContain("never the price's date");
  });

  it("dates the series' median and p90 by each capture, spanning 2026-12-01 to 2026-12-06", () => {
    const series = seriesPriceFreshness();
    expect(series.latestPriceDate).toBe("2026-12-06");
    expect(series.firstPriceDate).toBe("2026-12-01");
    expect(series.capturesWithPrices).toBeGreaterThan(1);
    const sentence = seriesPriceDateSentence();
    expect(sentence).toContain("2026-12-01 to 2026-12-06");
    expect(sentence).toContain("dated by the capture it was read in");
    expect(sentence).toContain("cannot date these figures");
    expect(sentence).not.toContain("stamped with the source row's own checkedAt");
  });

  it("calls the staleness counter a record age, not a price age", () => {
    const sentence = stalenessCounterSentence();
    expect(sentence).toMatch(/^Record-date counter:/);
    expect(sentence).toContain(`${LISTINGS_FRESHNESS.staleRows.toLocaleString("en-US")} of ${LISTINGS_FRESHNESS.totalRows.toLocaleString("en-US")} hosts`);
    expect(sentence).toContain("That is the age of the observatory's record, not of the price");
    expect(sentence).not.toContain("Staleness counter:");
  });
});

describe("the rendered price page (#776)", () => {
  it("stamps every series price cell with its capture date and every row price with its capture", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    expect(markup).toContain("data-price-date");
    expect(markup).toContain("price captured 2026-11-30");
    expect(markup).toContain("price captured 2026-12-01");
    expect(markup).toContain("price captured 2026-12-05");
    // The defect #775 introduced is gone: no price is dated by the row's checkedAt.
    expect(markup).not.toContain("row checkedAt 2026");
    expect(markup).not.toContain("data-frozen-price-column");
    expect(markup).not.toContain("The price column is frozen");
  });

  it("shows a price-captured column and a checked record column for every row", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    expect(markup).toContain("price captured");
    expect(markup).toContain("checked (record)");
    expect(markup).toContain("2026-11-20");
    expect(markup).toContain("2026-11-30");
    expect(markup).toContain('data-staleness-counter');
  });

  it("drops the price date to unknown rather than inventing one", () => {
    const undated = fieldFreshness({ generatedAt: null, listings: [{ host: "a.example", cheapestUsd: 0.01, checkedAt: "2026-11-20T01:00:00Z" }] });
    expect(undated.priceDate).toBeNull();
    expect(priceDateLabel(undated.priceDate)).toBe("price date unknown");
    expect(priceDateSentence(undated)).toContain("an unrecorded capture date");
  });

  it("counts record staleness with a threshold parameter, so N is testable", () => {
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
});
