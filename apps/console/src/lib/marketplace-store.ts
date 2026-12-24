import "server-only";

import fixtures from "@/lib/marketplace.fixtures.json";
import { custodyFor, ensureDiscoveryFiles, isResolvableListing, type MarketListing } from "@/lib/marketplace";
import { selectRowsStrict, upsertRow } from "@/lib/supabase";

/**
 * The marketplace directory store (#1172).
 *
 * One table, `marketplace_listings`, keyed by host. Reads use the strict helper so "not configured",
 * "forbidden" and "unreachable" stay different from "no listings"; the page and `/market.json`
 * say which one happened instead of printing an empty directory.
 *
 * Fixtures are opt-in (`MARKETPLACE_FIXTURES=1`) for local rendering and screenshots only — they are
 * never used when the env var is unset, and the page labels them as fixtures when they are on.
 */

export interface MarketplaceListingRow {
  host: string;
  listed: boolean;
  reason: string | null;
  resource: string | null;
  origin: string | null;
  method: string | null;
  payee: string | null;
  network: string | null;
  asset: string | null;
  scheme: string | null;
  price_atomic: string | null;
  price_usd: string | null;
  challenge_bytes: number | null;
  discovery: unknown;
  probed_at: string | null;
}

export type MarketListingsRead =
  | { ok: true; listings: MarketListing[]; source: "store" | "fixtures" }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable"; listings: [] };

export const MARKETPLACE_LISTINGS_QUERY =
  "select=*&listed=eq.true&order=probed_at.desc&limit=500";

export function fixturesEnabled(): boolean {
  return process.env.MARKETPLACE_FIXTURES === "1";
}

export function fixtureListings(): MarketListing[] {
  return (fixtures as unknown as MarketListing[]).filter(isResolvableListing);
}

export function rowToListing(row: MarketplaceListingRow): MarketListing | null {
  if (!row || row.listed !== true) return null;
  const origin = typeof row.origin === "string" ? row.origin : typeof row.resource === "string" ? new URL(row.resource).origin : "";
  let discoveryInput: unknown = row.discovery;
  if (typeof discoveryInput === "string") {
    try {
      discoveryInput = JSON.parse(discoveryInput) as unknown;
    } catch {
      discoveryInput = [];
    }
  }
  if (!row.payee || !row.price_atomic || !row.price_usd || !row.network || !row.resource || !row.origin || !row.probed_at) {
    return null;
  }
  const discovery = ensureDiscoveryFiles(
    origin,
    Array.isArray(discoveryInput) ? (discoveryInput as MarketListing["discovery"]) : [],
  );
  const listing: MarketListing = {
    schema: "402board-marketplace-listing/v1",
    host: row.host,
    resource: row.resource,
    origin,
    method: "GET",
    payee: row.payee,
    network: row.network,
    asset: row.asset,
    scheme: row.scheme,
    priceAtomic: row.price_atomic,
    priceUsd: row.price_usd,
    priceUnit: "request",
    challengeBytes: typeof row.challenge_bytes === "number" && row.challenge_bytes > 0 ? row.challenge_bytes : 1,
    probedAt: row.probed_at,
    discovery,
    custody: custodyFor(row.payee),
  };
  return isResolvableListing(listing) ? listing : null;
}

export async function readMarketListings(options: { fixtures?: boolean } = {}): Promise<MarketListingsRead> {
  if (options.fixtures || fixturesEnabled()) {
    return { ok: true, listings: fixtureListings(), source: "fixtures" };
  }
  const result = await selectRowsStrict<MarketplaceListingRow>("marketplace_listings", MARKETPLACE_LISTINGS_QUERY);
  if (!result.ok) return { ok: false, reason: result.reason, listings: [] };
  const listings: MarketListing[] = [];
  for (const row of result.rows) {
    const listing = rowToListing(row);
    if (listing) listings.push(listing);
  }
  return { ok: true, listings, source: "store" };
}

/** Save a listing that passed the gate. Returns false when the row could not be written. */
export async function saveMarketListing(listing: MarketListing): Promise<boolean> {
  const saved = await upsertRow<{ host: string }>(
    "marketplace_listings",
    {
      host: listing.host,
      listed: true,
      reason: null,
      resource: listing.resource,
      origin: listing.origin,
      method: listing.method,
      payee: listing.payee,
      network: listing.network,
      asset: listing.asset,
      scheme: listing.scheme,
      price_atomic: listing.priceAtomic,
      price_usd: listing.priceUsd,
      challenge_bytes: listing.challengeBytes,
      discovery: listing.discovery,
      probed_at: listing.probedAt,
      updated_at: new Date().toISOString(),
    },
    "host",
  );
  return saved !== null;
}

/**
 * When a previously listed host fails the gate on a resubmission, flip it to `listed = false` with
 * the reason so the directory cannot keep serving a listing whose last probe was refused. If no row
 * exists this inserts an unlisted placeholder, which the directory query filters out.
 */
export async function markMarketListingRefused(host: string, reason: string, probedAt: string): Promise<boolean> {
  const saved = await upsertRow<{ host: string }>(
    "marketplace_listings",
    {
      host,
      listed: false,
      reason,
      probed_at: probedAt,
      updated_at: new Date().toISOString(),
    },
    "host",
  );
  return saved !== null;
}

export function marketUnavailableReason(
  reason: Extract<MarketListingsRead, { ok: false }>["reason"],
): string {
  switch (reason) {
    case "not_configured":
      return "the marketplace directory is not configured on this deployment (the listings table URL is unset)";
    case "no_service_key":
      return "this build cannot read the marketplace directory (no service key)";
    case "forbidden":
      return "the marketplace directory refused the read (401/403)";
    case "unreachable":
      return "the marketplace directory did not answer";
  }
}
