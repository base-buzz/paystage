/**
 * The data behind `/v1/intel402/*`.
 *
 * **The snapshot is the current census joined to the tools atlas and the checked-sellers probe (#1292).**
 * The old source was the 30-host checked-sellers directory (2026-11-27), so a host in the 5,705-host
 * census such as `x402helper.xyz` answered `404 not_in_snapshot`. This module reads
 * `intel402-snapshot.generated.json`, built by `scripts/gen-intel402-snapshot.mjs` from:
 *
 *  - the current census (`apps/console/src/lib/listings.generated.json`, 5,705 host listings,
 *    captured 2026-12-01) — membership and census facts only;
 *  - the tools atlas (`ops/docs/state/tools-atlas.jsonl`, 2,350 origins, 399,638 routes, dated
 *    2026-11-29) — per-host route count, advertised price band and a top-routes sample;
 *  - the checked-sellers probe (`apps/console/src/lib/directory.generated.json`, 30 hosts, 96
 *    resources, verified 2026-11-27) — the only source allowed to say a host answered our probe.
 *
 * **A host in the census that the probe did not call is never answered as `live`.** The probe block
 * is absent for those hosts and the certificate says `liveness: "in the census, not probed"`.
 *
 * What the snapshot can and cannot say is the point of the response body:
 *
 *  - a probed row records that the host answered an x402 challenge on `lastVerifiedOn`, its price,
 *    method, category, payee and (where x402scan attributed it) recipient-level demand;
 *  - a census/atlas host records that it is listed in the current census, its published route count
 *    and advertised price band on the atlas date;
 *  - it does **not** record a request-time liveness probe, response time or uptime. Those fields are
 *    absent from the body and named in `notes`, because a missing key is honest and `null` reads as
 *    zero in most clients.
 */
import snapshot from "./intel402-snapshot.generated.json";

interface DirectoryDemand {
  recipient: string;
  url: string;
  payments: number;
  valueUsd: number;
  source: string;
  capturedOn: string;
}

interface DirectoryRow {
  host: string;
  resource: string;
  category: string;
  priceUsd: number;
  priceUnit?: string;
  method: string;
  chain: string;
  chains?: string[];
  challengeBytes: number;
  firstVerifiedOn?: string;
  lastVerifiedOn: string;
  verifiedSource: string;
  payTo: string;
  /**
   * Payability, as measured rather than declared (#610). Optional because older snapshot rows may not
   * carry them; absent is `unknown`, not `unpayable`.
   */
  challengeCorrect?: boolean;
  endpointsChecked?: number;
  endpointsCorrect?: number;
  x402scan: DirectoryDemand | null;
}

export interface HostPriceBand {
  min: number;
  p50: number;
  p90: number;
  max: number;
  unit: string;
  currency: string;
  priced_routes: number;
  flagged_routes: number;
}

export interface HostTopRoute {
  method: string;
  path: string;
  price?: number;
  description?: string;
}

export interface HostAtlas {
  as_of: string;
  origins: number;
  route_count: number;
  price_band?: HostPriceBand;
  top_routes?: HostTopRoute[];
  sources?: Record<string, number>;
  priced_routes: number;
  flagged_routes: number;
}

export interface HostCensus {
  name: string;
  listed: boolean;
  settled: boolean;
  provenance: string[];
  networks?: string[];
  shared_payout?: boolean;
  transfers_7d?: number;
  payers_7d?: number;
  income_7d_usd?: number;
  captured_on: string;
  routes?: number;
  min_price_usd?: number;
  cheapest_usd?: number;
  census_host?: string;
}

export interface HostProbe {
  verified_source: string;
  last_verified_on: string;
  resources: number;
  min_price_usd?: number;
  pay_to?: string;
  demand?: {
    recipient: string;
    url: string;
    payments: number;
    value_usd: number;
    source: string;
    captured_on: string;
  };
  challenge_correct?: boolean;
  endpoints_checked?: number;
  endpoints_correct?: number;
}

export interface HostRecord {
  host: string;
  in_census: boolean;
  categories: string[];
  min_price_usd?: number;
  census?: HostCensus;
  atlas?: HostAtlas;
  probe?: HostProbe;
}

export interface SnapshotMeta {
  date: string;
  census: {
    date: string;
    generated_at: string;
    source: string;
    hosts: number;
    listed: number;
    settled: number;
    priced: number;
    with_tool_list: number;
  };
  atlas: {
    date: string;
    source: string;
    origins: number;
    hosts: number;
    routes: number;
    unique_routes: number;
    priced_routes: number;
    unique_priced_routes: number;
    flagged_routes: number;
  };
  probe: {
    date: string;
    source: string;
    hosts: number;
    resources: number;
  };
}

export const SNAPSHOT = snapshot as unknown as {
  schema: string;
  generatedAt: string;
  verifiedOn: string;
  snapshot: SnapshotMeta;
  counts: { hosts: number; in_census: number; in_atlas: number; probed: number };
  hosts: Record<string, HostRecord>;
  rows: DirectoryRow[];
};

