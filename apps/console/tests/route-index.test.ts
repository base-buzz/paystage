import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The route index reaches `server-only` through the Supabase helper; no test opens a socket.
vi.mock("server-only", () => ({}));
const supabase = vi.hoisted(() => ({ selectRowsStrict: vi.fn(), countRows: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  selectRowsStrict: supabase.selectRowsStrict,
  countRows: supabase.countRows,
}));

import { RouteIndex, routeIndexHref } from "@/components/board-site/RouteIndex";
import {
  ROUTE_INDEX_NOTE,
  likeFragment,
  normalizeOriginHost,
  originHostPredicate,
  readHostRouteCount,
  readRouteIndex,
  routeIndexFilterQuery,
  routeIndexQuery,
  routesForHostHref,
  toPublishedRoute,
} from "@/lib/route-index";

const ROW = {
  origin: "x402helper.xyz",
  method: "GET",
  path: "/f553f2/api/paid/stores",
  price: "0.001",
  asset: null,
  network: null,
  pay_to: "0x1111111111111111111111111111111111111111",
  description: "Curated JSON directory",
  sources: ["mcp", "openapi"],
  snapshot_date: "2026-11-29",
};

describe("#1291 the route index query is host AND path AND advertised price, paged", () => {
  it("builds the filters, order and paging", () => {
    const query = routeIndexQuery({ origin: "X402Helper.xyz", path: "/api/", price: "0.005" }, { page: 2 });
    expect(query).toContain("or=(origin.ilike.x402helper.xyz,");
    expect(query).toContain("origin.ilike.https%3A%2F%2Fx402helper.xyz");
    expect(query).toContain("origin.ilike.https%3A%2F%2Fx402helper.xyz%2F*");
    expect(query).toContain("path=ilike.*%2Fapi%2F*");
    expect(query).toContain("price=ilike.*0.005*");
    expect(query).toContain("order=origin.asc,path.asc,method.asc");
    expect(query).toContain("limit=50");
    expect(query).toContain("offset=100");
    expect(query).toContain("snapshot_date");
  });

  it("emits no filter when nothing is asked and strips characters that split a filter", () => {
    const empty = routeIndexQuery({ origin: null, path: null, price: null });
    expect(empty).not.toContain("origin=");
    expect(empty).not.toContain("path=");
    expect(empty).not.toContain("price=");
    expect(empty).toContain("offset=0");
    expect(likeFragment(" a,b(c)* ")).toBe("a b c");
    expect(routeIndexFilterQuery({ origin: "x402helper.xyz", path: null, price: null })).toBe(
      originHostPredicate("x402helper.xyz"),
    );
  });

  it("#1957 matches a bare host against the full URL public.routes.origin stores", () => {
    // The row's origin is a full URL; the board's links pass the hostname. The filter covers http/https,
    // optional path and port, and never becomes a substring match on another host.
    expect(normalizeOriginHost(" X402Helper.xyz ")).toBe("x402helper.xyz");
    expect(normalizeOriginHost("https://X402Helper.xyz/some/path")).toBe("x402helper.xyz");
    expect(normalizeOriginHost("https://x402helper.xyz:8443/api")).toBe("x402helper.xyz:8443");
    expect(normalizeOriginHost("")).toBe("");
    const predicate = originHostPredicate("x402helper.xyz");
    expect(predicate).toBe(
      "or=(" +
        [
          "origin.ilike.x402helper.xyz",
          "origin.ilike.http%3A%2F%2Fx402helper.xyz",
          "origin.ilike.https%3A%2F%2Fx402helper.xyz",
          "origin.ilike.http%3A%2F%2Fx402helper.xyz%2F*",
          "origin.ilike.https%3A%2F%2Fx402helper.xyz%2F*",
          "origin.ilike.http%3A%2F%2Fx402helper.xyz%3A*",
          "origin.ilike.https%3A%2F%2Fx402helper.xyz%3A*",
        ].join(",") +
        ")",
    );
    expect(predicate).not.toContain("*x402helper");
    expect(originHostPredicate("https://X402Helper.xyz/api")).toBe(predicate);
    expect(originHostPredicate("  ")).toBe("");
  });

  it("#1957 reads a stored full-URL origin via the hostname filter and links the host back to it", async () => {
    // Both origin forms: the board's link carries the bare host, the table row stores the full URL.
    const stored = { ...ROW, origin: "https://x402helper.xyz" };
    expect(routesForHostHref(stored.origin)).toBe(routesForHostHref("x402helper.xyz"));
    expect(routesForHostHref("https://x402helper.xyz/api")).toBe("/routes?origin=x402helper.xyz");
    supabase.selectRowsStrict.mockResolvedValueOnce({ ok: true, rows: [stored] });
    supabase.countRows.mockResolvedValueOnce({ ok: true, count: 36109 });
    const read = await readRouteIndex({ origin: "x402helper.xyz", path: null, price: null });
    expect(supabase.selectRowsStrict).toHaveBeenLastCalledWith(
      "routes",
      expect.stringContaining("origin.ilike.https%3A%2F%2Fx402helper.xyz"),
    );
    expect(read).toMatchObject({ state: "ok", n: 1, total: 36109 });
    expect(read.rows[0].origin).toBe("https://x402helper.xyz");
    supabase.countRows.mockResolvedValueOnce({ ok: true, count: 36109 });
    expect(await readHostRouteCount(stored.origin)).toEqual({ state: "ok", count: 36109 });
    expect(supabase.countRows).toHaveBeenLastCalledWith("routes", originHostPredicate("x402helper.xyz"), "origin");
  });

  it("maps a database row and builds the host link", () => {
    expect(toPublishedRoute(ROW)).toEqual({
      origin: "x402helper.xyz",
      method: "GET",
      path: "/f553f2/api/paid/stores",
      price: "0.001",
      asset: null,
      network: null,
      payTo: "0x1111111111111111111111111111111111111111",
      description: "Curated JSON directory",
      sizeHint: null,
      sources: ["mcp", "openapi"],
      snapshotDate: "2026-11-29",
    });
    expect(toPublishedRoute({ origin: "x", path: "/a", price: null })).toMatchObject({ price: null, sources: [], snapshotDate: null });
    expect(routesForHostHref("X402Helper.xyz")).toBe("/routes?origin=x402helper.xyz");
  });
});

