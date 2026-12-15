/**
 * 402board's route leaderboard — the atlas's advertised prices, with a sanity rule (#1294).
 *
 * The page reads a committed snapshot of the tools atlas (`route-leaderboard.generated.json`, written by
 * `scripts/gen-route-leaderboard.mjs`). It never touches `/work/ops` at request time.
 *
 * Three words this module refuses to blur:
 *
 *  - an **advertised price** is the quote a seller publishes in its own listing; it is not income and not a
 *    settled payment;
 *  - a **flagged** route is above 100× its host's own median advertised price, or carries a malformed advertised
 *    value; it stays visible with its flag and is kept out of the headline ranking;
 *  - a **host median** is the standard median of that host's positive-decimal advertised prices, so a host with an
 *    even number of prices uses the mean of its two middle values;
 *  - a **size hint** is prose parsed from the seller's route description (`advertised: up to 100 results`); it is
 *    labelled advertised and is never a measured payload size.
 */
import generated from "@/lib/route-leaderboard.generated.json";

export type RouteFlag = "clean" | "above-host-median" | "malformed";
export type RouteSort = "asc" | "desc";

export interface RouteSizeHint {
  /** The seller's exact prose phrase, e.g. `up to 100 results` or `first ~48 items`. */
  text: string;
  /** The numeric value named in that phrase. */
  number: number;
  /** The count unit as written, lowercased (`pages`, `results`, `items`, `rows`, …). */
  unit: string;
}

export interface LeaderboardRoute {
  host: string;
  /** HTTP method, or `""` when the source published a path without one. */
  method: string;
  path: string;
  /** The advertised value exactly as the atlas recorded it. */
  advertised: string | null;
  /** Positive-decimal numeric value, or null for a malformed advertised string. */
  priceUsd: number | null;
  /** The host's median positive-decimal advertised price, or null when it has none. */
  hostMedianUsd: number | null;
  ratioToMedian: number | null;
  flag: RouteFlag;
  description: string;
  /** Prose count stated in the description, or null when the seller states none. Never a measurement. */
  sizeHint: RouteSizeHint | null;
  /** Atlas discovery surfaces that saw this host (openapi, mcp, …), sorted. */
  surfaces: string[];
  capturedOn: string;
}

export interface LeaderboardHost {
  host: string;
  routeCount: number;
  advertisedCount: number;
  validCount: number;
  malformedCount: number;
  flaggedCount: number;
  cleanCount: number;
  medianUsd: number | null;
  minUsd: number | null;
  maxUsd: number | null;
  dearest: LeaderboardRoute | null;
}

export interface RouteLeaderboardSnapshot {
  schema: string;
  note: string;
  source: {
    name: string;
    file: string;
    capturedOn: string;
    dates: string[];
    recordCount: number;
    atlasBytes: number;
    atlasSha256: string;
    originField: string;
    newestWins: boolean;
  };
  sanity: {
    ratio: number;
    rule: string;
    median: string;
    flaggedKeptVisible: boolean;
  };
  population: {
    originRecords: number;
    distinctOrigins: number;
    originHosts: number;
    hostsWithRoutes: number;
    routeEntries: number;
    distinctRoutes: number;
    pricedEntries: number;
    sizeHintEntries: number;
    routesWithSizeHint: number;
    hostsWithSizeHint: number;
    advertisedRoutes: number;
    validRoutes: number;
    cleanRoutes: number;
    flaggedRoutes: number;
    malformedRoutes: number;
    hostsWithValidPrices: number;
    medianUsd: number | null;
    p90Usd: number | null;
    maxValidUsd: number | null;
  };
  rows: {
    clean: LeaderboardRoute[];
    flagged: LeaderboardRoute[];
    malformed: LeaderboardRoute[];
    /** Distinct priced routes whose description states a count; sorted by host, path and method. */
    sizeHints: LeaderboardRoute[];
  };
  hosts: LeaderboardHost[];
}

export const ROUTE_LEADERBOARD = generated as unknown as RouteLeaderboardSnapshot;

/** The wording the route view carries so a prose hint is never read as a measured payload size. */
export const SIZE_HINT_MEANING =
  "They are the seller's own words about a count (most often pages, results or items) — not a measured payload size; the atlas carries no payload-size field.";

/** The route row's size-hint cell: `advertised: up to 100 results`, or `not stated`. */
export function sizeHintLabel(row: Pick<LeaderboardRoute, "sizeHint">): string {
  return row.sizeHint ? `advertised: ${row.sizeHint.text}` : "not stated";
}

/** A display label for a clean advertised price; the raw string is kept in the snapshot for evidence. */
export function advertisedPriceLabel(row: Pick<LeaderboardRoute, "advertised" | "priceUsd" | "flag">): string {
  if (row.flag === "malformed" || row.priceUsd === null) return row.advertised ?? "—";
  const fractionDigits = Math.max(0, Math.min(6, (row.advertised?.split(".")[1] ?? "").length));
  return `$${row.priceUsd.toLocaleString("en-US", { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits })}`;
}

