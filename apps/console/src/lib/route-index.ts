import "server-only";

import { countRows, selectRowsStrict } from "@/lib/supabase";
import { parseSizeHint, type SizeHint } from "@/lib/route-size-hint";

/**
 * #1291: the route index — every route a seller publishes, read from `public.routes`.
 *
 * The route leaderboard on `/routes` ranks only the advertised per-call routes in a committed snapshot (and its
 * clean list is capped); the tools atlas counts 399,638 route entries across 2,350 origins, and the product table
 * `public.routes` holds one row per (origin, method, path) — 296,755 rows at 2026-12-20, with the advertised price
 * string, the description, the sources that observed the route and the snapshot date.
 *
 * **A published route is not a live route and not a settled payment.** The atlas counts what a host publishes in its
 * own manifest or listing; the observatory counts what transferred. Every surfaced row carries its sources and its
 * snapshot date, and the page prints that sentence beside them.
 */

export const ROUTE_INDEX_NOTE =
  "A published route is what a seller advertises in its own manifest or listing — it is not a live route and not a settled payment. The atlas counts what a host publishes; the observatory counts what transferred.";

export const ROUTE_INDEX_PAGE_SIZE = 50;

export type RouteIndexState = "not_configured" | "no_service_key" | "forbidden" | "unreachable";

export interface PublishedRoute {
  origin: string;
  method: string;
  path: string;
  /** The advertised price string exactly as published; null when the seller advertised none. */
  price: string | null;
  asset: string | null;
  network: string | null;
  payTo: string | null;
  description: string;
  /** #1301: the advertised size hint parsed from the description; null when the seller stated no limit. */
  sizeHint: SizeHint | null;
  sources: string[];
  snapshotDate: string | null;
}

export interface RouteIndexFilters {
  /** A host (scheme/path stripped, lower-cased), matched against the host inside each stored origin URL. */
  origin: string | null;
  /** A path fragment, matched case-insensitively. */
  path: string | null;
  /** An advertised-price fragment, matched case-insensitively (e.g. `0.005`). */
  price: string | null;
}

export interface RouteIndexRead {
  state: "ok" | RouteIndexState;
  rows: PublishedRoute[];
  /** Rows matching the filters on this page. */
  n: number | null;
  /** All rows matching the filters; null when the count could not be read. */
  total: number | null;
  page: number;
  pageSize: number;
}

interface RouteDbRow {
  origin?: string | null;
  method?: string | null;
  path?: string | null;
  price?: string | null;
  asset?: string | null;
  network?: string | null;
  pay_to?: string | null;
  description?: string | null;
  sources?: string[] | null;
  snapshot_date?: string | null;
}

