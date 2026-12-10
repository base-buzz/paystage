import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ComparePricesPage from "@/app/compare/prices/page";
import inputs from "@/lib/price-comparison.json";
import {
  COMPARISON,
  assertComparison,
  gapsForProduct,
  incomparableGroups,
  productGroups,
  unitGroup,
  type CompareProduct,
  type IncomparablePrice,
} from "@/lib/price-comparison";

/**
 * #966 — `/compare/prices`.
 *
 * The test is written against the committed JSON, not only the module, so a page that renders while its
 * data moved underneath it still fails. It covers the three ways this page can lie:
 *
 *  1. **a price without provenance** — every third-party number must reference a footnote that carries
 *     the URL, the exact quoted sentence and the read date; every one of our numbers must reference the
 *     repo file it comes from, with its own sentence and date;
 *  2. **two units in one column** — every price cell declares its unit and it must equal the unit of the
 *     product/group it sits in. The negative fixture puts a per-month vendor in a per-document product
 *     and expects the same guard the page calls to throw;
 *  3. **a missing source treated as a price** — a product without `sourcePath` or a vendor without a
 *     read date must be a build error, not a rendered cell.
 */

const html = renderToStaticMarkup(createElement(ComparePricesPage));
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

const products = inputs.products as unknown as CompareProduct[];
const incomparable = inputs.incomparable as unknown as IncomparablePrice[];

/** The HTML of one footnote entry, from its `id` to the end of its list item. */
function footnote(id: string): string {
  const start = html.indexOf(` id="${id}"`);
  expect(start, `no footnote rendered with id ${id}`).toBeGreaterThan(-1);
  const end = html.indexOf("</li>", start);
  return html.slice(start, end === -1 ? undefined : end);
}

function footnoteText(id: string): string {
  return decode(footnote(id));
}

/** The decoded text of the table cell that references a source id. */
function cellFor(id: string): string {
  const start = html.indexOf(`data-source-id="${id}"`);
  expect(start, `no cell references ${id}`).toBeGreaterThan(-1);
  const end = html.indexOf("</td>", start);
  return decode(html.slice(start, end === -1 ? undefined : end));
}

describe("/compare/prices — one unit per column", () => {
  it("renders a table for every unit group and every cell carries that group's unit", () => {
    const groups = productGroups(products);
    expect(groups.length).toBeGreaterThanOrEqual(3);
    for (const group of groups) {
      // The guard the page calls on the real data would have thrown already; assert it explicitly.
      expect(() => unitGroup(group.unitId, group.unit, group.rows)).not.toThrow();
      expect(text).toContain(group.unit);
    }

    for (const product of products) {
      for (const match of html.matchAll(new RegExp(`data-product="${product.id}"[^>]*data-unit="([^"]+)"`, "g"))) {
        expect(match[1]).toBe(product.unitId);
      }
    }
  });

  it("never puts a per-month or per-user price in a per-call product row", () => {
    const perCallUnits = new Set(products.map((product) => product.unitId));
    for (const row of incomparable) {
      expect(perCallUnits.has(row.unitId), `${row.name} unit ${row.unitId} also appears as a per-call unit`).toBe(false);
      const cell = html.match(new RegExp(`data-incomparable="${row.id}"[^>]*data-unit="([^"]+)"`));
      expect(cell, `no separate-group cell for ${row.name}`).not.toBeNull();
      expect(cell![1]).toBe(row.unitId);
      expect(text).toContain(row.unit);
    }
  });

  it("rejects a mixed-unit group: a per-month vendor in a per-document product throws", () => {
    const source = products.find((product) => product.unitId === "document");
    expect(source).toBeTruthy();
    const mixed: CompareProduct = {
      ...source!,
      vendors: [{ ...source!.vendors[0], unitId: "month" }],
    };
    // The page's own build gate must name the unit mismatch, not render it.
    expect(() => assertComparison([mixed], [])).toThrow(/unit|differs/);
    expect(() => unitGroup("document", "per document", [{ unitId: "month" }])).toThrow(/units may not share/);
  });
});

describe("/compare/prices — every number carries its evidence", () => {
  it("gives every vendor number a link, the exact sentence and the read date in its footnote", () => {
    for (const product of products) {
      for (const vendor of product.vendors) {
        const cell = html.match(new RegExp(`data-source-id="src-${vendor.id}"`));
        expect(cell, `${vendor.name} has no source reference`).not.toBeNull();
        const entry = footnoteText(`src-${vendor.id}`);
        expect(entry).toContain(vendor.url);
        expect(entry).toContain(vendor.quote);
        expect(entry).toContain(`read ${vendor.readOn}`);
        expect(cellFor(`src-${vendor.id}`), `${vendor.name} has no rendered price cell`).toContain(vendor.priceText);
      }
    }
  });

  it("gives our own price its repo source, sentence and read date", () => {
    for (const product of products) {
      const our = product.our!;
      const entry = footnoteText(`src-our-${product.id}`);
      expect(entry).toContain(our.sourcePath);
      expect(entry).toContain(our.quote);
      expect(entry).toContain(`read ${our.readOn}`);
      expect(cellFor(`src-our-${product.id}`), `${product.name} has no rendered price cell`).toContain(our.priceText);
      expect(text).toContain(our.status);
    }
  });

  it("renders every footnote id the table references, and no price cell is missing a source", () => {
    const referenced = [...html.matchAll(/data-source-id="([^"]+)"/g)].map((match) => match[1]);
    expect(referenced.length).toBeGreaterThanOrEqual(products.length * 2);
    for (const id of referenced) {
      expect(html).toContain(`id="${id}"`);
    }
    for (const match of html.matchAll(/data-price-cell="([^"]+)" data-unit="([^"]+)" data-source-id="([^"]+)"/g)) {
      expect(match[3]).toMatch(/^src-/);
    }
  });

  it("shows the unit in the price cell and in the unit column", () => {
    for (const product of products) {
      expect(text).toContain(product.unit);
      expect(text).toContain(product.object);
    }
  });
});

describe("/compare/prices — a source is not optional", () => {
  it("fails when our price loses its committed source", () => {
    const source = products.find((product) => product.unitId === "document")!;
    const broken: CompareProduct = { ...source, our: { ...source.our!, sourcePath: "" } };
    expect(gapsForProduct(broken)).toContain("court-documents: our price: no committed source");
    expect(() => assertComparison([broken], [])).toThrow(/no committed source/);
  });

  it("fails when a vendor price loses its source URL, quote or read date", () => {
    const source = products.find((product) => product.vendors.length >= 2)!;
    for (const field of ["url", "quote", "readOn"] as const) {
      const broken: CompareProduct = {
        ...source,
        vendors: [{ ...source.vendors[0], [field]: "" }, source.vendors[1]],
      };
      expect(() => assertComparison([broken], [])).toThrow(new RegExp(`no (source URL|quoted sentence|read date)`));
    }
  });

  it("keeps the incomparable and not-read rows sourced too", () => {
    for (const row of COMPARISON.incomparable) {
      expect(text).toContain(row.reason);
      expect(footnoteText(`src-inc-${row.id}`)).toContain(row.url);
    }
    for (const row of COMPARISON.notRead) {
      expect(text).toContain(row.reason);
      expect(text).toContain(row.url);
      expect(text).toContain(row.quote);
      expect(text).toContain(row.readOn);
    }
    expect(incomparableGroups(COMPARISON.incomparable).length).toBeGreaterThanOrEqual(3);
  });
});
