/**
 * The route catalogue's server-side manifest reader (#1291).
 *
 * `board-routes.generated.json` is written by `scripts/gen-board-routes.mjs` from the dated tools atlas: every origin
 * entry, every host's published-route count, the source file and the snapshot date. The compressed route rows live
 * beside the site as static shards under `/board-routes/`, so a host page loads one shard and the search page loads
 * them all without putting the 400k-row atlas into the Worker bundle.
 *
 * A published route is not a live route and not a settled one. That sentence is load-bearing copy: the atlas counts
 * what a host publishes; the board counts what transferred.
 */
import manifest from "@/lib/board-routes.generated.json";

export interface RouteHostSummary {
  host: string;
  routeCount: number;
  routeEntryCount: number;
  entryCount: number;
  originCount: number;
  date: string;
  shard: string;
}

export interface RouteOriginEntry {
  origin: string;
  host: string;
  at: string;
  date: string;
  sources: Record<string, number>;
  toolCount: number;
  shard: string;
}

export interface BoardRoutesManifest {
  schema: string;
  source: {
    file: string;
    capturedOn: string;
    dates: string[];
    reader: string;
    definition: string;
  };
  totals: {
    originEntries: number;
    originUrls: number;
    hosts: number;
    routeEntries: number;
    distinctRoutes: number;
    shards: number;
  };
  shards: string[];
  hosts: RouteHostSummary[];
  origins: RouteOriginEntry[];
}

export const BOARD_ROUTES = manifest as BoardRoutesManifest;

export const ROUTE_SOURCE_FILE = BOARD_ROUTES.source.file;
export const ROUTE_SNAPSHOT_DATE = BOARD_ROUTES.source.capturedOn;

/** The one sentence every route view repeats: what is published is not what answered or settled. */
export const ROUTE_PROVENANCE_NOTICE =
  "Each row is a route an origin's own OpenAPI or manifest advertised in the atlas on the snapshot date. " +
  "The atlas does not call the route, make a payment or observe a transfer: a published route is not a live route and not a settled one. " +
  "Settlements are measured separately on the board from Base mainnet USDC transfers.";

/** Lower-case a hostname typed by a visitor; tolerate a pasted URL and a trailing path. */
export function normalizeRouteHost(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (trimmed === "") return "";
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withScheme).hostname.toLowerCase();
  } catch {
    return trimmed.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  }
}

export function routeHostSummary(host: string): RouteHostSummary | null {
  const clean = normalizeRouteHost(host);
  if (clean === "") return null;
  return BOARD_ROUTES.hosts.find((entry) => entry.host === clean) ?? null;
}

/** Hosts with the most published routes, for the /routes landing table. */
export function largestRouteHosts(limit = 20): RouteHostSummary[] {
  return [...BOARD_ROUTES.hosts]
    .sort((a, b) => b.routeCount - a.routeCount || a.host.localeCompare(b.host))
    .slice(0, limit);
}
