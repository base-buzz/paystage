/**
 * x402helper's manifest read as app-scoped prefixes (#1336).
 *
 * The committed summary and route files are written by `scripts/gen-x402helper-apps.mjs` from the
 * 2026-12-20 manifest snapshot (`generatedAt` 2026-12-20T19:45:33.277Z, #2036). The manifest names only the
 * proxy's servers — nginx402.com and x402helper.xyz — and carries no per-app host, so every route
 * below is labelled `origin unverified`. A prefix is an app, not a domain.
 */
import summaryJson from "../../data/x402helper-apps.generated.json";
import routesJson from "../../data/x402helper-app-routes.generated.json";

export const ORIGIN_UNVERIFIED = "origin unverified" as const;
export const APP_SOURCE_PREFIX = "x402helper app " as const;
export const ROUTE_SOURCE_FORMAT = "x402helper app <prefix>" as const;

export interface X402helperSource {
  url: string;
  manifestUrl: string | null;
  generatedAt: string;
  bytes: number;
  sha256: string;
  servers: string[];
  perAppHost: null;
  note: string;
}

export interface X402helperPrefix {
  prefix: string;
  routeCount: number;
  routeSetId: string;
  duplicate: boolean;
  duplicateGroupSize: number;
  duplicateWith: string[];
}

export interface X402helperDuplicateSet {
  routeSetId: string;
  routeCount: number;
  prefixCount: number;
  prefixes: string[];
  routeSuffixes: string[];
}

export interface X402helperPlainRoute {
  path: string;
  method: string | null;
  priceUsd: string | null;
  source: string;
  originStatus: typeof ORIGIN_UNVERIFIED;
}

export interface X402helperTotals {
  resources: number;
  prefixedRoutes: number;
  appPrefixes: number;
  plainRoutes: number;
  singleRoutePrefixes: number;
  distinctRouteSets: number;
  sharedRouteSets: number;
  duplicatePrefixes: number;
  duplicatePrefixShare: number;
  top10Routes: number;
  top10Share: number;
  top100Routes: number;
  top100Share: number;
  largestPrefixes: { prefix: string; routeCount: number; duplicate: boolean }[];
}

export interface X402helperAppsSnapshot {
  schema: string;
  source: X402helperSource;
  originStatus: typeof ORIGIN_UNVERIFIED;
  definition: string;
  totals: X402helperTotals;
  plainRoutes: X402helperPlainRoute[];
  duplicateSets: X402helperDuplicateSet[];
  prefixes: X402helperPrefix[];
}

interface X402helperRoutesFile {
  schema: string;
  source: {
    url: string;
    manifestUrl: string | null;
    generatedAt: string;
    bytes: number;
    sha256: string;
  };
  originStatus: typeof ORIGIN_UNVERIFIED;
  sourceFormat: typeof ROUTE_SOURCE_FORMAT;
  routesByPrefix: Record<string, [string, string | null, string | null][]>;
}

export interface X402helperRouteRow {
  prefix: string;
  suffix: string;
  path: string;
  method: string | null;
  priceUsd: string | null;
  /** `x402helper app <prefix>` — never a hostname. */
  source: string;
  /** The manifest carries no per-app host, so this is always `origin unverified`. */
  originStatus: typeof ORIGIN_UNVERIFIED;
  routeSetId: string;
  duplicate: boolean;
  duplicateGroupSize: number;
}

export interface X402helperRouteSearch {
  total: number;
  rows: X402helperRouteRow[];
  page: number;
  pageSize: number;
  totalPages: number;
  prefixQuery: string;
  pathQuery: string;
}

export const X402HELPER_APPS = summaryJson as X402helperAppsSnapshot;
const ROUTES = routesJson as unknown as X402helperRoutesFile;

const PREFIXES_BY_ID = new Map(X402HELPER_APPS.prefixes.map((entry) => [entry.prefix, entry]));
const PREFIX_NAMES = Object.keys(ROUTES.routesByPrefix).sort();

/** Prefixes ordered by route count, then id — the page's top-prefix view. */
export function prefixesByRouteCount(limit?: number): X402helperPrefix[] {
  const sorted = [...X402HELPER_APPS.prefixes].sort(
    (a, b) => b.routeCount - a.routeCount || a.prefix.localeCompare(b.prefix),
  );
  return typeof limit === "number" ? sorted.slice(0, limit) : sorted;
}

export function prefixById(prefix: string): X402helperPrefix | null {
  return PREFIXES_BY_ID.get(prefix.toLowerCase()) ?? null;
}

export function routeSource(prefix: string): string {
  return `${APP_SOURCE_PREFIX}${prefix}`;
}

export function routePath(prefix: string, suffix: string): string {
  return `/${prefix}/${suffix}`;
}

export function formatRoutePrice(priceUsd: string | null): string {
  if (priceUsd === null) return "not stated";
  return `$${priceUsd}`;
}

export function formatRouteMethod(method: string | null): string {
  return method ?? "not stated";
}

/**
 * Search the app-scoped route rows by prefix and/or path. Every row carries its `x402helper app
 * <prefix>` source and the literal origin status; the manifest has no per-app host to show.
 */
export function searchX402helperRoutes({
  prefix = "",
  path = "",
  page = 1,
  pageSize = 25,
}: {
  prefix?: string;
  path?: string;
  page?: number;
  pageSize?: number;
} = {}): X402helperRouteSearch {
  const prefixQuery = prefix.trim().toLowerCase();
  const pathQuery = path.trim().toLowerCase();
  const safePageSize = Math.max(1, Math.min(100, Math.trunc(Number.isFinite(pageSize) ? pageSize : 25)));
  const totalPages = 1;
  let total = 0;
  const rows: X402helperRouteRow[] = [];
  const requestedPage = Math.max(1, Math.trunc(Number.isFinite(page) ? page : 1));
  const start = (requestedPage - 1) * safePageSize;
  const end = start + safePageSize;

  for (const prefixName of PREFIX_NAMES) {
    if (prefixQuery !== "" && !prefixName.includes(prefixQuery)) continue;
    const entry = PREFIXES_BY_ID.get(prefixName) ?? null;
    const routes = ROUTES.routesByPrefix[prefixName] ?? [];
    for (const [suffix, method, priceUsd] of routes) {
      const fullPath = routePath(prefixName, suffix);
      if (pathQuery !== "" && !fullPath.toLowerCase().includes(pathQuery) && !suffix.toLowerCase().includes(pathQuery)) continue;
      if (total >= start && total < end) {
        rows.push({
          prefix: prefixName,
          suffix,
          path: fullPath,
          method,
          priceUsd,
          source: routeSource(prefixName),
          originStatus: ORIGIN_UNVERIFIED,
          routeSetId: entry?.routeSetId ?? "",
          duplicate: entry?.duplicate === true,
          duplicateGroupSize: entry?.duplicateGroupSize ?? 1,
        });
      }
      total += 1;
    }
  }
  const totalPagesReal = Math.max(1, Math.ceil(total / safePageSize));
  const currentPage = Math.min(requestedPage, totalPagesReal);
  if (currentPage !== requestedPage && total > 0) {
    return searchX402helperRoutes({ prefix, path, page: currentPage, pageSize: safePageSize });
  }
  return {
    total,
    rows,
    page: currentPage,
    pageSize: safePageSize,
    totalPages: totalPagesReal || totalPages,
    prefixQuery,
    pathQuery,
  };
}

/** The literal "origin unverified" badge text on a route row. */
export function originStatusLabel(): string {
  return ORIGIN_UNVERIFIED;
}
