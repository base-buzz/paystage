/**
 * The atlas hostname set, split out of the full route manifest (#1291).
 *
 * A page that only asks "does this host have a published-route page?" imports this 1,237-name index instead of parsing
 * `board-routes.generated.json`, so the board's home page does not gain 900 KB of route rows just to decide whether a
 * row's host link resolves. The index is generated from the same atlas as the manifest, and `gen-board-routes --check`
 * fails when either drifts.
 */
import hosts from "@/lib/board-route-hosts.generated.json";

const ROUTE_HOSTS = new Set<string>(hosts);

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

/** True only for a hostname that has at least one origin entry in the dated route atlas. */
export function hasRouteHost(host: string): boolean {
  const clean = normalizeRouteHost(host);
  return clean !== "" && ROUTE_HOSTS.has(clean);
}
