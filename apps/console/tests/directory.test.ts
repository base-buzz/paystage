import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DirectoryPage from "@/app/directory/page";
import { GET } from "@/app/directory.json/route";
import { GET as schemaGET } from "@/app/directory.schema.json/route";
import { DirectoryTable } from "@/components/DirectoryTable";
import {
  DIRECTORY,
  DYNAMIC_PRICE_LABEL,
  LISTING_MEANING,
  ORDER_EXPLANATION,
  PRICE_LIMITS,
  UPSTREAM_UNSTATED,
  type DirectorySnapshot,
  demandLabel,
  directoryPayload,
  directoryView,
  priceCell,
  priceCounts,
  priceSentence,
} from "@/lib/directory";
import upstreamFixture from "./fixtures/directory-upstream.json";

/**
 * `/directory` and `/directory.json` are one list, not two copies that are supposed to match (#497).
 *
 * The page is server-rendered from the same module the endpoint serves, so this test renders it and compares the
 * result with the endpoint's payload. It also pins the three sentences the page exists to carry — what a listing
 * means, where demand comes from, and why the order is what it is — because those are the claims, not decoration.
 */
const html = renderToStaticMarkup(createElement(DirectoryPage));
const view = directoryView(DIRECTORY);

describe("/directory and /directory.json", () => {
  it("serves exactly the snapshot the page renders, with the same rows", async () => {
    const response = await GET(new Request("https://402board.com/directory.json"));
    expect(response.headers.get("content-type")).toContain("application/json");
    const payload = await response.json();
    expect(payload).toEqual(JSON.parse(JSON.stringify(directoryPayload())));
    expect(payload.rows).toEqual(DIRECTORY.rows);
    expect(payload.rows).toHaveLength(view.rows.length);
  });

  it("links every row to its live resource, and no generator row is left off the page", () => {
    for (const row of view.rows) {
      expect(html).toContain(`href="${row.resource}"`);
      expect(html).toContain(row.host);
    }
    expect(view.withheld).toBe(0);
  });

  it("carries the listing-meaning line and the order, in the page's own words", () => {
    expect(html).toContain(LISTING_MEANING);
    expect(html).toContain(ORDER_EXPLANATION);
    expect(html).toContain("answered a payment challenge when we asked");
    expect(html).toContain("not that anybody paid it");
  });

  it("shows an explorer figure only with its source and date, and 'not known' everywhere else", () => {
    const withDemand = view.rows.filter((row) => row.x402scan !== null);
    const withoutDemand = view.rows.filter((row) => row.x402scan === null);
    expect(withDemand.length).toBe(DIRECTORY.counts.withDemand);
    expect(withoutDemand.length).toBe(DIRECTORY.counts.withoutDemand);

    for (const row of withDemand) {
      expect(row.x402scan!.source).toBe("x402scan");
      expect(row.x402scan!.capturedOn).toBe(DIRECTORY.source.demand!.capturedOn);
      expect(html).toContain(`href="${row.x402scan!.url}"`);
      expect(html).toContain(demandLabel(row.x402scan));
    }
    for (const row of withoutDemand) {
      expect(row.x402scan).toBeNull();
    }
    // One "not known" in the header, the caption, and per row without an explorer match; never a 0 demand cell.
    const notKnown = html.match(/not known/g) ?? [];
    expect(notKnown.length).toBeGreaterThanOrEqual(withoutDemand.length);
    expect(html).not.toContain("0 payments");
    expect(html).toContain("Do not sum this column");
  });

  it("states the order and the visible rows are in it", () => {
    expect(DIRECTORY.ordering.by).toBe("priceUsd");
    expect(DIRECTORY.ordering.direction).toBe("ascending");
    let previous = -1;
    for (const row of view.rows) {
      expect(row.priceUsd).toBeGreaterThanOrEqual(previous);
      previous = row.priceUsd;
    }
  });

  it("says what the census did not verify: four probed endpoints are not listed", () => {
    expect(DIRECTORY.counts.censusRows - DIRECTORY.counts.resources).toBe(DIRECTORY.counts.notAnswered);
    expect(html).toContain(`${DIRECTORY.counts.resources} of the`);
    expect(html).toContain(`${DIRECTORY.counts.notAnswered} endpoints`);
  });

  it("requires upstream in every row, the schema and the published counts (#1253)", async () => {
    const schemaResponse = schemaGET();
    expect(schemaResponse.headers.get("content-type")).toContain("application/schema+json");
    const schema = await schemaResponse.json();
    const rowSchema = schema.properties.rows.items;
    expect(rowSchema.required).toContain("upstream");
    expect(rowSchema.properties.upstream.type).toBe("string");
    expect(rowSchema.properties.upstream.minLength).toBeGreaterThanOrEqual(1);
    expect(schema.properties.counts.required).toContain("unstated");
    expect(schema.properties.counts.required).toContain("withUpstream");

    const unstated = view.rows.filter((row) => row.upstream === UPSTREAM_UNSTATED);
    expect(unstated.length).toBe(DIRECTORY.counts.unstated);
    expect(view.rows.length - unstated.length).toBe(DIRECTORY.counts.withUpstream);
    expect(html).toContain(`${DIRECTORY.counts.withUpstream} of the ${DIRECTORY.counts.resources} rows name an upstream; ${DIRECTORY.counts.unstated} say unstated`);
    expect(html).toContain("none was guessed from a hostname");
    expect(html).toContain("<th scope=\"col\">Price</th><th scope=\"col\">Upstream</th>");
    for (const row of view.rows) {
      expect(typeof row.upstream).toBe("string");
      expect(row.upstream.trim()).not.toBe("");
      expect(html).toContain(row.upstream);
    }
    // `unstated` is rendered as a visible cell, not an empty one.
    expect(html).toContain(`<td data-label="Upstream" class="directory-upstream directory-upstream-unstated">${UPSTREAM_UNSTATED}</td>`);
  });

  it("dates every price and marks a dynamic row instead of showing a flat amount (#1910)", () => {
    for (const row of view.rows) {
      expect(typeof row.quotedAt).toBe("string");
      expect(Number.isNaN(Date.parse(row.quotedAt))).toBe(false);
      expect(typeof row.dynamic).toBe("boolean");
      const cell = priceCell(row);
      expect(cell.text).toContain(row.dynamic ? DYNAMIC_PRICE_LABEL : row.priceUsd.toFixed(4));
      expect(cell.note ?? "").toMatch(/\d{4}-\d{2}-\d{2}/);
    }
    const dynamic = view.rows.filter((row) => row.dynamic);
    expect(dynamic.length).toBe(priceCounts(DIRECTORY).dynamic);
    expect(dynamic.length).toBeGreaterThan(0);
    for (const row of dynamic) {
      expect(html).toContain(DYNAMIC_PRICE_LABEL);
      expect(priceCell(row).text).not.toMatch(/^\$\d/);
    }
    // A fixed stale price is the failure: the snapshot's own check refuses a readable 402 that disagrees.
    for (const row of view.rows.filter((entry) => entry.live.verdict === "agrees" || entry.live.verdict === "refreshed")) {
      expect(Math.round(row.priceUsd * 1e6)).toBe(Math.round(row.live.amountUsd! * 1e6));
    }
  });

  it("states the price provenance, the dynamic count and the limits in the page's own words (#1910)", () => {
    // The rendered markup escapes apostrophes; compare the reader-visible text.
    const text = html.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
    expect(text).toContain(priceSentence(DIRECTORY));
    expect(html).toContain("the live 402 is the authority");
    for (const limit of PRICE_LIMITS) expect(text).toContain(limit);
  });

  it("renders a named vendor and unstated from the fixture (#1253)", () => {
    const fixture = upstreamFixture as unknown as DirectorySnapshot;
    const fixtureHtml = renderToStaticMarkup(createElement(DirectoryTable, { snapshot: fixture }));
    expect(fixtureHtml).toContain('<th scope="col">Price</th><th scope="col">Upstream</th>');
    expect(fixtureHtml).toContain('<td data-label="Upstream" class="directory-upstream">Open-Meteo</td>');
    expect(fixtureHtml).toMatch(/\$0\.0100[\s\S]*?<\/td><td data-label="Upstream" class="directory-upstream">Open-Meteo<\/td>/);
    expect(fixtureHtml).toContain('unstated</td>');
    expect(fixtureHtml).toContain('directory-upstream-unstated');
    expect(fixtureHtml).toContain("1 name an upstream, 1 <code>unstated</code>");
  });
});