describe("#1291 readRouteIndex reads public.routes and never turns a failure into a zero", () => {
  it("returns the page of rows and the filtered total", async () => {
    supabase.selectRowsStrict.mockResolvedValueOnce({ ok: true, rows: [ROW] });
    supabase.countRows.mockResolvedValueOnce({ ok: true, count: 36109 });
    const read = await readRouteIndex({ origin: "x402helper.xyz", path: null, price: null }, { page: 0 });
    expect(supabase.selectRowsStrict).toHaveBeenCalledWith(
      "routes",
      expect.stringContaining("origin.ilike.https%3A%2F%2Fx402helper.xyz"),
    );
    expect(supabase.countRows).toHaveBeenCalledWith("routes", originHostPredicate("x402helper.xyz"), "origin");
    expect(read.state).toBe("ok");
    expect(read.n).toBe(1);
    expect(read.total).toBe(36109);
    expect(read.rows[0].path).toBe("/f553f2/api/paid/stores");
  });

  it("names the failure and carries no count when the view cannot be read", async () => {
    supabase.selectRowsStrict.mockResolvedValueOnce({ ok: false, reason: "forbidden", status: 403 });
    const read = await readRouteIndex({ origin: null, path: null, price: null });
    expect(read.state).toBe("forbidden");
    expect(read.rows).toEqual([]);
    expect(read.total).toBeNull();
    expect(read.n).toBeNull();
  });

  it("counts one host's published routes; a missing count is null, not zero", async () => {
    supabase.countRows.mockResolvedValueOnce({ ok: true, count: 36109 });
    expect(await readHostRouteCount("X402Helper.xyz")).toEqual({ state: "ok", count: 36109 });
    expect(supabase.countRows).toHaveBeenLastCalledWith("routes", originHostPredicate("x402helper.xyz"), "origin");
    supabase.countRows.mockResolvedValueOnce({ ok: false, reason: "unreachable" });
    expect(await readHostRouteCount("x402helper.xyz")).toEqual({ state: "unreachable", count: null });
  });
});

