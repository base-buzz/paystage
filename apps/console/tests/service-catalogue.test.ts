import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import CataloguePage from "@/app/catalogue/page";
import { PRODUCTS } from "@/lib/price-comparison";
import { SERVICES } from "@/lib/human-services";
import {
  CATALOGUE,
  SERVICE_TO_PRODUCT,
  assertCatalogue,
  deriveGapStatus,
  gapsForCatalogueRow,
  statusCensus,
  vendorCellText,
  type CatalogueRow,
} from "@/lib/service-catalogue";

/**
 * #968 — `/catalogue`.
 *
 * The catalogue's only claim is that its gap column is *derived*. So the test attacks that claim from
 * four directions:
 *
 *  1. **a typed status** — if the status were written rather than derived, a row could say `covered`
 *     over an empty vendor list, or `no public vendor` over a live price. `gapsForCatalogueRow()`
 *     recomputes and refuses the mismatch; the committed JSON is checked for a stored status too.
 *  2. **a vendor number with no provenance** — every vendor price must carry URL, exact sentence and
 *     read date, in the data and in the rendered footnote.
 *  3. **a number on an empty row** — the fixture gives a `no public vendor` row a price and expects
 *     the build gate to go red; the cell renderer returns the words, never a dollar.
 *  4. **a cross-unit cell** — a price in another unit may not cover the row, and may not share the
 *     row's unit column.
 */