/**
 * #962: every published seller count states its population and its capture date.
 *
 * The category count is one per **host listing** (a seller host with at least one resource in the
 * snapshot), not one per distinct payee; the capture date is the snapshot's own `verifiedOn`, never
 * the request time.
 */
export const SELLER_COUNT_POPULATION =
  "distinct host listings (seller hosts) in the current census snapshot";
export const SELLER_COUNT_CAPTURE_DATE = SNAPSHOT.verifiedOn;
/** The category-less seller answer has no category count; the 1 beside it is the host this answer describes. */
export const SINGLE_SELLER_POPULATION = "the one host named in this answer";

export interface Seller {
  host: string;
  /** Whether the host appears in the current census listing snapshot. */
  inCensus: boolean;
  /** Distinct routes the tools atlas holds for this host; absent when the host is not in the atlas. */
  routes?: number;
  /** The date of the atlas entry that supplied `routes`. */
  routeCountAsOf?: string;
  /** Lowest advertised price across the host's routes: the price band's floor. */
  minPriceUsd?: number;
  /** Advertised per-call price distribution from the tools atlas, when the host has priced routes. */
  priceBand?: HostPriceBand;
  /** A sample of the host's routes from the tools atlas, highest advertised price first. */
  topRoutes: HostTopRoute[];
  categories: string[];
  /** True only when the checked-sellers probe called this host and recorded a verification date. */
  probed: boolean;
  lastVerifiedOn: string;
  verifiedSource: string;
  snapshotDate: string;
  payTo?: string;
  /**
   * Payability, as measured rather than declared (#610). Present only when the probe measured it;
   * absent is `unknown`, not `unpayable`.
   */
  challengeCorrect?: boolean;
  endpointsChecked?: number;
  endpointsCorrect?: number;
  /** x402scan's recipient-level attribution, when the probe row had one. */
  demand: DirectoryDemand | null;
  census?: HostCensus;
  atlas?: HostAtlas;
  probe?: HostProbe;
}

export interface CategoryStats {
  slug: string;
  /** Distinct sellers (hosts) in this category. */
  sellers: number;
  /** Median of each seller's lowest advertised price. */
  priceP50Usd: number;
  priceP90Usd: number;
  topSellers: Seller[];
}

/** Every host in the combined snapshot, indexed by normalised hostname. */
const SELLERS = (() => {
  const sellers = new Map<string, Seller>();
  for (const record of Object.values(SNAPSHOT.hosts)) {
    const host = record.host.toLowerCase();
    const probe = record.probe;
    const atlas = record.atlas;
    const census = record.census;
    const demand: DirectoryDemand | null = probe?.demand
      ? {
          recipient: probe.demand.recipient,
          url: probe.demand.url,
          payments: probe.demand.payments,
          valueUsd: probe.demand.value_usd,
          source: probe.demand.source,
          capturedOn: probe.demand.captured_on,
        }
      : null;
    const minPriceUsd = Number.isFinite(record.min_price_usd) ? record.min_price_usd : undefined;
    sellers.set(host, {
      host,
      inCensus: record.in_census,
      ...(typeof atlas?.route_count === "number" ? { routes: atlas.route_count, routeCountAsOf: atlas.as_of } : {}),
      ...(minPriceUsd !== undefined ? { minPriceUsd } : {}),
      ...(atlas?.price_band ? { priceBand: atlas.price_band } : {}),
      topRoutes: atlas?.top_routes ?? [],
      categories: record.categories ?? [],
      probed: Boolean(probe),
      lastVerifiedOn: probe?.last_verified_on ?? atlas?.as_of ?? census?.captured_on ?? SNAPSHOT.verifiedOn,
      verifiedSource: probe?.verified_source ?? (atlas ? "tools-atlas" : "current-census"),
      snapshotDate: SNAPSHOT.verifiedOn,
      ...(probe?.pay_to ? { payTo: probe.pay_to } : {}),
      ...(typeof probe?.challenge_correct === "boolean" ? { challengeCorrect: probe.challenge_correct } : {}),
      ...(typeof probe?.endpoints_checked === "number" ? { endpointsChecked: probe.endpoints_checked } : {}),
      ...(typeof probe?.endpoints_correct === "number" ? { endpointsCorrect: probe.endpoints_correct } : {}),
      demand,
      ...(census ? { census } : {}),
      ...(atlas ? { atlas } : {}),
      ...(probe ? { probe } : {}),
    });
  }
  return sellers;
})();

/** Lowercase a host and drop the scheme and any path, so `https://Example.com/x` finds `example.com`. */
export function normaliseHost(raw: string): string | null {
  let value = raw.trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split("/")[0] ?? "";
  value = value.split(":")[0] ?? "";
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(value) ? value : null;
}

export function findSeller(host: string): Seller | null {
  return SELLERS.get(host) ?? null;
}

