import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { MarketTable } from "@/components/board-site/MarketSections";
import type { MarketRow, MarketView } from "@/lib/board-model";
import { MARKET_SOURCE } from "@/lib/listings";
import {
  ENDPOINTS_FIELD_DEFINITION,
  PUBLISHED_ROUTES,
  censusEndpointCountFor,
  publishedRoutesFor,
  publishedRoutesMethodSentence,
  publishedRoutesSentence,
} from "@/lib/published-routes";

vi.mock("@/lib/board", () => ({
  readBoard: async () => ({ ok: false, reason: "not_configured", query: "select=events" }),
  unavailableReason: () => "this build has no settlement index configured",
}));

function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&mdash;/g, "—")
    .replace(/\s+/g, " ")
    .trim();
}

function row(host: string, rank = 1): MarketRow {
  return {
    rank,
    host,
    name: null,
    settlements7d: 16,
    payers7d: 8,
    income7dUsd: 0.33,
    valuePerTransferUsd: null,
    networks: ["eip155:8453"],
    base: true,
    live: null,
    checkedAt: null,
    provenance: ["observatory"],
    payees: [],
    indexed: null,
  };
}

function market(rows: MarketRow[]): MarketView {
  return {
    now: Date.parse("2026-12-15T12:00:00Z"),
    source: MARKET_SOURCE,
    rows,
    summary: {
      marketSellers: rows.length,
      ranked: rows.length,
      withKnownPayee: 0,
      withoutPayee: rows.length,
      indexSettlements7d: 0,
      indexAttributed7d: 0,
      indexDropped7d: 0,
      truncated: false,
      settledLastHour: 0,
      hot: [],
    },
  };
}

describe("published routes beside the census endpoint count (#1289)", () => {
  it("records x402helper's own OpenAPI count and the census endpoint count separately", () => {
    expect(PUBLISHED_ROUTES.source.byteBudget).toBe(62_500_000);
    expect(publishedRoutesFor("x402helper.xyz")).toMatchObject({
      kind: "openapi",
      sourceUrl: "https://x402helper.xyz/openapi.json",
      readOn: "2026-12-15",
      routesPublished: 11500,
      countIsFloor: true,
      contentLength: 171727034,
    });
    expect(censusEndpointCountFor("x402helper.xyz")).toBe(4);
    expect(censusEndpointCountFor("nginx402.com")).toBe(5);
  });

  it("renders the exact row sentence with source, date and the floor caveat", () => {
    const sentence = publishedRoutesSentence("x402helper.xyz");
    expect(sentence).toContain("11,500 routes published · 4 endpoints probed");
    expect(sentence).toContain("source: https://x402helper.xyz/openapi.json, read 2026-12-15");
    expect(sentence).toContain("first 62.5 MB of 172 MB — a floor");
  });

  it("says a host without a published list has none, and a host not in the capture is not recorded", () => {
    expect(publishedRoutesSentence("blockrun-staging-5552d27-035200-vbsbhh7lea-uc.a.run.app")).toContain(
      "no published route list",
    );
    expect(publishedRoutesSentence("not-in-the-capture.example")).toBe("no published route list recorded");
    expect(publishedRoutesSentence("api.exa.ai")).toContain("42 routes published · 2 endpoints probed");
  });

  it("renders both units on the market host row and the no-list state beside it", () => {
    const html = renderToStaticMarkup(
      createElement(MarketTable, {
        market: market([
          row("x402helper.xyz", 1),
          row("blockrun-staging-5552d27-035200-vbsbhh7lea-uc.a.run.app", 2),
          row("not-in-the-capture.example", 3),
        ]),
      }),
    );
    const text = textOf(html);
    expect(text).toContain("11,500 routes published · 4 endpoints probed");
    expect(text).toContain("source: https://x402helper.xyz/openapi.json, read 2026-12-15");
    expect(text).toContain("no published route list");
    expect(text).toContain("no published route list recorded");
    expect(html).toContain('data-published-routes="x402helper.xyz"');
    expect(html).toContain('data-endpoints-probed="4"');
  });

  it("defines what the census endpoints field counts on the method page", async () => {
    const { default: MethodPage } = await import("@/app/board-site/method/page");
    const markup = textOf(renderToStaticMarkup(await MethodPage()));
    expect(ENDPOINTS_FIELD_DEFINITION).toContain("probe count");
    expect(markup).toContain("What endpoints counts");
    expect(markup).toContain(ENDPOINTS_FIELD_DEFINITION.replace(/`/g, ""));
    expect(markup).toContain("routes-published figure");
    expect(publishedRoutesMethodSentence()).toContain("streamed at most 62.5 MB per spec");
  });
});
