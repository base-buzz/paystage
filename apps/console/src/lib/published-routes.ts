/**
 * The host's own published route count, beside the census endpoint count (#1289 / R402).
 *
 * Two different measurements sit on one row and must never be blended:
 *
 *  - **routes published** is the host's own claim: the number of path entries we counted in its OpenAPI document or
 *    x402 manifest, in a bounded read with the source URL and date. The spec may be far larger than the budget, so a
 *    truncated count is labelled a floor and the full Content-Length travels beside it.
 *  - **endpoints probed** is the x402 Observatory's `endpoints` count for that host from our provider census — a probe
 *    count, not a claim that the host publishes only that many routes, and not a correction to the host's list.
 *
 * A host with no published list says so; a host we have not checked in the capture says its route list is not recorded
 * rather than claiming there is none.
 */
import snapshot from "@/lib/published-routes.generated.json";
import { PROVIDER_RESOURCES, type ProviderResources } from "@/lib/provider-resources";

export interface PublishedRouteRecord {
  host: string;
  kind: "openapi" | "x402-manifest" | "none";
  sourceUrl?: string;
  readOn: string;
  routesPublished?: number;
  countIsFloor?: boolean;
  bytesRead?: number | null;
  contentLength?: number | null;
  truncated?: boolean;
  status?: number | null;
  checked?: { url: string; status: number | null; reason: string }[];
  reason?: string;
}

export interface PublishedRoutesSnapshot {
  schema: string;
  capturedOn: string;
  source: {
    name: string;
    note: string;
    byteBudget: number;
    specs: string[];
  };
  hosts: PublishedRouteRecord[];
}

export const PUBLISHED_ROUTES = snapshot as PublishedRoutesSnapshot;

const BY_HOST = new Map(PUBLISHED_ROUTES.hosts.map((record) => [record.host.toLowerCase(), record]));

/** The host's own capture record, or null when this host was not in the capture. */
export function publishedRoutesFor(host: string): PublishedRouteRecord | null {
  return BY_HOST.get(host.trim().toLowerCase()) ?? null;
}

const ENDPOINT_BY_HOST = new Map<string, number | null>(
  (PROVIDER_RESOURCES as ProviderResources).providers.map((provider) => [provider.host.toLowerCase(), provider.endpointCount]),
);

/** The census `endpoints` figure for a host, or null when the census has no endpoint count recorded for it. */
export function censusEndpointCountFor(host: string): number | null {
  const value = ENDPOINT_BY_HOST.get(host.trim().toLowerCase());
  return Number.isInteger(value) ? (value as number) : null;
}

const count = (value: number) => value.toLocaleString("en-US");

/** MB to one decimal below 100, whole above it — used for the truncated-slice caveat. */
function formatMegabytes(bytes: number | null | undefined): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return null;
  const mb = bytes / 1_000_000;
  return mb >= 100 ? mb.toFixed(0) : mb.toFixed(1);
}

/** `4 endpoints probed` / `endpoints probed not recorded` — the census half beside the host's claim. */
function endpointPhrase(host: string): { short: string; claused: boolean } {
  const endpoints = censusEndpointCountFor(host);
  if (endpoints === null) return { short: "endpoints probed not recorded", claused: true };
  return { short: `${count(endpoints)} endpoint${endpoints === 1 ? "" : "s"} probed`, claused: false };
}

/**
 * The one line the board's host row renders. For a host with its own list it starts with
 * `11,500 routes published · 4 endpoints probed` and ends with the source URL, date and, for a truncated read, the
 * byte slice and full size as a floor. For a host with no list it says so; for a host not in the capture it says
 * the list is not recorded rather than asserting there is none.
 */
export function publishedRoutesSentence(host: string): string {
  const record = publishedRoutesFor(host);
  const endpoint = endpointPhrase(host);
  if (!record) {
    return `no published route list recorded${endpoint.claused ? "" : ` · ${endpoint.short}`}`;
  }
  if (record.kind === "none") {
    const tail = endpoint.claused ? "" : ` · ${endpoint.short}`;
    return `no published route list${tail} · checked ${record.readOn}`;
  }
  const routes = Number.isInteger(record.routesPublished) ? (record.routesPublished as number) : 0;
  const routesPhrase = `${count(routes)} route${routes === 1 ? "" : "s"} published`;
  const source = record.sourceUrl ?? `${record.host}${record.kind === "openapi" ? "/openapi.json" : "/.well-known/x402"}`;
  const budget = formatMegabytes(record.bytesRead ?? PUBLISHED_ROUTES.source.byteBudget);
  const total = record.contentLength ? formatMegabytes(record.contentLength) : null;
  const floor =
    record.countIsFloor && budget
      ? total
        ? ` (first ${budget} MB of ${total} MB — a floor)`
        : ` (first ${budget} MB — a floor)`
      : "";
  const endpointPart = endpoint.claused ? "" : ` · ${endpoint.short}`;
  return `${routesPhrase}${endpointPart} · source: ${source}, read ${record.readOn}${floor}`;
}

/** The definition of the census `endpoints` field, rendered on /method and checked by the guard. */
export const ENDPOINTS_FIELD_DEFINITION =
  "The census endpoints field is the endpoint count the x402 Observatory records for a host in its provider record — a probe count from its own check of the host, not the host's full published route list. The routes-published figure beside it is the host's own claim, counted from its OpenAPI document or x402 manifest; the two are different measurements, and a difference is not the census being wrong.";

/** How a published route count is captured, stated on /method. */
export function publishedRoutesMethodSentence(): string {
  const budget = formatMegabytes(PUBLISHED_ROUTES.source.byteBudget) ?? "a fixed";
  const specList = PUBLISHED_ROUTES.source.specs.join(" or ");
  return `A routes-published figure is counted from the host's own ${specList}, streamed at most ${budget} MB per spec and dated with the read. When the spec is larger than that slice the count is a floor and the full size is shown beside it; it is the host's published list, not a probe and not a live claim.`;
}
