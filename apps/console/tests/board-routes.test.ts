import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import {
  BOARD_ROUTES,
  ROUTE_PROVENANCE_NOTICE,
  ROUTE_SNAPSHOT_DATE,
  ROUTE_SOURCE_FILE,
  hasRouteHost,
  largestRouteHosts,
  normalizeRouteHost,
  routeHostSummary,
} from "@/lib/board-routes";
import {
  formatRouteDescription,
  formatRouteMethod,
  formatRoutePrice,
  hostFilterFromSearch,
  parsePriceUsd,
  searchRoutes,
  type RouteHostData,
} from "@/lib/route-search";

const SHARD_DIR = fileURLToPath(new URL("../public/board-routes", import.meta.url));

function readShard(name: string): RouteHostData[] {
  const text = gunzipSync(readFileSync(join(SHARD_DIR, name))).toString("utf8");
  return JSON.parse(text) as RouteHostData[];
}

describe("the published-route catalogue re-derives from its committed shards", () => {
  it("accounts for every atlas origin entry and route entry in the 2026-11-29 snapshot", () => {
    expect(BOARD_ROUTES.source.file).toBe(ROUTE_SOURCE_FILE);
    expect(ROUTE_SOURCE_FILE).toBe("ops/docs/state/tools-atlas.jsonl");
    expect(ROUTE_SNAPSHOT_DATE).toBe("2026-11-29");
    expect(BOARD_ROUTES.totals.originEntries).toBe(2350);
    expect(BOARD_ROUTES.totals.routeEntries).toBe(399638);
    expect(BOARD_ROUTES.totals.originUrls).toBe(1239);
    expect(BOARD_ROUTES.totals.hosts).toBe(1237);
    expect(BOARD_ROUTES.origins).toHaveLength(BOARD_ROUTES.totals.originEntries);
    expect(BOARD_ROUTES.origins.reduce((sum, entry) => sum + entry.toolCount, 0)).toBe(BOARD_ROUTES.totals.routeEntries);
    expect(BOARD_ROUTES.hosts).toHaveLength(BOARD_ROUTES.totals.hosts);
    expect(BOARD_ROUTES.shards).toHaveLength(BOARD_ROUTES.totals.shards);
  });

  it("every host's published-route count matches the shard the page loads", () => {
    const fromShards = new Map<string, RouteHostData>();
    for (const name of BOARD_ROUTES.shards) {
      for (const entry of readShard(name)) {
        expect(fromShards.has(entry.host)).toBe(false);
        fromShards.set(entry.host, entry);
      }
    }
    expect(fromShards.size).toBe(BOARD_ROUTES.hosts.length);
    let distinct = 0;
    let recorded = 0;
    for (const host of BOARD_ROUTES.hosts) {
      const shard = fromShards.get(host.host);
      expect(shard, host.host).toBeDefined();
      expect(host.shard).toMatch(/^shard-\d{2}\.json\.gz$/);
      expect(shard!.routes.length).toBe(host.routeCount);
      expect(shard!.routeEntryCount).toBe(host.routeEntryCount);
      expect(shard!.entryCount).toBe(host.entryCount);
      expect(shard!.originCount).toBe(host.originCount);
      expect(shard!.date).toBe(host.date);
      expect(host.date).toBe(ROUTE_SNAPSHOT_DATE);
      distinct += host.routeCount;
      recorded += host.routeEntryCount;
      let malformed = 0;
      for (const route of shard!.routes) {
        if (
          route.length !== 4 ||
          (route[0] !== null && typeof route[0] !== "string") ||
          typeof route[1] !== "string" ||
          route[1].trim() === "" ||
          (route[2] !== null && typeof route[2] !== "string") ||
          typeof route[3] !== "string"
        ) {
          malformed += 1;
        }
      }
      expect(malformed, host.host).toBe(0);
    }
    expect(distinct).toBe(BOARD_ROUTES.totals.distinctRoutes);
    expect(recorded).toBe(BOARD_ROUTES.totals.routeEntries);
  });

  it("x402helper.xyz's page gets its route count and a browsable list", () => {
    const host = routeHostSummary("https://X402Helper.xyz/some/path");
    expect(host).not.toBeNull();
    expect(host!.host).toBe("x402helper.xyz");
    expect(host!.routeCount).toBe(36105);
    expect(host!.routeEntryCount).toBe(72210);
    expect(host!.entryCount).toBe(2);
    expect(host!.date).toBe("2026-11-29");
    const rows = readShard(host!.shard).find((entry) => entry.host === "x402helper.xyz")!;
    expect(rows.routes).toHaveLength(36105);
    expect(rows.routes.some((route) => route[1] === "/test-billing")).toBe(true);
    expect(rows.routes.find((route) => route[1] === "/test-billing")?.[2]).toBe("0.001");
  });

  it("the largest-hosts table is derived from the manifest, not typed", () => {
    const top = largestRouteHosts(5);
    expect(top).toHaveLength(5);
    const sorted = [...BOARD_ROUTES.hosts].sort((a, b) => b.routeCount - a.routeCount || a.host.localeCompare(b.host));
    expect(top.map((entry) => entry.host)).toEqual(sorted.slice(0, 5).map((entry) => entry.host));
    expect(top.map((entry) => entry.host)).toContain("x402helper.xyz");
  });

  it("says a published route is not a live or settled one", () => {
    expect(ROUTE_PROVENANCE_NOTICE).toMatch(/published route is not a live route and not a settled one/);
    expect(ROUTE_PROVENANCE_NOTICE).toMatch(/does not call the route/);
  });

  it("only claims a host route page for hosts actually in the atlas", () => {
    expect(hasRouteHost("x402helper.xyz")).toBe(true);
    expect(hasRouteHost("https://X402Helper.xyz/some/path")).toBe(true);
    // ax1-new.vercel.app is the top market listing and is not in the 2026-11-29 route atlas; linking it to /host would 404.
    expect(hasRouteHost("ax1-new.vercel.app")).toBe(false);
    expect(hasRouteHost("")).toBe(false);
    for (const host of BOARD_ROUTES.hosts) expect(hasRouteHost(host.host), host.host).toBe(true);
    const distinctHosts = new Set(BOARD_ROUTES.hosts.map((host) => host.host));
    expect(distinctHosts.size).toBe(BOARD_ROUTES.totals.hosts);
  });
});