/** PostgREST `ilike` value: the fragment with the characters that end or split a filter neutralised. */
export function likeFragment(value: string): string {
  return value.trim().toLowerCase().replace(/[,()*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

/**
 * The host a filter value names: lower-cased, scheme and path removed, PostgREST-logic characters dropped.
 * `public.routes.origin` stores the seller's full URL (`https://host`, `http://host/path`, sometimes a port),
 * while every host link on the board passes the bare hostname (`/routes?origin=<host>`) (#1957).
 */
export function normalizeOriginHost(value: string): string {
  const lower = value.trim().toLowerCase();
  if (!lower) return "";
  const withoutScheme = lower.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const hostAndPort = withoutScheme.split(/[/?#]/, 1)[0] ?? "";
  return hostAndPort.replace(/[^a-z0-9._:\-\[\]]/g, "");
}

/**
 * PostgREST predicate for a host filter against `public.routes.origin` (#1957).
 *
 * Matches the bare hostname (legacy rows) and the full URL forms — either scheme, optional port, optional trailing
 * path — without matching a substring host (`example.com` must not match `notexample.com`).
 */
export function originHostPredicate(host: string): string {
  const normalized = normalizeOriginHost(host);
  if (!normalized) return "";
  const patterns = [
    normalized,
    `http://${normalized}`,
    `https://${normalized}`,
    `http://${normalized}/*`,
    `https://${normalized}/*`,
    `http://${normalized}:*`,
    `https://${normalized}:*`,
  ];
  return `or=(${patterns.map((pattern) => `origin.ilike.${encodeURIComponent(pattern)}`).join(",")})`;
}

/** The PostgREST query for one page of the route index. Filters are AND-ed: host AND path AND price. */
export function routeIndexQuery(
  filters: RouteIndexFilters,
  { page = 0, pageSize = ROUTE_INDEX_PAGE_SIZE }: { page?: number; pageSize?: number } = {},
): string {
  const parts = [
    "select=origin,method,path,price,asset,network,pay_to,description,sources,snapshot_date",
    "order=origin.asc,path.asc,method.asc",
    `limit=${pageSize}`,
    `offset=${Math.max(0, page) * pageSize}`,
  ];
  const origin = originHostPredicate(filters.origin ?? "");
  if (origin) parts.push(origin);
  const path = filters.path ? likeFragment(filters.path) : "";
  if (path) parts.push(`path=ilike.*${encodeURIComponent(path)}*`);
  const price = filters.price ? likeFragment(filters.price) : "";
  if (price) parts.push(`price=ilike.*${encodeURIComponent(price)}*`);
  return parts.join("&");
}

/** The filter-only query the count uses — the same predicates, no paging. */
export function routeIndexFilterQuery(filters: RouteIndexFilters): string {
  const parts: string[] = [];
  const origin = originHostPredicate(filters.origin ?? "");
  if (origin) parts.push(origin);
  const path = filters.path ? likeFragment(filters.path) : "";
  if (path) parts.push(`path=ilike.*${encodeURIComponent(path)}*`);
  const price = filters.price ? likeFragment(filters.price) : "";
  if (price) parts.push(`price=ilike.*${encodeURIComponent(price)}*`);
  return parts.join("&");
}

export function toPublishedRoute(row: RouteDbRow): PublishedRoute {
  return {
    origin: String(row.origin ?? ""),
    method: String(row.method ?? ""),
    path: String(row.path ?? ""),
    price: row.price === null || row.price === undefined ? null : String(row.price),
    asset: row.asset ?? null,
    network: row.network ?? null,
    payTo: row.pay_to ?? null,
    description: String(row.description ?? ""),
    sizeHint: parseSizeHint(typeof row.description === "string" ? row.description : ""),
    sources: Array.isArray(row.sources) ? row.sources.map(String) : [],
    snapshotDate: row.snapshot_date ?? null,
  };
}

/** Read one page of the route index and the filtered total. A failure is a named state, never a zero. */
export async function readRouteIndex(
  filters: RouteIndexFilters,
  { page = 0, pageSize = ROUTE_INDEX_PAGE_SIZE }: { page?: number; pageSize?: number } = {},
): Promise<RouteIndexRead> {
  const result = await selectRowsStrict<RouteDbRow>("routes", routeIndexQuery(filters, { page, pageSize }));
  if (!result.ok) return { state: result.reason, rows: [], n: null, total: null, page, pageSize };
  const rows = result.rows.map(toPublishedRoute);
  const counted = await countRows("routes", routeIndexFilterQuery(filters), "origin");
  return { state: "ok", rows, n: rows.length, total: counted.ok ? counted.count : null, page, pageSize };
}

/** The published route count for one host — the figure the host page prints beside its route list link. */
export async function readHostRouteCount(host: string): Promise<{ state: "ok" | RouteIndexState; count: number | null }> {
  const origin = originHostPredicate(host);
  if (!origin) return { state: "ok", count: null };
  const counted = await countRows("routes", origin, "origin");
  return counted.ok ? { state: "ok", count: counted.count } : { state: counted.reason, count: null };
}

/** The link from a host page to its own route list. */
export function routesForHostHref(host: string): string {
  return `/routes?origin=${encodeURIComponent(normalizeOriginHost(host) || host.trim().toLowerCase())}`;
}

export function routeIndexFailureSentence(state: RouteIndexState): string {
  switch (state) {
    case "not_configured":
      return "The route index is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)";
    case "no_service_key":
      return "The route index needs a service key the Worker does not have";
    case "forbidden":
      return "The route index refused the read (401/403)";
    case "unreachable":
      return "The route index did not answer";
    default:
      return "The route index could not be read";
  }
}
