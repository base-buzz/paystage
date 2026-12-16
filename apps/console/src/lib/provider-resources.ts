/**
 * The provider record behind `/price-index` (#774).
 *
 * The observatory publishes a provider's `endpoints` as a **count** and a `cheapestUsd` with no path, so
 * a reader cannot say which resource the price belongs to, re-check it, or click through to it. This
 * module loads the record that adds the missing path: one row per observatory provider, carrying the
 * cheapest priced endpoint's URL, method and quoted price, derived by `scripts/gen-provider-resources.mjs`
 * from the committed endpoint source. The price distribution on the page is derived from the same rows,
 * so a denominator can never be paired with a different set of prices.
 *
 * The page repeats the rules this module enforces:
 *
 *  - the price is the **endpoint's own quote**, not an average and not the observatory's rounded figure;
 *  - a provider whose detail answered no priced endpoint is counted in `unresolved` with its reason,
 *    never given a path it does not have;
 *  - the distribution's percentiles are nearest-rank over quoted prices, so every published percentile is
 *    a price some seller actually asks.
 */
import generated from "@/lib/provider-resources.generated.json";
import payeeGroupsGenerated from "@/lib/provider-payee-groups.generated.json";
import verification from "@/lib/provider-resources.verify.json";

export interface ProviderResourceRecord {
  host: string;
  name: string | null;
  endpointCount: number | null;
  /** The resource path the price belongs to — the thing the observatory's count omitted. */
  path: string;
  url: string;
  method: string;
  priceMicroUsd: number;
  priceUsd: number;
  priceUsdText: string;
  networks: string[];
  tiedPathCount: number;
  settled: boolean | null;
  transfers7d: number | null;
  income7dUsd: number | null;
}

export interface ProviderResources {
  schema: string;
  source: {
    name: string;
    listUrl: string | null;
    detailUrl: string | null;
    capturedOn: string | null;
    detailReadOn: string | null;
    note: string;
  };
  population: { providersInSource: number; withPricedPath: number; unresolved: number };
  distribution: {
    pricedSellers: number;
    p50Usd: number | null;
    p90Usd: number | null;
    p95Usd: number | null;
    minUsd: number | null;
    maxUsd: number | null;
    underCent: number;
    underCentShare: number | null;
    method: string;
  };
  providers: ProviderResourceRecord[];
  unresolved: { host: string; reason: string }[];
}

/** One published price distribution: its label, population and nearest-rank percentiles. */
export interface PriceDistribution {
  label: string;
  population: number;
  p50Usd: number | null;
  p90Usd: number | null;
  p95Usd: number | null;
  proxy: boolean;
}

export interface ProviderPayeeGroups {
  schema: string;
  source: {
    providerRecord: string;
    providerCapturedOn: string | null;
    providerDetailReadOn: string | null;
    snapshot: string | null;
    capturedOn: string | null;
    snapshotRecords: number | null;
    matchedHosts: number;
    unmatchedHosts: number;
  };
  grouping: {
    label: string;
    proxy: boolean;
    signatureFields: string[];
    note: string;
    unmatched: string;
    method: string;
  };
  hostListings: PriceDistribution;
  payeeGroups: PriceDistribution & {
    matchedHosts: number;
    unmatchedHosts: number;
    multiHostGroups: number;
    hostsSharingFigures: number;
    payoutAddressSharedHosts: number;
    payoutAddressSharedShare: number | null;
  };
  groups: { signature: string | null; hosts: string[]; priceUsd: number }[];
}

export interface ProviderVerification {
  note: string;
  checkedOn: string;
  checked: number;
  matched: number;
  results: {
    host: string;
    url: string;
    priceMicroUsd: number;
    status: number | null;
    verdict: "matched" | "mismatch" | "no-challenge" | "error";
    observedMicroUsd?: number | null;
    error?: string;
  }[];
}

export const PROVIDER_RESOURCES: ProviderResources = generated as ProviderResources;
export const PROVIDER_PAYEE_GROUPS: ProviderPayeeGroups = payeeGroupsGenerated as ProviderPayeeGroups;
export const PROVIDER_VERIFICATION: ProviderVerification = verification as ProviderVerification;

/**
 * #1116: the two distributions the price index publishes side by side. Every percentile must carry the
 * population it describes: host listings (4,723) and payee groups (1,310 by the identical-figures proxy).
 * The proxy label travels with the data so a reader cannot drop it in a re-render.
 */
export const HOST_LISTING_DISTRIBUTION: PriceDistribution = {
  ...PROVIDER_PAYEE_GROUPS.hostListings,
  proxy: false,
};
export const PAYEE_GROUP_DISTRIBUTION: PriceDistribution = {
  ...PROVIDER_PAYEE_GROUPS.payeeGroups,
  proxy: true,
};
export const PRICE_DISTRIBUTIONS: PriceDistribution[] = [HOST_LISTING_DISTRIBUTION, PAYEE_GROUP_DISTRIBUTION];
export const PAYEE_PROXY_LABEL = PROVIDER_PAYEE_GROUPS.grouping.label;
export const PAYEE_PROXY_NOTE = PROVIDER_PAYEE_GROUPS.grouping.note;

/** The population string paired with every percentile figure for that distribution. */
export function distributionPopulation(distribution: Pick<PriceDistribution, "label" | "population">): string {
  return `${distribution.label} (${distribution.population.toLocaleString("en-US")})`;
}

/** A distribution value as money, with `not recorded` for a missing one — never `$null`. */
export function usdLabel(value: number | null | undefined): string {
  return value === null || value === undefined ? "not recorded" : `$${value}`;
}

/**
 * #962: `distribution.pricedSellers` counts priced **providers (host listings)**, not distinct payees, and the
 * distribution's date is the per-provider detail read, not the provider list's capture date. The JSON endpoint
 * publishes both beside the count so a consumer cannot read the number without them.
 */
export const PRICED_PROVIDER_POPULATION = "priced providers (host listings) with at least one priced endpoint";
export const PRICED_PROVIDER_CAPTURE_DATE = PROVIDER_RESOURCES.source.detailReadOn;

/** `$0.001` — the recorded decimal string, never reformatted into a rounded display price. */
export function priceLabel(record: Pick<ProviderResourceRecord, "priceUsdText">): string {
  return record.priceUsdText;
}

const byTransfers = (a: ProviderResourceRecord, b: ProviderResourceRecord) =>
  (b.transfers7d ?? -1) - (a.transfers7d ?? -1) || a.host.localeCompare(b.host);

/**
 * The rows the page links: the sellers with the most recorded transfers first, because a link to a real
 * seller's resource is the point. A record with no settlement figure is still in the full JSON — it is
 * just not presented as a proven seller.
 */
export function linkedProviders(record: ProviderResources = PROVIDER_RESOURCES, limit = 12): ProviderResourceRecord[] {
  return [...record.providers].filter((p) => typeof p.transfers7d === "number").sort(byTransfers).slice(0, limit);
}

/** The share as a whole percent, derived from the count and denominator in the record. */
export function underCentPercent(record: ProviderResources = PROVIDER_RESOURCES): string | null {
  const share = record.distribution.underCentShare;
  return share === null || share === undefined ? null : `${(share * 100).toFixed(0)}%`;
}