describe("/directory.json free HTTP search (#1268)", () => {
  const get = async (query = "") => GET(new Request(`https://402board.com/directory.json${query}`));

  it("returns the full snapshot unchanged when no query parameter is given", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("www-authenticate")).toBeNull();
    const payload = await response.json();
    expect(payload).toEqual(JSON.parse(JSON.stringify(directoryPayload())));
    expect(payload.search).toBeUndefined();
  });

  it("searches over HTTP with ?q= and stays free (200, no 402 challenge)", async () => {
    const response = await get("?q=weather");
    expect(response.status).toBe(200);
    expect(response.status).not.toBe(402);
    expect(response.headers.get("www-authenticate")).toBeNull();
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const payload = await response.json();
    expect(payload.search).toMatchObject({ q: "weather", matched: payload.rows.length, total: DIRECTORY.rows.length });
    expect(payload.rows.length).toBeGreaterThan(0);
    expect(payload.rows.length).toBeLessThan(DIRECTORY.rows.length);
    expect(payload.rows.every((row: { host: string; resource: string }) => `${row.host} ${row.resource}`.toLowerCase().includes("weather"))).toBe(true);
    expect(payload.counts.resources).toBe(payload.rows.length);
    expect(payload.counts.hosts).toBe(new Set(payload.rows.map((row: { host: string }) => row.host)).size);
    expect(payload.counts.withDemand + payload.counts.withoutDemand).toBe(payload.rows.length);
    expect(payload.taxonomy.reduce((sum: number, entry: { count: number }) => sum + entry.count, 0)).toBe(payload.rows.length);
    expect(payload.counts.censusRows).toBe(DIRECTORY.counts.censusRows);
    expect(payload.counts.notAnswered).toBe(DIRECTORY.counts.notAnswered);
    let previous = -1;
    for (const row of payload.rows) {
      expect(row.priceUsd).toBeGreaterThanOrEqual(previous);
      previous = row.priceUsd;
    }
  });

  it("is case-insensitive and combines terms with AND", async () => {
    const upper = await (await get("?q=WEATHER")).json();
    const lower = await (await get("?q=weather")).json();
    expect(upper.rows.map((row: { resource: string }) => row.resource)).toEqual(lower.rows.map((row: { resource: string }) => row.resource));
    const both = await (await get("?q=weather%20stormstation")).json();
    expect(both.search.matched).toBeGreaterThan(0);
    expect(both.search.matched).toBeLessThanOrEqual(lower.search.matched);
    expect(both.rows.every((row: { host: string; resource: string }) => row.host.includes("stormstation") || row.resource.includes("weather"))).toBe(true);
  });

  it("filters by host, category, method and price without changing the order", async () => {
    const host = await (await get("?host=stormstation247.com")).json();
    expect(host.rows.length).toBeGreaterThan(0);
    expect(host.rows.every((row: { host: string }) => row.host === "stormstation247.com")).toBe(true);

    const category = await (await get("?category=search")).json();
    expect(category.rows.length).toBe(DIRECTORY.counts.byCategory.search);
    expect(category.rows.every((row: { category: string }) => row.category === "search")).toBe(true);

    const method = await (await get("?method=POST")).json();
    expect(method.rows.every((row: { method: string }) => row.method === "POST")).toBe(true);

    const cheap = await (await get("?maxPrice=0.001")).json();
    expect(cheap.rows.length).toBeGreaterThan(0);
    expect(cheap.rows.every((row: { priceUsd: number }) => row.priceUsd <= 0.001)).toBe(true);

    const combined = await (await get("?q=weather&category=data&maxPrice=0.01")).json();
    expect(combined.rows.every((row: { category: string; priceUsd: number }) => row.category === "data" && row.priceUsd <= 0.01)).toBe(true);
  });

  it("returns an empty result set rather than falling back to the full list", async () => {
    const payload = await (await get("?q=zzzz-no-such-seller")).json();
    expect(payload.search).toMatchObject({ matched: 0, total: DIRECTORY.rows.length });
    expect(payload.rows).toEqual([]);
    expect(payload.counts.resources).toBe(0);
    expect(payload.counts.hosts).toBe(0);
    expect(payload.taxonomy.every((entry: { count: number }) => entry.count === 0)).toBe(true);
  });
});
