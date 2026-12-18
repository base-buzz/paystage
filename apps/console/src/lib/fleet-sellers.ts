/**
 * A seller's product count and host count, kept as two numbers (#1351).
 *
 * The committed snapshot joins the fleet's own product list (`Kopachelli/x402-fleet-docs`,
 * pushed_at 2026-12-15T00:44:06Z) to the 2026-12-15 host census. It exists because the two
 * numbers are different units: 476 products are served over 50 documented hosts at the
 * gateway plus per-product hosts, while the census sees 364 hosts. A product at
 * `specfleet.kopachelli.workers.dev/<name>` is a path on one host, not a host of its own,
 * and a product with no dedicated host is not counted as a host.
 *
 * Nothing here reads the live census or GitHub at request time: the page reads this dated
 * snapshot, and `scripts/check-fleet-sellers.mjs` re-derives every count from the rows.
 */
import snapshot from "../../data/fleet-sellers.generated.json";

export type FleetServedAs = "gateway-path" | "own-host";

export interface FleetProduct {
  file: string;
  name: string;
  url: string;
  host: string;
  path: string;
  endpoints: number;
  category: string | null;
  priceUsdc: string | null;
  servedAs: FleetServedAs;
  dedicatedHost: string | null;
}

export interface FleetClaim {
  label: string;
  source: string;
  url: string;
  measuredOn: string;
  pushedAt: string;
  description: string;
  products: number;
  endpoints: number;
  documentedHosts: number;
  gatewayHost: string;
  gatewayProducts: number;
  gatewayEndpoints: number;
  ownHostProducts: number;
  ownHostEndpoints: number;
  note: string;
}

export interface FleetCensus {
  label: string;
  source: string;
  measuredOn: string;
  probedAt: string;
  hosts: number;
  endpoints: number;
  productNamedHosts: number;
  gatewayHost: string;
  gatewayEndpoints: number;
  censusOnlyHosts: string[];
  hostRows: { host: string; endpoints: number }[];
  productsWithDedicatedHost: number;
  gatewayProductsWithDedicatedHost: number;
  ownHostProductsWithDedicatedHost: number;
  productsWithoutDedicatedHost: number;
  sharedHostEndpointMismatches: number;
  note: string;
}

export interface FleetSeller {
  id: string;
  label: string;
  payee: string;
  fleetClaim: FleetClaim;
  census: FleetCensus;
  products: FleetProduct[];
}

export interface FleetSellersSnapshot {
  schema: string;
  definition: string;
  fleets: FleetSeller[];
}

export const FLEET_SELLERS = snapshot as FleetSellersSnapshot;

export function fleetForPayee(payee: string): FleetSeller | null {
  const clean = payee.toLowerCase();
  return FLEET_SELLERS.fleets.find((fleet) => fleet.payee.toLowerCase() === clean) ?? null;
}

export function formatFleetCount(value: number): string {
  return value.toLocaleString("en-US");
}

/** A gateway product is a path on the gateway host, never a host of its own. */
export function gatewayPathLabel(product: FleetProduct): string {
  return `${product.path} on ${product.host} — not a host`;
}

export function dedicatedHostLabel(product: FleetProduct): string {
  return product.dedicatedHost ? `dedicated host ${product.dedicatedHost}` : "no dedicated host — not counted as a host";
}

/** A small, representative sample: gateway paths with and without a dedicated host, plus own-host products. */
export function fleetSampleProducts(fleet: FleetSeller): FleetProduct[] {
  const gateway = fleet.products.filter((product) => product.servedAs === "gateway-path");
  const own = fleet.products.filter((product) => product.servedAs === "own-host");
  return [
    ...gateway.filter((product) => product.dedicatedHost === null).slice(0, 3),
    ...gateway.filter((product) => product.dedicatedHost !== null).slice(0, 3),
    ...own.slice(0, 3),
  ];
}