describe("#1291 the route index renders published rows, their sources and date, and says they are not live", () => {
  it("renders the table with the not-live note and the row's evidence", () => {
    const markup = renderToStaticMarkup(
      createElement(RouteIndex, {
        filters: { origin: "x402helper.xyz", path: null, price: null },
        read: { state: "ok", rows: [toPublishedRoute(ROW)], n: 1, total: 36109, page: 0, pageSize: 50 },
      }),
    );
    expect(markup).toContain("A published route is not a live route");
    expect(markup).toContain(ROUTE_INDEX_NOTE);
    expect(markup).toContain("data-route-index-table");
    expect(markup).toContain("x402helper.xyz");
    expect(markup).toContain("/f553f2/api/paid/stores");
    expect(markup).toContain("0.001");
    expect(markup).toContain("mcp, openapi");
    expect(markup).toContain("2026-11-29");
    expect(markup).toContain("36,109 published routes");
    expect(markup).toContain('name="origin"');
    expect(markup).toContain('name="path"');
    expect(markup).toContain('name="price"');
  });

  it("renders a named absence when the index is unreadable, not an empty table", () => {
    const markup = renderToStaticMarkup(
      createElement(RouteIndex, {
        filters: { origin: null, path: null, price: null },
        read: { state: "forbidden", rows: [], n: null, total: null, page: 0, pageSize: 50 },
      }),
    );
    expect(markup).toContain("data-absence");
    expect(markup).toContain("refused the read");
    expect(markup).not.toContain("data-route-index-table");
  });

  it("renders words, not a zero, when nothing matches", () => {
    const markup = renderToStaticMarkup(
      createElement(RouteIndex, {
        filters: { origin: "nope.example", path: null, price: null },
        read: { state: "ok", rows: [], n: 0, total: 0, page: 0, pageSize: 50 },
      }),
    );
    expect(markup).toContain("No published route matches these filters");
    expect(markup).not.toContain("data-route-index-table");
  });

  it("carries the filters into the pager link", () => {
    expect(routeIndexHref({ origin: "x402helper.xyz", path: "/api", price: "0.005" }, 1)).toBe(
      "/routes?origin=x402helper.xyz&path=%2Fapi&price=0.005&page=1",
    );
    expect(routeIndexHref({ origin: null, path: null, price: null })).toBe("/routes");
  });
});

describe("#1291 the pages that must surface the route index do", () => {
  it("the routes page reads the index and renders it beside the leaderboard", () => {
    const routes = readFileSync(new URL("../src/app/board-site/routes/page.tsx", import.meta.url), "utf8");
    expect(routes).toContain('import { RouteIndex } from "@/components/board-site/RouteIndex"');
    expect(routes).toContain("await readRouteIndex(filters");
    expect(routes).toContain("<RouteIndex read={routeIndex} filters={filters} />");
  });

  it("the host (seller) page prints its published route count and links to its route list", () => {
    const seller = readFileSync(new URL("../src/app/board-site/seller/[address]/page.tsx", import.meta.url), "utf8");
    expect(seller).toContain("await readHostRouteCount(seller.host)");
    expect(seller).toContain("routesForHostHref(seller.host)");
    expect(seller).toContain("a published route is not a live route and not a settled payment");
  });

  it("the x402helper page links its atlas route count to the route index", () => {
    const helper = readFileSync(new URL("../src/app/board-site/x402helper/page.tsx", import.meta.url), "utf8");
    expect(helper).toContain('routesForHostHref("x402helper.xyz")');
    expect(helper).toContain('ROUTE_LEADERBOARD.hosts.find((entry) => entry.host === "x402helper.xyz")');
  });
});