const html = renderToStaticMarkup(createElement(CataloguePage));
const decode = (value: string) =>
  value
    .replace(/<[^>]+>/g, " ")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&lsquo;|&rsquo;/g, "'")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&ndash;|&#x2013;/g, "–")
    .replace(/&minus;|&#x2212;/g, "−")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
const text = decode(html);

const libDir = join(import.meta.dirname, "..", "src", "lib");
const humanServicesJson = readFileSync(join(libDir, "human-services.json"), "utf8");
const comparisonJson = readFileSync(join(libDir, "price-comparison.json"), "utf8");

/** The `<tr>` for one service, from its data attribute to its closing tag. */
function rowHtml(id: string): string {
  const start = html.indexOf(`data-service-id="${id}"`);
  expect(start, `no catalogue row rendered for ${id}`).toBeGreaterThan(-1);
  const end = html.indexOf("</tr>", start);
  return html.slice(start, end === -1 ? undefined : end);
}

function footnoteText(id: string): string {
  const start = html.indexOf(` id="${id}"`);
  expect(start, `no footnote rendered with id ${id}`).toBeGreaterThan(-1);
  const end = html.indexOf("</li>", start);
  return decode(html.slice(start, end === -1 ? undefined : end));
}

const coveredRow = CATALOGUE.find((row) => row.status === "covered")!;
const blockedRow = CATALOGUE.find((row) => row.status === "not resellable");

describe("/catalogue — the gap status is derived, not typed", () => {
  it("stores no gap status in either source file", () => {
    // A status that lives in the data can be edited independently of the evidence. It must not exist.
    expect(humanServicesJson).not.toMatch(/"gapStatus"/);
    expect(comparisonJson).not.toMatch(/"gapStatus"/);
  });

  it("every rendered status is the one the row's own data derives", () => {
    for (const row of CATALOGUE) {
      expect(row.status).toBe(deriveGapStatus(row));
      expect(rowHtml(row.id)).toContain(`data-gap-status="${row.status}"`);
      expect(text).toContain(row.name);
      expect(text).toContain(row.status);
      expect(row.statusBasis.trim().length).toBeGreaterThan(0);
    }
  });

  it("fails a status that has no basis in the data", () => {
    const lying: CatalogueRow = { ...coveredRow, status: "covered", quotedVendors: [], unquotedVendors: [] };
    const gaps = gapsForCatalogueRow(lying);
    expect(gaps).toContain(`${coveredRow.id}: covered with no quoted vendor price`);
    expect(gaps.join(" ")).toContain('status "covered" does not follow from the data, which derives "no public vendor"');
    expect(() =>
      assertCatalogue([lying], {
        services: [SERVICES.find((service) => service.id === coveredRow.id)!],
        products: [PRODUCTS.find((product) => product.id === SERVICE_TO_PRODUCT[coveredRow.id])!],
      }),
    ).toThrow(/does not follow from the data/);
  });

  it("derives covered only from a vendor price in the row's own unit", () => {
    const mismatched: CatalogueRow = {
      ...coveredRow,
      quotedVendors: [{ ...coveredRow.quotedVendors[0], unitId: "month" }],
    };
    expect(gapsForCatalogueRow(mismatched)).toContain(
      `${coveredRow.id}: ${coveredRow.quotedVendors[0].name} is priced month, not ${coveredRow.unitId} — units may not share a cell`,
    );
  });

  it("prints a census whose counts are the rows themselves", () => {
    const census = statusCensus();
    expect(census.reduce((sum, entry) => sum + entry.count, 0)).toBe(CATALOGUE.length);
    for (const entry of census) {
      expect(html).toContain(`data-census-status="${entry.status}" data-census-count="${entry.count}"`);
    }
  });
});

describe("/catalogue — every vendor number carries a source and a read date", () => {
  it("renders a footnote with the URL, the exact sentence and the read date for every vendor price", () => {
    for (const row of CATALOGUE) {
      for (const vendor of row.quotedVendors) {
        const entry = footnoteText(`cat-vendor-${row.id}-${vendor.id}`);
        expect(entry).toContain(vendor.url);
        expect(entry).toContain(vendor.quote);
        expect(entry).toContain(`read ${vendor.readOn}`);
        expect(rowHtml(row.id)).toContain(vendor.priceText);
      }
    }
  });

  it("gives our own price its committed repo file, sentence and read date", () => {
    for (const row of CATALOGUE) {
      if (!row.ourPrice) continue;
      const entry = footnoteText(`cat-our-${row.id}`);
      expect(entry).toContain(row.ourPrice.source);
      expect(entry).toContain(row.ourPrice.quote);
      expect(entry).toContain(`read ${row.ourPrice.readOn}`);
      expect(rowHtml(row.id)).toContain(row.ourPrice.priceText);
    }
  });

  it("fails a vendor price that loses its URL, sentence or read date", () => {
    for (const field of ["url", "quote", "readOn"] as const) {
      const broken: CatalogueRow = {
        ...coveredRow,
        quotedVendors: [{ ...coveredRow.quotedVendors[0], [field]: "" }],
        unquotedVendors: [],
      };
      const gaps = gapsForCatalogueRow(broken);
      expect(gaps.join(" ")).toMatch(/no (source URL|quoted sentence|read date)/);
    }
  });
});

describe("/catalogue — a gap is shown as a gap, never filled with a number", () => {
  /** A row with no vendor at all, which is a real state the page must be able to render. */
  const emptyRow: CatalogueRow = {
    ...coveredRow,
    quotedVendors: [],
    unquotedVendors: [],
    otherUnitVendors: [],
    status: "no public vendor",
  };

  it("accepts the genuinely empty row and puts words, not a number, in its vendor cell", () => {
    expect(gapsForCatalogueRow(emptyRow)).toEqual([]);
    const cell = vendorCellText(emptyRow);
    expect(cell).toBe("no public vendor");
    expect(cell).not.toMatch(/\d/);
  });

  it("goes red when a no-public-vendor row is given a price", () => {
    const filled: CatalogueRow = { ...emptyRow, quotedVendors: [coveredRow.quotedVendors[0]] };
    const gaps = gapsForCatalogueRow(filled);
    expect(gaps).toContain(`${coveredRow.id}: no-public-vendor row carries a quoted vendor price`);
    expect(() =>
      assertCatalogue([filled], {
        services: [SERVICES.find((service) => service.id === coveredRow.id)!],
        products: [
          { ...PRODUCTS.find((product) => product.id === SERVICE_TO_PRODUCT[coveredRow.id])!, vendors: [] },
        ],
      }),
    ).toThrow(/no-public-vendor row carries a quoted vendor price/);
  });

  it("refuses a number in another unit on a no-public-vendor row too", () => {
    const leaked: CatalogueRow = {
      ...emptyRow,
      otherUnitVendors: [
        {
          id: "leak",
          name: "A vendor priced per month",
          unit: "per month",
          unitId: "month",
          priceText: "$99 per user / month",
          url: "https://example.com/pricing",
          quote: "$99 per user / month",
          readOn: "2026-12-10",
          reason: "not comparable",
        },
      ],
    };
    expect(gapsForCatalogueRow(leaked)).toContain(
      `${coveredRow.id}: no-public-vendor row carries a vendor price in another unit`,
    );
  });

  it("derives 'vendor exists, no quoted price' from a named vendor and renders no figure", () => {
    const named: CatalogueRow = {
      ...coveredRow,
      quotedVendors: [],
      unquotedVendors: [
        {
          name: "A vendor whose page states no price",
          url: "https://example.com/pricing",
          quote: "Contact sales for pricing.",
          readOn: "2026-12-10",
          reason: "not read — the page publishes no figure",
        },
      ],
      status: "vendor exists, no quoted price",
    };
    expect(deriveGapStatus(named)).toBe("vendor exists, no quoted price");
    expect(gapsForCatalogueRow(named)).toEqual([]);
    expect(vendorCellText(named)).toContain("no published per-unit price");
    expect(vendorCellText(named)).not.toMatch(/\$\d/);
  });
});

describe("/catalogue — a blocked resale is not priced", () => {
  it("renders the quoted prohibition and no our-price for a not-resellable row", () => {
    expect(blockedRow, "the not-resellable row disappeared").toBeTruthy();
    const row = blockedRow!;
    const markup = rowHtml(row.id);
    expect(markup).toContain(row.resale.quote);
    // The quoted prohibition and its reason are in the resale-basis section, keyed by the service.
    expect(text).toContain(row.resale.reason);
    expect(text).toContain(row.resale.quote);
    expect(markup).toContain("not offered — resale blocked");
    expect(markup).not.toContain("data-price-usd");
    expect(text).toContain("not resellable");
  });

  it("names the disagreement instead of printing the old band as a price", () => {
    const row = blockedRow!;
    expect(row.sourceConflict).toContain("price-comparison.json still carries");
    expect(text).toContain("Where the two source files disagree");
    // The comparison's band is not repeated in the catalogue row.
    expect(rowHtml(row.id)).not.toContain("25¢–$1.00");
  });
});

describe("/catalogue — unit discipline", () => {
  it("labels every price cell with its row's unit and never mixes units", () => {
    for (const row of CATALOGUE) {
      for (const match of rowHtml(row.id).matchAll(/data-price-cell="[^"]*"[^>]*data-unit="([^"]+)"/g)) {
        expect(match[1], `${row.id} has a price cell in the wrong unit`).toBe(row.unitId);
      }
      // A price in another unit is in its own table, with its own unit, never in the row's price cells.
      for (const vendor of row.otherUnitVendors) {
        expect(vendor.unitId).not.toBe(row.unitId);
        expect(html).toContain(`data-other-unit="${vendor.id}" data-unit="${vendor.unitId}"`);
      }
    }
  });

  it("says in words that the table lists rather than compares", () => {
    expect(text).toContain("This table lists, it does not compare");
    expect(text).toContain("No cross-unit comparison");
  });
});
