import { describe, expect, it } from "vitest";

import {
  ORIGIN_UNVERIFIED,
  X402HELPER_APPS,
  prefixById,
  prefixesByRouteCount,
  routeSource,
  searchX402helperRoutes,
} from "@/lib/x402helper-apps";

/**
 * #1336 — x402helper's manifest read as app-scoped prefixes, never hosts.
 * These run against the committed snapshot the page reads, so a regenerated manifest that loses
 * a route's source, drops `origin unverified`, or stops flagging a duplicate route set fails here.
 */
describe("the x402helper app-prefix snapshot", () => {
  it("carries the 2026-12-20 manifest's counts, generatedAt and proxy-only servers", () => {
    expect(X402HELPER_APPS.source.generatedAt).toBe("2026-12-20T19:45:33.277Z");
    expect(X402HELPER_APPS.source.servers).toEqual(["https://nginx402.com", "https://x402helper.xyz"]);
    expect(X402HELPER_APPS.source.perAppHost).toBeNull();
    expect(X402HELPER_APPS.totals).toMatchObject({
      resources: 36094,
      prefixedRoutes: 36082,
      appPrefixes: 1949,
      plainRoutes: 12,
      singleRoutePrefixes: 485,
      distinctRouteSets: 1602,
      sharedRouteSets: 257,
      duplicatePrefixes: 604,
    });
    expect(X402HELPER_APPS.originStatus).toBe("origin unverified");
  });

  it("labels every route's source as `x402helper app <prefix>` and its origin as unverified", () => {
    const result = searchX402helperRoutes({ prefix: "c8715d", path: "scan" });
    expect(result.total).toBe(1);
    expect(result.rows[0]).toMatchObject({
      prefix: "c8715d",
      path: "/c8715d/scan",
      source: "x402helper app c8715d",
      originStatus: "origin unverified",
    });
    expect(routeSource("c8715d")).toBe("x402helper app c8715d");
    expect(searchX402helperRoutes({ prefix: "c8715d", pageSize: 100 }).rows.every((row) => row.source === "x402helper app c8715d" && row.originStatus === ORIGIN_UNVERIFIED)).toBe(true);
    expect(prefixesByRouteCount(5).map((entry) => entry.prefix)).toEqual(["c8715d", "db9834", "913e56", "fab23e", "45c9fe"]);
  });

  it("flags two prefixes that share a route set as duplicates", () => {
    const report = X402HELPER_APPS.duplicateSets.find((set) => set.routeCount === 1 && set.routeSuffixes[0] === "report")!;
    expect(report.prefixCount).toBe(12);
    const first = prefixById(report.prefixes[0])!;
    expect(first.duplicate).toBe(true);
    expect(first.routeSetId).toBe(report.routeSetId);
    expect(first.duplicateWith).toEqual(report.prefixes.slice(1));
    const set = X402HELPER_APPS.duplicateSets.find((candidate) => candidate.prefixCount === 11)!;
    expect(set.routeSuffixes).toEqual(["search", "search/deep"]);
    expect(X402HELPER_APPS.duplicateSets.find((candidate) => candidate.prefixCount === 10)!.routeSuffixes).toEqual([""]);
  });

  it("never stores a prefix as a hostname", () => {
    expect(X402HELPER_APPS.prefixes.every((entry) => /^[a-z0-9]{4,8}$/.test(entry.prefix))).toBe(true);
    expect(X402HELPER_APPS.prefixes.some((entry) => entry.prefix.includes("."))).toBe(false);
  });
});
