import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The page imports the Supabase-backed countProspects; mock it so the test is offline and sees 106.
vi.mock("server-only", () => ({}));
const countProspects = vi.hoisted(() => vi.fn(async () => 106));
vi.mock("@/lib/prospects-query", () => ({ countProspects }));

import ProductsPage, { metadata } from "@/app/(admin)/products/page";
import { FeedsCell } from "@/components/admin/ProspectsTable";
import {
  CATEGORY_PRODUCTS,
  DATASETS,
  PRODUCTS,
  categoriesForProduct,
  productsForCategory,
} from "@/lib/product-sources";
import fixture from "./fixtures/prospect-categories.json";

/**
 * #1349: `/products` renders the four rows from the plan, the strip links to its lists, and the
 * category → product map is pinned to the 106 prospects' actual categories.
 */

const actualCategories = Object.keys(fixture.byCategory).sort();

function escaped(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

describe("the category → product map is pinned to the 106's actual categories", () => {
  it("accounts for all 106 rows and all 11 actual categories", () => {
    expect(fixture.total).toBe(106);
    expect(Object.values(fixture.byCategory).reduce((sum, count) => sum + count, 0)).toBe(106);
    expect(actualCategories).toEqual([
      "charity",
      "company-registry",
      "court-records",
      "enforcement",
      "other-public-data",
      "procurement",
      "professional-licence",
      "property-tax",
      "sanctions",
      "unclaimed-property",
      "vehicle",
    ]);
  });

  it("has an explicit key for every actual category and no stale key outside the actual+planned set", () => {
    for (const category of actualCategories) {
      expect(CATEGORY_PRODUCTS, `map is missing the actual category ${category}`).toHaveProperty(category);
    }
    // `shipping` is the plan's map entry; no prospect has it yet, and it is the only planned-only key.
    const plannedOnly = ["shipping"];
    for (const key of Object.keys(CATEGORY_PRODUCTS)) {
      expect(
        actualCategories.includes(key) || plannedOnly.includes(key),
        `map has a key that is neither in the 106 nor a documented planned category: ${key}`,
      ).toBe(true);
    }
  });

  it("carries the operator's exact mappings and leaves the rest blank", () => {
    expect(CATEGORY_PRODUCTS.sanctions).toEqual(["screen-entity", "vessel-risk"]);
    expect(CATEGORY_PRODUCTS["court-records"]).toEqual(["litigation-profile", "screen-entity"]);
    expect(CATEGORY_PRODUCTS["property-tax"]).toEqual(["property-underwrite"]);
    expect(CATEGORY_PRODUCTS.shipping).toEqual(["vessel-risk"]);
    for (const category of [
      "unclaimed-property",
      "company-registry",
      "professional-licence",
      "procurement",
      "other-public-data",
      "enforcement",
      "vehicle",
      "charity",
    ]) {
      expect(CATEGORY_PRODUCTS[category], category).toEqual([]);
    }
  });

  it("only maps to real products and derives both directions from the one map", () => {
    const slugs = new Set(PRODUCTS.map((product) => product.slug));
    for (const [category, mapped] of Object.entries(CATEGORY_PRODUCTS)) {
      for (const slug of mapped) expect(slugs.has(slug), `${category} -> ${slug}`).toBe(true);
    }
    expect(productsForCategory("sanctions").map((product) => product.slug)).toEqual(["screen-entity", "vessel-risk"]);
    expect(productsForCategory("unclaimed-property")).toEqual([]);
    expect(categoriesForProduct("screen-entity")).toEqual(["sanctions", "court-records"]);
    expect(categoriesForProduct("litigation-profile")).toEqual(["court-records"]);
    expect(categoriesForProduct("property-underwrite")).toEqual(["property-tax"]);
    expect(categoriesForProduct("vessel-risk")).toEqual(["sanctions", "shipping"]);
  });
});

describe("the four products are the plan's own data", () => {
  it("has exactly the plan's four endpoints, states, prices and dataset count", () => {
    expect(PRODUCTS.map((product) => product.path)).toEqual([
      "/v1/screen/entity",
      "/v1/legal/litigation-profile",
      "/v1/property/underwrite",
      "/v1/shipping/vessel-risk",
    ]);
    expect(DATASETS).toHaveLength(16);
    for (const product of PRODUCTS) {
      expect(product.method).toBe("POST");
      expect(product.state).toBe("plan");
      expect(product.price).toBeNull();
      expect(product.calls7d).toBeNull();
      expect(product.payingAgents7d).toBeNull();
      expect(product.buyer.length).toBeGreaterThan(0);
      expect(product.input.length).toBeGreaterThan(0);
      expect(product.output.length).toBeGreaterThan(0);
      expect(product.datasets.length).toBeGreaterThan(0);
      for (const dataset of product.datasets) expect(dataset.licence.length).toBeGreaterThan(0);
    }
  });

  it("carries the plan's licence facts: OpenSanctions excluded, CourtListener PD, AIS terms, OFAC terms unread", () => {
    const all = PRODUCTS.flatMap((product) => product.datasets);
    const byId = (id: string) => all.find((dataset) => dataset.id === id);
    expect(byId("opensanctions-sanctions")?.status).toBe("excluded");
    expect(byId("opensanctions-sanctions")?.licence).toContain("CC BY-NC 4.0");
    expect(byId("courtlistener-citations")?.licence).toContain("Public Domain Mark 1.0");
    expect(byId("ais-archive-2016-to-2020")?.licence).toContain("AISHub terms");
    expect(byId("ofac-sdn")?.licence).toContain("terms not yet read");
    expect(byId("ofac-sdn")?.status).toBe("on-disk");
  });
});

describe("/products renders the four rows and the linked pipeline strip", () => {
  it("renders the four rows with their data, checks and source chips", async () => {
    const html = renderToStaticMarkup(await ProductsPage());
    for (const product of PRODUCTS) {
      expect(html).toContain(`data-product="${product.slug}"`);
      expect(html).toContain(`id="${product.slug}"`);
      expect(html).toContain(product.path);
      expect(html).toContain(escaped(product.buyer));
      expect(html).toContain(escaped(product.input));
      expect(html).toContain(escaped(product.output));
      expect(html).toContain('data-calls=""');
      expect(html).toContain('data-agents=""');
    }
    for (const category of ["sanctions", "court-records", "property-tax", "shipping"]) {
      expect(html).toContain(`href="/prospects?category=${category}"`);
      expect(html).toContain(`data-source-chip="${category}"`);
    }
    expect(html).not.toContain("unused");
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  it("links all four pipeline counts to their lists", async () => {
    const html = renderToStaticMarkup(await ProductsPage());
    expect(html).toContain("<strong>106</strong> sources");
    expect(html).toContain("<strong>16</strong> datasets");
    expect(html).toContain("<strong>4</strong> products");
    expect(html).toContain("<strong>0</strong> paying agents");
    expect(html).toContain('data-pipeline-step="sources"');
    expect(html).toContain('href="/prospects"');
    expect(html).toContain('data-pipeline-step="datasets"');
    expect(html).toContain('href="#datasets"');
    expect(html).toContain('data-pipeline-step="products"');
    expect(html).toContain('href="#products"');
    expect(html).toContain('data-pipeline-step="paying-agents"');
    expect(html).toContain('href="/dashboard?tab=money"');
  });
});

describe("a prospect's Feeds cell links both ways and never says unused", () => {
  it("renders one chip per matching product into /products#<slug>", () => {
    const html = renderToStaticMarkup(createElement(FeedsCell, { category: "sanctions" }));
    expect(html).toContain('href="/products#screen-entity"');
    expect(html).toContain('href="/products#vessel-risk"');
    expect(html).toContain("screen/entity");
    expect(html).toContain("vessel-risk");
  });

  it("renders a dash for a category with no product, not the word unused", () => {
    for (const category of ["unclaimed-property", "professional-licence", "vehicle"]) {
      const html = renderToStaticMarkup(createElement(FeedsCell, { category }));
      expect(html).toContain("—");
      expect(html).not.toContain("unused");
      expect(html).not.toContain("href=\"/products#");
    }
  });
});
