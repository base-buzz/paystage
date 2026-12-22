import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { RouteLeaderboard } from "@/components/board-site/RouteLeaderboard";
import { PricedHostsTable } from "@/components/PricedHostsTable";
import type { PricedHostRow } from "@/lib/priced-hosts";
import { BOARD_PAGES } from "@/lib/board-site";
import {
  ROUTE_LEADERBOARD,
  advertisedPriceLabel,
  flagReason,
  leaderboardView,
  malformedGroups,
  hostMedianLabel,
  routesHref,
  sortRoutes,
} from "@/lib/route-leaderboard";

function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1294 route leaderboard snapshot", () => {
  it("derives the atlas counts and distribution the row names", () => {
    const p = ROUTE_LEADERBOARD.population;
    expect(p.routeEntries).toBe(399638);
    expect(p.pricedEntries).toBe(149860);
    expect(p.medianUsd).toBe(0.013);
    expect(p.p90Usd).toBe(0.132);
    expect(p.maxValidUsd).toBe(6600000000000.001);
    expect(p.cleanRoutes + p.flaggedRoutes).toBe(p.validRoutes);
    expect(p.malformedRoutes).toBeGreaterThan(0);
  });

  it("applies the sanity rule to every stored row: >100× host median or malformed", () => {
    const ratio = ROUTE_LEADERBOARD.sanity.ratio;
    expect(ratio).toBe(100);
    for (const row of ROUTE_LEADERBOARD.rows.clean) {
      expect(row.flag).toBe("clean");
      expect(row.priceUsd).not.toBeNull();
      expect(row.hostMedianUsd).not.toBeNull();
      expect(row.priceUsd!).toBeLessThanOrEqual(ratio * row.hostMedianUsd!);
    }
    for (const row of ROUTE_LEADERBOARD.rows.flagged) {
      expect(row.flag).toBe("above-host-median");
      expect(row.priceUsd).not.toBeNull();
      expect(row.hostMedianUsd).not.toBeNull();
      expect(row.priceUsd!).toBeGreaterThan(ratio * row.hostMedianUsd!);
    }
    for (const row of ROUTE_LEADERBOARD.rows.malformed) {
      expect(row.flag).toBe("malformed");
      expect(row.priceUsd).toBeNull();
      expect(/^[0-9]+(\.[0-9]+)?$/.test(row.advertised ?? "") && Number(row.advertised) > 0).toBe(false);
    }
  });

  it("flags the $6.6T parse artifact and keeps the $10,000 agent.api route clean under the averaged median", () => {
    const artifact = ROUTE_LEADERBOARD.rows.flagged.find(
      (row) => row.host === "x402helper.xyz" && row.path === "/f553f2/api/paid/stores",
    );
    expect(artifact).toBeDefined();
    expect(artifact!.advertised).toBe("6600000000000.001");
    expect(artifact!.flag).toBe("above-host-median");
    expect(artifact!.hostMedianUsd).toBe(0.013);

    const topClean = ROUTE_LEADERBOARD.rows.clean[0];
    expect(topClean.host).toBe("agent.api.0x.org");
    expect(topClean.advertised).toBe("10000");
    expect(topClean.hostMedianUsd).toBe(5000.005);
    expect(topClean.flag).toBe("clean");
  });

  it("has a dearest route for a host whose prices are ordinary, from the host summary", () => {
    const view = leaderboardView(ROUTE_LEADERBOARD, "x402helper.xyz");
    expect(view.summary?.host).toBe("x402helper.xyz");
    expect(view.summary?.routeCount).toBe(36105);
    expect(view.summary?.medianUsd).toBe(0.013);
    expect(view.summary?.dearest?.advertised).toBe("6600000000000.001");
    expect(view.flagged.length).toBeGreaterThan(0);
  });
});

