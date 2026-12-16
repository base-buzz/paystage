/**
 * A product's documented endpoints, classified by what each endpoint answered (#1376).
 *
 * The committed snapshot joins the 476 products in `fleet-sellers.generated.json` to the dated
 * endpoint probe (R438 + R444, 2026-12-16): 1,513 documented endpoints, each with the HTTP status it
 * answered and the 402 challenge amount when there was one. The view reads this snapshot and never
 * calls an endpoint at request time.
 *
 * The rule is the probe's, not the product's price line:
 *
 *  - `paid` — answered 402; the price is the challenge amount when readable;
 *  - `free` — answered 200 with no payment challenge, never a price and never "missing a 402";
 *  - `missing` — answered 404, never free;
 *  - `other` — answered something else (a 500, no answer), never silently free or paid.
 *
 * A product's paid-endpoint count excludes its free, missing and other endpoints.
 */
import snapshot from "../../data/product-endpoints.generated.json";

export type EndpointKind = "paid" | "free" | "missing" | "other";

export interface ProductEndpoint {
  method: string;
  path: string;
  resolvedPath: string;
  url: string | null;
  status: number | null;
  error: string | null;
  acceptsCount: number;
  amountMicroUsd: number | null;
  kind: EndpointKind;
}

export interface ProductEndpointRow {
  name: string;
  category: string | null;
  priceUsdc: string | null;
  url: string;
  host: string;
  path: string;
  servedAs: "gateway-path" | "own-host";
  dedicatedHost: string | null;
  documentedEndpoints: number;
  paidEndpointCount: number;
  freeEndpointCount: number;
  missingEndpointCount: number;
  otherEndpointCount: number;
  endpoints: ProductEndpoint[];
}

export interface ProductEndpointsSnapshot {
  schema: string;
  measuredOn: string;
  probedAt: string;
  source: {
    products: string;
    fleetSnapshot: string;
    probeArtifacts: string[];
    catalogCommit: string | null;
    rule: string;
  };
  summary: {
    products: number;
    documentedEndpoints: number;
    paid: number;
    free: number;
    missing: number;
    other: number;
  };
  products: ProductEndpointRow[];
}

export interface ProductEndpointEntry {
  product: ProductEndpointRow;
  endpoint: ProductEndpoint;
}

export const PRODUCT_ENDPOINTS = snapshot as ProductEndpointsSnapshot;

export const ENDPOINT_KINDS: EndpointKind[] = ["paid", "free", "missing", "other"];

/** The one classifier, recomputed from the recorded status and challenge count (never trusted from a label). */
export function classifyEndpoint(endpoint: Pick<ProductEndpoint, "status" | "acceptsCount">): EndpointKind {
  const status = Number.isInteger(endpoint.status) ? endpoint.status : null;
  const hasChallenge = Number.isInteger(endpoint.acceptsCount) && endpoint.acceptsCount > 0;
  if (status === 402) return "paid";
  if (status === 200 && !hasChallenge) return "free";
  if (status === 404) return "missing";
  return "other";
}

/** The label a reader sees; a free endpoint carries no price. */
export function endpointLabel(endpoint: ProductEndpoint): string {
  const kind = classifyEndpoint(endpoint);
  if (kind === "free") return "free";
  if (kind === "missing") return endpoint.status === 404 ? "missing — HTTP 404" : "missing";
  if (kind === "paid") {
    const price = formatEndpointPrice(endpoint.amountMicroUsd);
    return price ? `paid ${price}` : "paid";
  }
  return endpoint.status === null ? "not classified — no answer" : `not classified — HTTP ${endpoint.status}`;
}

export function endpointStatusLabel(endpoint: ProductEndpoint): string {
  if (endpoint.status === null) return "no answer";
  return `HTTP ${endpoint.status}`;
}

/** Micro-USD → the challenge's dollar amount without rounding away the smallest unit. */
export function formatEndpointPrice(micro: number | null): string | null {
  if (!Number.isInteger(micro) || micro === null || micro < 0) return null;
  return `$${(micro / 1_000_000).toFixed(6).replace(/0+$/, "").replace(/\.$/, "")}`;
}

export function formatEndpointCount(value: number): string {
  return value.toLocaleString("en-US");
}

function endpointsOfKind(snapshot: ProductEndpointsSnapshot, kind: EndpointKind): ProductEndpointEntry[] {
  return snapshot.products.flatMap((product) =>
    product.endpoints
      .filter((endpoint) => classifyEndpoint(endpoint) === kind)
      .map((endpoint) => ({ product, endpoint })),
  );
}

export function freeEndpointRows(snapshot: ProductEndpointsSnapshot = PRODUCT_ENDPOINTS): ProductEndpointEntry[] {
  return endpointsOfKind(snapshot, "free");
}

export function missingEndpointRows(snapshot: ProductEndpointsSnapshot = PRODUCT_ENDPOINTS): ProductEndpointEntry[] {
  return endpointsOfKind(snapshot, "missing");
}

export function otherEndpointRows(snapshot: ProductEndpointsSnapshot = PRODUCT_ENDPOINTS): ProductEndpointEntry[] {
  return endpointsOfKind(snapshot, "other");
}

/** A stable anchor fragment for a product name. */
export function productAnchor(name: string): string {
  return `product-${name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "")}`;
}
