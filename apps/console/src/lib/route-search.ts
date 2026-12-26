/**
 * The route catalogue's pure half (#1291).
 *
 * A route row is what an origin's own OpenAPI or manifest published in the tools atlas: method, path, quoted price
 * and description, dated by the atlas snapshot. It is **published, not live and not settled** — these helpers filter
 * the recorded rows and never fetch a route, call a payee or read a settlement.
 *
 * Kept free of the generated manifest so the browser search component can import it without shipping the manifest.
 */

/** One route as the shard stores it: [method, path, price, desc]. `method` and `price` are null when the atlas did not name them. */
export type RouteTuple = [string | null, string, string | null, string];

export interface RouteHostData {
  host: string;
  date: string;
  at: string;
  entryCount: number;
  originCount: number;
  routeEntryCount: number;
  routes: RouteTuple[];
}

/**
 * Read the `?host=` query the host page links with, so "search this host in the full catalogue" opens with that host
 * already filtered instead of showing the whole atlas. Returns the normalised lowercase host or an empty string.
 */
export function hostFilterFromSearch(search: string): string {
  const raw = (new URLSearchParams(search).get("host") ?? "").trim().toLowerCase();
  if (raw === "") return "";
  if (/^https?:\/\//.test(raw)) {
    try {
      return new URL(raw).hostname.toLowerCase();
    } catch {
      return raw;
    }
  }
  return raw.replace(/\/+$/, "");
}

export interface RouteFilters {
  host: string;
  path: string;
  method: string;
  minPrice: number | null;
  maxPrice: number | null;
}

export interface RouteRow {
  host: string;
  method: string | null;
  path: string;
  price: string | null;
  desc: string;
  date: string;
}

export interface RouteSearchResult {
  total: number;
  rows: RouteRow[];
  /** Rows in the scanned population whose price cell is not a numeric quote (never matched by a price filter). */
  nonNumericPrice: number;
}

/**
 * Parse a route's quoted price into a dollar number, or null when the atlas did not state a numeric quote.
 * The atlas keeps the host's own price string (`0.001`, `$0.01`, `$500.00.`) and a few non-numeric descriptions
 * (`0.02/chunk`, `KognaiSkin.mintFee()`); those stay non-numeric and are never coerced into a price.
 */
export function parsePriceUsd(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const cleaned = trimmed
    .replace(/^\$/, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "")
    .replace(/\.$/, "");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** How a quoted price is shown: `$0.001` when numeric, the host's own string when not, `not quoted` when absent. */
export function formatRoutePrice(raw: string | null): string {
  if (raw === null || raw.trim() === "") return "not quoted";
  const numeric = parsePriceUsd(raw);
  if (numeric === null) return raw.trim();
  const cleaned = raw
    .trim()
    .replace(/^\$/, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "")
    .replace(/\.$/, "");
  return `$${cleaned}`;
}

/** The atlas writes `null` method where a manifest named a path without an HTTP verb; the page says so instead of inventing one. */
export function formatRouteMethod(method: string | null): string {
  return method === null || method.trim() === "" ? "not stated" : method;
}


/** The atlas crawler stores descriptions up to this many characters; longer prose was cut off at source. */
export const ROUTE_DESCRIPTION_CAP = 90;

/**
 * Show a description at a word boundary. The atlas records many descriptions cut mid-word at its crawler cap; a
 * row that stops mid-word reads like a CSS clip, so a capped description is trimmed back to its last whole word and
 * marked with an ellipsis. Complete descriptions pass through untouched, and an empty one is never a blank cell.
 */
export function formatRouteDescription(raw: string, method?: string | null, path?: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "no description published";
  /** Some atlas rows repeat the method and path as their description; say so rather than printing it twice. */
  const routeLabel = path === undefined ? "" : `${method ? `${method} ` : ""}${path}`;
  if (routeLabel !== "" && trimmed === routeLabel) {
    return "no separate description published (the atlas repeats the method and path)";
  }
  if (trimmed.length < ROUTE_DESCRIPTION_CAP - 1) return trimmed;
  if (/[.!?)]$/.test(trimmed)) return trimmed;
  /** The crawler cut at a comma or other separator: keep the last whole word and mark the cut. */
  if (/[,;:\-]$/.test(trimmed)) {
    return `${trimmed.replace(/[\s,;:.!?-]+$/, "")}…`;
  }
  /** The last token may be a fragment of a longer word; drop it so the ellipsis follows a whole word. */
  const base = trimmed.replace(/[\s,;:.!?-]+$/, "").trim();
  const lastSpace = base.lastIndexOf(" ");
  const cut = lastSpace > 20 ? base.slice(0, lastSpace) : base;
  return `${cut.replace(/[\s,;:.!?-]+$/, "")}…`;
}

/**
 * Filter the loaded route rows for the browser view. The total is counted over the whole population; only the
 * requested page is materialised, so a search over the full atlas does not allocate a result object per route.
 */
export function searchRoutes(
  hosts: readonly RouteHostData[],
  filters: RouteFilters,
  offset: number,
  limit: number,
): RouteSearchResult {
  const hostQuery = filters.host.trim().toLowerCase();
  const pathQuery = filters.path.trim().toLowerCase();
  const method = filters.method.trim();
  const hasPriceFilter = filters.minPrice !== null || filters.maxPrice !== null;
  const minPrice = filters.minPrice;
  const maxPrice = filters.maxPrice;

  let total = 0;
  let nonNumericPrice = 0;
  const rows: RouteRow[] = [];

  for (const entry of hosts) {
    if (hostQuery !== "" && !entry.host.toLowerCase().includes(hostQuery)) continue;
    for (const [routeMethod, routePath, routePrice, routeDesc] of entry.routes) {
      if (pathQuery !== "" && !routePath.toLowerCase().includes(pathQuery)) continue;
      if (method === "__none__") {
        if (routeMethod !== null && routeMethod.trim() !== "") continue;
      } else if (method !== "" && routeMethod !== method) {
        continue;
      }
      if (hasPriceFilter) {
        const numeric = parsePriceUsd(routePrice);
        if (numeric === null) {
          nonNumericPrice += 1;
          continue;
        }
        if (minPrice !== null && numeric < minPrice) continue;
        if (maxPrice !== null && numeric > maxPrice) continue;
      }
      if (total >= offset && rows.length < limit) {
        rows.push({
          host: entry.host,
          method: routeMethod,
          path: routePath,
          price: routePrice,
          desc: routeDesc,
          date: entry.date,
        });
      }
      total += 1;
    }
  }

  return { total, rows, nonNumericPrice };
}