describe("route price parsing and search", () => {
  it("keeps numeric quotes, rejects non-numeric descriptions, and never invents a price for null", () => {
    expect(parsePriceUsd("0.001")).toBe(0.001);
    expect(parsePriceUsd("$0.01")).toBe(0.01);
    expect(parsePriceUsd("$500.00.")).toBe(500);
    expect(parsePriceUsd("1.")).toBe(1);
    expect(parsePriceUsd(null)).toBeNull();
    expect(parsePriceUsd("")).toBeNull();
    expect(parsePriceUsd("0.02/chunk")).toBeNull();
    expect(parsePriceUsd("KognaiSkin.mintFee()")).toBeNull();
  });

  it("reads the host filter the host page links with from the query string", () => {
    expect(hostFilterFromSearch("?host=x402helper.xyz")).toBe("x402helper.xyz");
    expect(hostFilterFromSearch("?host=HTTPS%3A%2F%2FX402Helper.xyz%2Fabc&path=%2Fsvg")).toBe("x402helper.xyz");
    expect(hostFilterFromSearch("?host=x402helper.xyz%2F")).toBe("x402helper.xyz");
    expect(hostFilterFromSearch("")).toBe("");
    expect(hostFilterFromSearch("?path=%2Fsvg")).toBe("");
  });

  it("formats quoted and missing prices without rounding the host's own value", () => {
    expect(formatRoutePrice("0.001")).toBe("$0.001");
    expect(formatRoutePrice("$500.00.")).toBe("$500.00");
    expect(formatRoutePrice(null)).toBe("not quoted");
    expect(formatRoutePrice("0.02/chunk")).toBe("0.02/chunk");
    expect(formatRouteMethod(null)).toBe("not stated");
    expect(formatRouteMethod("POST")).toBe("POST");
    expect(normalizeRouteHost("  https://X402Helper.xyz/abc ")).toBe("x402helper.xyz");
  });

  it("ends a crawler-cut description at a word boundary instead of mid-word", () => {
    expect(formatRouteDescription("")).toBe("no description published");
    expect(formatRouteDescription("Short and complete.")).toBe("Short and complete.");
    expect(formatRouteDescription("Forward geocoding that converts a place name or address into coordinates, country, admin r")).toBe(
      "Forward geocoding that converts a place name or address into coordinates, country, admin…",
    );
    expect(formatRouteDescription("Reverse geocoding that converts latitude and longitude into a readable address with city, ")).toBe(
      "Reverse geocoding that converts latitude and longitude into a readable address with city…",
    );
    expect(formatRouteDescription("Snapshot a public URL's security headers, redirect chain, and cookie flags as metadata evi")).toBe(
      "Snapshot a public URL's security headers, redirect chain, and cookie flags as metadata…",
    );
    expect(formatRouteDescription("POST /createTask", "POST", "/createTask")).toBe(
      "no separate description published (the atlas repeats the method and path)",
    );
  });

  const HOSTS: RouteHostData[] = [
    {
      host: "alpha.example",
      date: "2026-11-29",
      at: "2026-11-29T00:00:00Z",
      entryCount: 1,
      originCount: 1,
      routeEntryCount: 3,
      routes: [
        ["GET", "/api/price", "0.001", "price quote"],
        ["POST", "/api/quote", "0.05", "quote"],
        [null, "/api/open", null, "no method or price published"],
      ],
    },
    {
      host: "x402helper.xyz",
      date: "2026-11-29",
      at: "2026-11-29T03:40:45.803Z",
      entryCount: 2,
      originCount: 1,
      routeEntryCount: 4,
      routes: [
        ["GET", "/test-billing", "0.001", "Paid test endpoint"],
        ["POST", "/svg", "0.01", "Generate an SVG icon"],
      ],
    },
  ];

  it("searches by host, path, method and price together and reports the full total", () => {
    const base = { host: "", path: "", method: "", minPrice: null, maxPrice: null };
    expect(searchRoutes(HOSTS, base, 0, 10).total).toBe(5);
    expect(searchRoutes(HOSTS, { ...base, host: "x402helper" }, 0, 10).total).toBe(2);
    expect(searchRoutes(HOSTS, { ...base, path: "/api/" }, 0, 10).total).toBe(3);
    expect(searchRoutes(HOSTS, { ...base, method: "POST" }, 0, 10).rows.map((r) => r.path)).toEqual(["/api/quote", "/svg"]);
    expect(searchRoutes(HOSTS, { ...base, method: "__none__" }, 0, 10).total).toBe(1);
    expect(searchRoutes(HOSTS, { ...base, maxPrice: 0.01 }, 0, 10).total).toBe(3);
    expect(searchRoutes(HOSTS, { ...base, minPrice: 0.01, maxPrice: 0.05 }, 0, 10).total).toBe(2);
    const page = searchRoutes(HOSTS, base, 2, 2);
    expect(page.total).toBe(5);
    expect(page.rows).toHaveLength(2);
    expect(page.rows[0].host).toBe("alpha.example");
    expect(page.rows[0].date).toBe("2026-11-29");
  });

  it("a price filter excludes rows with no numeric quote and counts them", () => {
    const result = searchRoutes(
      HOSTS,
      { host: "", path: "", method: "", minPrice: 0.001, maxPrice: 1 },
      0,
      10,
    );
    expect(result.total).toBe(4);
    expect(result.nonNumericPrice).toBe(1);
  });
});