export function hostMedianLabel(row: Pick<LeaderboardRoute, "hostMedianUsd">): string {
  if (row.hostMedianUsd === null || !Number.isFinite(row.hostMedianUsd)) return "no median";
  return `$${row.hostMedianUsd.toLocaleString("en-US", { maximumFractionDigits: 6 })}`;
}

/** Why a row is flagged, in the sanity rule's own words. */
export function flagReason(row: Pick<LeaderboardRoute, "flag">, ratio: number = ROUTE_LEADERBOARD.sanity.ratio): string {
  if (row.flag === "malformed") return "malformed advertised value";
  if (row.flag === "above-host-median") return `above ${ratio}× host median`;
  return "passes the sanity rule";
}

export function sortRoutes(rows: readonly LeaderboardRoute[], sort: RouteSort): LeaderboardRoute[] {
  const direction = sort === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (a.priceUsd !== null && b.priceUsd !== null && a.priceUsd !== b.priceUsd) return (a.priceUsd - b.priceUsd) * direction;
    if (a.priceUsd === null && b.priceUsd !== null) return 1;
    if (a.priceUsd !== null && b.priceUsd === null) return -1;
    return a.host.localeCompare(b.host) || a.path.localeCompare(b.path) || a.method.localeCompare(b.method);
  });
}

/** Build a URL on this page without dropping the current host filter. */
export function routesHref(params: { sort?: RouteSort; host?: string | null }): string {
  const query = new URLSearchParams();
  if (params.host) query.set("origin", params.host);
  if (params.sort) query.set("sort", params.sort);
  const suffix = query.toString();
  return suffix ? `/routes?${suffix}` : "/routes";
}

export interface RouteLeaderboardView {
  host: string | null;
  summary: LeaderboardHost | null;
  clean: LeaderboardRoute[];
  flagged: LeaderboardRoute[];
  malformed: LeaderboardRoute[];
  /** Priced routes whose description states a count (filtered by host when a host is selected). */
  sizeHints: LeaderboardRoute[];
  /** The full population (not filtered by host) for the page's context sentences. */
  population: RouteLeaderboardSnapshot["population"];
  sanity: RouteLeaderboardSnapshot["sanity"];
  source: RouteLeaderboardSnapshot["source"];
  totalRows: number;
}

const keyOf = (row: Pick<LeaderboardRoute, "host" | "method" | "path">) => `${row.host}\u0000${row.method}\u0000${row.path}`;

/**
 * The host's rows when `host` is given, else the whole leaderboard.
 *
 * A host that is not in the top clean slice still gets its dearest route from its host summary, so the host row's
 * link never lands on an empty table just because the host's prices are ordinary.
 */
export function leaderboardView(
  snapshot: RouteLeaderboardSnapshot = ROUTE_LEADERBOARD,
  host?: string | null,
): RouteLeaderboardView {
  const wanted = host ? host.trim().toLowerCase() : null;
  const summary = wanted ? snapshot.hosts.find((entry) => entry.host === wanted) ?? null : null;
  if (!wanted) {
    return {
      host: null,
      summary: null,
      clean: snapshot.rows.clean,
      flagged: snapshot.rows.flagged,
      malformed: snapshot.rows.malformed,
      sizeHints: snapshot.rows.sizeHints ?? [],
      population: snapshot.population,
      sanity: snapshot.sanity,
      source: snapshot.source,
      totalRows: snapshot.population.distinctRoutes,
    };
  }
  const clean = snapshot.rows.clean.filter((row) => row.host === wanted);
  const flagged = snapshot.rows.flagged.filter((row) => row.host === wanted);
  const malformed = snapshot.rows.malformed.filter((row) => row.host === wanted);
  if (summary?.dearest) {
    const dearest = summary.dearest;
    const present = [...clean, ...flagged, ...malformed].some((row) => keyOf(row) === keyOf(dearest));
    if (!present) {
      if (dearest.flag === "malformed") malformed.push(dearest);
      else if (dearest.flag === "above-host-median") flagged.push(dearest);
      else clean.push(dearest);
    }
  }
  return {
    host: wanted,
    summary,
    clean,
    flagged,
    malformed,
    sizeHints: (snapshot.rows.sizeHints ?? []).filter((row) => row.host === wanted),
    population: snapshot.population,
    sanity: snapshot.sanity,
    source: snapshot.source,
    totalRows: summary?.routeCount ?? 0,
  };
}

export interface MalformedGroup {
  advertised: string;
  count: number;
  example: LeaderboardRoute;
}

/** Every malformed advertised string, grouped with one example row — all rows counted, never dropped. */
export function malformedGroups(rows: readonly LeaderboardRoute[]): MalformedGroup[] {
  const groups = new Map<string, MalformedGroup>();
  for (const row of rows) {
    const advertised = row.advertised ?? "(missing)";
    const existing = groups.get(advertised);
    if (existing) existing.count += 1;
    else groups.set(advertised, { advertised, count: 1, example: row });
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.advertised.localeCompare(b.advertised));
}

/** Format a count without tying the page copy to a hand-typed literal. */
export function countLabel(value: number | null): string {
  return value === null || value === undefined ? "—" : value.toLocaleString("en-US");
}