describe("#1294 sorting and rendering", () => {
  it("sorts advertised prices both ways and preserves the host filter in links", () => {
    const desc = sortRoutes(ROUTE_LEADERBOARD.rows.clean, "desc");
    const asc = sortRoutes(ROUTE_LEADERBOARD.rows.clean, "asc");
    expect(desc[0].priceUsd!).toBeGreaterThan(desc[desc.length - 1].priceUsd!);
    expect(asc[0].priceUsd!).toBeLessThan(asc[asc.length - 1].priceUsd!);
    expect(asc[0].priceUsd).toBe(desc[desc.length - 1].priceUsd);
    expect(routesHref({ host: "x402helper.xyz", sort: "asc" })).toBe("/routes?origin=x402helper.xyz&sort=asc");
    expect(routesHref({})).toBe("/routes");
  });

  it("renders the page saying advertised price, never revenue, with sortable header links and flagged raw artifact", () => {
    const markup = renderToStaticMarkup(createElement(RouteLeaderboard));
    const copy = text(markup);
    expect(copy).toContain("advertised price");
    const component = readFileSync(new URL("../src/components/board-site/RouteLeaderboard.tsx", import.meta.url), "utf8");
    expect(component).not.toMatch(/\brevenue\b/i);
    expect(copy).toContain("not a settled payment and not income");
    expect(markup).toContain('href="/routes?sort=asc"');
    const ascMarkup = renderToStaticMarkup(createElement(RouteLeaderboard, { search: { sort: "asc" } }));
    expect(ascMarkup).toContain('href="/routes?sort=desc"');
    expect(markup).toContain("above 100× host median");
    expect(markup).toContain("6600000000000.001");
    expect(copy).not.toMatch(/\$6\.6\s*T/i);
    expect(copy).not.toContain("$6,600,000,000,000");
    expect(copy).not.toContain("NaN");
    expect(markup).toContain('data-route-table="clean"');
    expect(markup).toContain('data-route-table="flagged"');
    expect(markup).toContain('data-route-table="malformed"');
    expect(markup).toContain("/routes?origin=agent.api.0x.org");
  });

  it("renders a host-filtered view with the host summary and its rows", () => {
    const markup = renderToStaticMarkup(createElement(RouteLeaderboard, { search: { origin: "x402helper.xyz", sort: "asc" } }));
    const copy = text(markup);
    expect(copy).toContain("Showing advertised routes for x402helper.xyz");
    expect(markup).toContain('data-host-summary="x402helper.xyz"');
    expect(copy).toContain("36,105 published routes");
    expect(copy).toContain("0.013");
    expect(markup).toContain("/routes?origin=x402helper.xyz&amp;sort=desc");
  });

  it("renders an explicit coverage gap for a host with no atlas rows", () => {
    const markup = renderToStaticMarkup(createElement(RouteLeaderboard, { search: { origin: "not-in-atlas.example" } }));
    expect(text(markup)).toContain("not in the tools atlas snapshot");
    expect(text(markup)).toContain("coverage gap, not a zero price");
  });

  it("groups malformed values with a count and an example, never coercing them", () => {
    const groups = malformedGroups(ROUTE_LEADERBOARD.rows.malformed);
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.reduce((total, group) => total + group.count, 0)).toBe(ROUTE_LEADERBOARD.rows.malformed.length);
    expect(groups.some((group) => group.advertised === "$0.002")).toBe(true);
    const markup = renderToStaticMarkup(createElement(RouteLeaderboard));
    expect(text(markup)).toContain("$0.002");
  });

  it("formats clean prices as dollars and leaves flagged raw values unformatted", () => {
    const clean = ROUTE_LEADERBOARD.rows.clean[0];
    expect(advertisedPriceLabel(clean)).toBe("$10,000");
    expect(hostMedianLabel(clean)).toBe("$5,000.005");
    expect(hostMedianLabel({ hostMedianUsd: 0.013 })).toBe("$0.013");
    const flagged = ROUTE_LEADERBOARD.rows.flagged[0];
    expect(flagReason(flagged)).toBe("above 100× host median");
    expect(advertisedPriceLabel({ ...flagged, flag: "malformed" })).toBe(flagged.advertised);
  });
});

describe("#1294 host row links to the view", () => {
  it("is a declared 402board page with a rewrite", () => {
    expect(BOARD_PAGES.some((page) => page.path === "/routes")).toBe(true);
    const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
    expect(config).toContain('boardRewrite("/routes"');
  });

  it("links from a priced host row in the price-index host table", () => {
    const row = {
      host: "x402helper.xyz",
      priceUsd: 0.001,
      priceText: "$0.001",
      priceDate: "2026-12-07",
      visitState: "confirmed",
      origin: "observatory",
      lastStatus: null,
      listedPath: null,
      checkedOn: "2026-12-07",
      neverVisitedReason: null,
    } as unknown as PricedHostRow;
    const markup = renderToStaticMarkup(createElement(PricedHostsTable, { rows: [row] } as never));
    expect(markup).toContain("https://402board.com/routes?origin=x402helper.xyz");
  });

  it("links from the board's host rows and seller rows", () => {
    const market = readFileSync(new URL("../src/components/board-site/MarketSections.tsx", import.meta.url), "utf8");
    const sellers = readFileSync(new URL("../src/app/board-site/sellers/page.tsx", import.meta.url), "utf8");
    const seller = readFileSync(new URL("../src/app/board-site/seller/[address]/page.tsx", import.meta.url), "utf8");
    expect(market).toContain("/routes?origin=${encodeURIComponent(row.host)}");
    expect(sellers).toContain("/routes?origin=${encodeURIComponent(seller.host)}");
    expect(seller).toContain("/routes?origin=${encodeURIComponent(seller.host)}");
  });
});