/**
 * **One advertised resource, priced by the snapshot (#772).**
 *
 * A seller's `minPriceUsd` answers "what does this host start at"; a pre-purchase quote has to answer
 * "what does *this* request cost". The probe rows carrying exact resource prices are exposed rather
 * than a second price computed somewhere else — a quote derived from a different source than the page
 * is exactly how a buyer is told one number and charged another.
 */
export interface Resource {
  host: string;
  resource: string;
  category: string;
  priceUsd: number;
  priceUnit?: string;
  method: string;
  chain: string;
  chains?: string[];
  challengeBytes: number;
  firstVerifiedOn?: string;
  lastVerifiedOn: string;
  verifiedSource: string;
  payTo: string;
  challengeCorrect?: boolean;
  endpointsChecked?: number;
  endpointsCorrect?: number;
}

const RESOURCES: Resource[] = SNAPSHOT.rows.map((row) => ({
  host: row.host.toLowerCase(),
  resource: row.resource,
  category: row.category,
  priceUsd: row.priceUsd,
  ...(row.priceUnit ? { priceUnit: row.priceUnit } : {}),
  method: row.method,
  chain: row.chain,
  ...(row.chains ? { chains: row.chains } : {}),
  challengeBytes: row.challengeBytes,
  ...(row.firstVerifiedOn ? { firstVerifiedOn: row.firstVerifiedOn } : {}),
  lastVerifiedOn: row.lastVerifiedOn,
  verifiedSource: row.verifiedSource,
  payTo: row.payTo,
  ...(typeof row.challengeCorrect === "boolean" ? { challengeCorrect: row.challengeCorrect } : {}),
  ...(typeof row.endpointsChecked === "number" ? { endpointsChecked: row.endpointsChecked } : {}),
  ...(typeof row.endpointsCorrect === "number" ? { endpointsCorrect: row.endpointsCorrect } : {}),
}));

/**
 * The part of a resource URL a request names: path and query, without the scheme or host.
 *
 * A buyer may paste either the advertised URL or the path they are about to call. Both must find the
 * same row, or the quote depends on how it was typed — and a quote that changes with its spelling is
 * not a quote. Returns `null` for input that cannot be a path, so the caller can answer `invalid_query`
 * instead of silently quoting nothing.
 */
export function resourceKey(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return `${url.pathname}${url.search}`;
  } catch {
    /* not an absolute URL; fall through to the path form */
  }
  if (!value.startsWith("/")) return null;
  try {
    const url = new URL(`https://resource.invalid${value}`);
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

/**
 * The row for one exact request, or `null`. `method` is optional because the advertised row already
 * states the method the challenge priced; a caller that names a different one gets `null` rather than
 * the nearest price, since the wrong method is a different request.
 */
export function findResource(host: string, resource: string, method?: string): Resource | null {
  const key = resourceKey(resource);
  if (key === null) return null;
  const wantedMethod = method?.trim().toUpperCase();
  for (const row of RESOURCES) {
    if (row.host !== host) continue;
    if (resourceKey(row.resource) !== key) continue;
    if (wantedMethod && row.method.toUpperCase() !== wantedMethod) continue;
    return row;
  }
  return null;
}

/** The methods the snapshot priced for one resource, so a mismatch can say what is available. */
export function resourceMethods(host: string, resource: string): string[] {
  const key = resourceKey(resource);
  if (key === null) return [];
  return RESOURCES.filter((row) => row.host === host && resourceKey(row.resource) === key)
    .map((row) => row.method)
    .sort();
}

/** Nearest-rank percentile over a non-empty, ascending-sorted list. */
function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[Math.min(rank - 1, sorted.length - 1)] ?? 0;
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? 0;
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

const CATEGORIES = (() => {
  const byCategory = new Map<string, Seller[]>();
  for (const seller of SELLERS.values()) {
    // A host that sells in two categories counts once in each; the category is the seller's own row.
    for (const slug of seller.categories) {
      const list = byCategory.get(slug);
      if (list) list.push(seller);
      else byCategory.set(slug, [seller]);
    }
  }
  const stats = new Map<string, CategoryStats>();
  for (const [slug, sellers] of byCategory) {
    const prices = sellers
      .map((seller) => seller.minPriceUsd)
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
      .sort((a, b) => a - b);
    const ranked = sellers
      .filter((seller) => seller.demand !== null)
      .sort((a, b) => (b.demand?.payments ?? 0) - (a.demand?.payments ?? 0))
      .slice(0, 3);
    stats.set(slug, {
      slug,
      sellers: sellers.length,
      priceP50Usd: roundUsd(median(prices)),
      priceP90Usd: roundUsd(percentile(prices, 0.9)),
      topSellers: ranked,
    });
  }
  return stats;
})();

export function findCategory(slug: string): CategoryStats | null {
  return CATEGORIES.get(slug) ?? null;
}

export function categorySlugs(): string[] {
  return [...CATEGORIES.keys()].sort();
}

/** Six decimals is USDC's own precision; do not print a longer float than the asset can move. */
export function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
