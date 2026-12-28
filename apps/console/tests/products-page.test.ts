import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The page imports the Supabase-backed countProspects; mock it so the test is offline and sees 106.
vi.mock("server-only", () => ({}));
const countProspects = vi.hoisted(() => vi.fn(async () => 106));
vi.mock("@/lib/prospects-query", () => ({ countProspects }));
const readLoopItems = vi.hoisted(() => vi.fn());
const selectRowsStrict = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin-loop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-loop")>();
  return { ...actual, readLoopItems };
});
vi.mock("@/lib/supabase", () => ({ selectRowsStrict }));

import ProductsPage, { metadata } from "@/app/(admin)/products/page";
import { FeedsCell } from "@/components/admin/ProspectsTable";
import {
  CATEGORY_PRODUCTS,
  DATASETS,
  PRODUCTS,
  assertDisplayedStatesMatch,
  categoriesForProduct,
  displayedStateProblemsFromMarkup,
  productEventsQuery,
  productsForCategory,
  summariseProductEvents,
  type ProductEventRow,
  type ProductLoopItem,
} from "@/lib/product-sources";
import fixture from "./fixtures/prospect-categories.json";

/**
 * #1349: `/products` renders the four rows from the plan, the strip links to its lists, and the
 * category → product map is pinned to the 106 prospects' actual categories.
 * #2066: each row shows its `loop.items` row state (read, never typed), links to its loop row, and
 * counts calls/paying agents from `events` once the row is live; the disagreement guard fails when
 * the displayed state differs from the row.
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

const LOOP_ITEMS: ProductLoopItem[] = [
  { id: 2054, state: "queued", title: "Build /v1/screen/entity" },
  { id: 2055, state: "queued", title: "Build /v1/legal/litigation-profile" },
  { id: 2056, state: "taken", title: "Build /v1/property/underwrite" },
  { id: 2057, state: "queued", title: "Build /v1/shipping/vessel-risk" },
];

function loopItemsRead(items: readonly ProductLoopItem[] = LOOP_ITEMS) {
  return {
    ok: true as const,
    generatedAt: "2026-12-26T09:00:00.000Z",
    items: items.map((item) => ({
      id: item.id,
      title: item.title ?? "",
      state: item.state,
      gate: null,
      created_at: null,
      closed_at: null,
    })),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  readLoopItems.mockResolvedValue(loopItemsRead());
  selectRowsStrict.mockResolvedValue({ ok: true, rows: [] });
});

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
  it("has exactly the plan's four endpoints, prices, dataset count and build rows", () => {
    expect(PRODUCTS.map((product) => product.path)).toEqual([
      "/v1/screen/entity",
      "/v1/legal/litigation-profile",
      "/v1/property/underwrite",
      "/v1/shipping/vessel-risk",
    ]);
    expect(PRODUCTS.map((product) => [product.slug, product.rowId, product.eventTool])).toEqual([
      ["screen-entity", 2054, "screen_entity"],
      ["litigation-profile", 2055, "litigation_profile"],
      ["property-underwrite", 2056, "property_underwrite"],
      ["vessel-risk", 2057, "vessel_risk"],
    ]);
    expect(new Set(PRODUCTS.map((product) => product.rowId)).size).toBe(PRODUCTS.length);
    expect(new Set(PRODUCTS.map((product) => product.eventTool)).size).toBe(PRODUCTS.length);
    expect(DATASETS).toHaveLength(16);
    for (const product of PRODUCTS) {
      expect(product.method).toBe("POST");
      expect(product.price).toBeNull();
      // No typed state or prepared counts: the page reads state from loop.items and counts from events.
      expect(product).not.toHaveProperty("state");
      expect(product).not.toHaveProperty("calls7d");
      expect(product).not.toHaveProperty("payingAgents7d");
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
    // #2054: the archive.org item's own metadata names Public Domain Mark 1.0, not CC0; the
    // endpoint's "CC0 dockets only" rule emits no docket count until a CC0 source exists.
    expect(byId("federal-court-dockets")?.licence).toContain("Public Domain Mark 1.0");
    expect(byId("federal-court-dockets")?.licence).not.toContain("CC0-1.0");
    expect(byId("ais-archive-2016-to-2020")?.licence).toContain("AISHub terms");
    expect(byId("ofac-sdn")?.licence).toContain("terms not yet read");
    expect(byId("ofac-sdn")?.status).toBe("on-disk");
  });
});

describe("/products renders the four rows and the linked pipeline strip", () => {
  it("renders the four rows with their data, checks, row states and source chips", async () => {
    const html = renderToStaticMarkup(await ProductsPage());
    for (const product of PRODUCTS) {
      expect(html).toContain(`data-product="${product.slug}"`);
      expect(html).toContain(`id="${product.slug}"`);
      expect(html).toContain(product.path);
      expect(html).toContain(escaped(product.buyer));
      expect(html).toContain(escaped(product.input));
      expect(html).toContain(escaped(product.output));
      expect(html).toContain(`data-row-id="${product.rowId}"`);
      expect(html).toContain(`href="/backlog#n${product.rowId}"`);
      expect(html).toContain(`data-row-link="${product.rowId}"`);
    }
    for (const category of ["sanctions", "court-records", "property-tax", "shipping"]) {
      expect(html).toContain(`href="/prospects?category=${category}"`);
      expect(html).toContain(`data-source-chip="${category}"`);
    }
    expect(html).not.toContain("unused");
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    // No live product in the default fixture: calls/agents stay not-measured and events is not read.
    expect(html).toContain('data-calls=""');
    expect(html).toContain('data-agents=""');
    expect(selectRowsStrict).not.toHaveBeenCalled();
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

describe("#2066 row state comes from loop.items and disagrees are caught", () => {
  it("renders each endpoint's own loop row state and link, and matches the row", async () => {
    const items: ProductLoopItem[] = [
      { id: 2054, state: "queued" },
      { id: 2055, state: "taken" },
      { id: 2056, state: "proposed" },
      { id: 2057, state: "closed" },
    ];
    readLoopItems.mockResolvedValue(loopItemsRead(items));
    const html = renderToStaticMarkup(await ProductsPage());
    expect(html).toContain('data-row-id="2054"');
    for (const state of ["queued", "taken", "proposed", "closed"]) {
      expect(html).toContain(`data-row-state="${state}"`);
    }
    expect(displayedStateProblemsFromMarkup(html, items)).toEqual([]);
    expect(() => assertDisplayedStatesMatch(html, items)).not.toThrow();
    // Four build-progress counts render from the same rows.
    for (const state of ["queued", "taken", "proposed", "closed"]) {
      expect(html).toContain(`data-state-count="${state}"`);
    }
    expect(html).toContain("queued <strong>1</strong>");
    expect(html).toContain("closed <strong>1</strong>");
  });

  it("fails the guard when a displayed state disagrees with the loop.items row", async () => {
    const items: ProductLoopItem[] = [
      { id: 2054, state: "queued" },
      { id: 2055, state: "taken" },
      { id: 2056, state: "proposed" },
      { id: 2057, state: "queued" },
    ];
    readLoopItems.mockResolvedValue(loopItemsRead(items));
    const html = renderToStaticMarkup(await ProductsPage());
    const staleRow: ProductLoopItem[] = items.map((item) => (item.id === 2056 ? { ...item, state: "taken" } : item));
    const problems = displayedStateProblemsFromMarkup(html, staleRow);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("row #2056");
    expect(problems[0]).toContain('displayed state "proposed" disagrees with loop.items state "taken"');
    expect(() => assertDisplayedStatesMatch(html, staleRow)).toThrow(/disagrees with loop\.items state/);
  });

  it("shows not read, never a guessed plan state, when loop.items cannot be read", async () => {
    readLoopItems.mockResolvedValue({ ok: false, reason: "forbidden" });
    const html = renderToStaticMarkup(await ProductsPage());
    expect(html).toContain('data-loop-state-error="forbidden"');
    expect(html).toContain("the loop API refused the token (401/403)");
    expect(html).toContain("not read");
    expect(html).not.toContain(">plan<");
    expect(html).not.toContain('data-row-state="plan"');
    expect(html).toContain('data-row-state=""');
    expect(selectRowsStrict).not.toHaveBeenCalled();
  });

  it("names an events read failure on a live row instead of showing zero", async () => {
    readLoopItems.mockResolvedValue(
      loopItemsRead([
        { id: 2054, state: "queued" },
        { id: 2055, state: "queued" },
        { id: 2056, state: "taken" },
        { id: 2057, state: "closed" },
      ]),
    );
    selectRowsStrict.mockResolvedValue({ ok: false, reason: "unreachable" });
    const html = renderToStaticMarkup(await ProductsPage());
    expect(selectRowsStrict).toHaveBeenCalled();
    expect(html).toContain('data-events-error="unreachable"');
    expect(html).toContain("the events table did not answer");
    expect(html).toContain('data-calls=""');
    expect(html).toContain('data-agents=""');
    // The pipeline count is unavailable, not a zero.
    expect(html).toContain("<strong>—</strong> paying agents");
    expect(html).not.toContain("<strong>0</strong> paying agents");
  });

  it("counts calls and paying agents from events once the row is live", async () => {
    const items: ProductLoopItem[] = [
      { id: 2054, state: "queued" },
      { id: 2055, state: "queued" },
      { id: 2056, state: "taken" },
      { id: 2057, state: "closed" },
    ];
    readLoopItems.mockResolvedValue(loopItemsRead(items));
    const now = Date.now();
    const at = (msAgo: number) => new Date(now - msAgo).toISOString();
    const events: ProductEventRow[] = [
      { ts: at(3_600_000), tool: "vessel_risk", payer: "0x1111111111111111111111111111111111111111", decision: "settled" },
      { ts: at(2 * 3_600_000), tool: "vessel_risk", payer: "0x2222222222222222222222222222222222222222", decision: "pay" },
      { ts: at(3 * 3_600_000), tool: "vessel_risk", payer: "0x1111111111111111111111111111111111111111", decision: "settled" },
      { ts: at(4 * 3_600_000), tool: "vessel_risk", payer: null, decision: "settled" },
      { ts: at(1 * 3_600_000), tool: "vessel_risk", payer: "0x3333333333333333333333333333333333333333", decision: "402" },
      { ts: at(10 * 86_400_000), tool: "vessel_risk", payer: "0x4444444444444444444444444444444444444444", decision: "settled" },
      { ts: at(1 * 3_600_000), tool: "screen_entity", payer: "0x5555555555555555555555555555555555555555", decision: "settled" },
    ];
    selectRowsStrict.mockResolvedValue({ ok: true, rows: events });
    const html = renderToStaticMarkup(await ProductsPage());
    expect(selectRowsStrict).toHaveBeenCalledTimes(1);
    const query = selectRowsStrict.mock.calls[0][1] as string;
    expect(query).toContain("tool=in.(vessel_risk)");
    expect(query).toContain("decision=in.(settled,pay)");
    // vessel-risk row #2057: 4 paid calls in window from 2 distinct valid payers.
    expect(html).toContain('data-calls="4"');
    expect(html).toContain('data-agents="2"');
    // The three non-live rows keep the not-measured dash.
    expect((html.match(/data-calls=""/g) ?? []).length).toBe(3);
    expect((html.match(/data-agents=""/g) ?? []).length).toBe(3);
    expect(html).toContain("<strong>2</strong> paying agents");
    expect(displayedStateProblemsFromMarkup(html, items)).toEqual([]);
  });
});

describe("summariseProductEvents tallies only paid product rows in the window", () => {
  it("groups by eventTool, dedupes payers per product and counts the union across products", () => {
    const now = Date.parse("2026-12-26T09:00:00.000Z");
    const rows: ProductEventRow[] = [
      { ts: "2026-12-26T08:00:00.000Z", tool: "screen_entity", payer: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", decision: "settled" },
      { ts: "2026-12-25T08:00:00.000Z", tool: "screen_entity", payer: "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", decision: "pay" },
      { ts: "2026-12-25T07:00:00.000Z", tool: "vessel_risk", payer: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", decision: "settled" },
      { ts: "2026-12-25T06:00:00.000Z", tool: "vessel_risk", payer: "not-an-address", decision: "settled" },
      { ts: "2026-12-18T06:00:00.000Z", tool: "vessel_risk", payer: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", decision: "settled" },
      { ts: "2026-12-25T06:00:00.000Z", tool: "vessel_risk", payer: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", decision: "do_not_pay" },
      { ts: "2026-12-25T06:00:00.000Z", tool: "other_tool", payer: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", decision: "settled" },
    ];
    const summary = summariseProductEvents(rows, { now });
    expect(summary.bySlug["screen-entity"]).toEqual({ calls7d: 2, payingAgents7d: 1 });
    expect(summary.bySlug["vessel-risk"]).toEqual({ calls7d: 2, payingAgents7d: 1 });
    expect(summary.bySlug["litigation-profile"]).toEqual({ calls7d: 0, payingAgents7d: 0 });
    expect(summary.callsTotal).toBe(4);
    // Same wallet on both products counts once in the pipeline union.
    expect(summary.payingAgentsTotal).toBe(1);
  });

  it("builds a bounded tools query for the live products", () => {
    const query = productEventsQuery(["vessel_risk", "screen_entity"], "2026-12-19T09:00:00.000Z", 0);
    expect(query).toContain("tool=in.(vessel_risk,screen_entity)");
    expect(query).toContain("decision=in.(settled,pay)");
    expect(query).toContain("ts=gte.2026-12-19T09%3A00%3A00.000Z");
    expect(query).toContain("limit=1000");
    expect(query).toContain("offset=0");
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
