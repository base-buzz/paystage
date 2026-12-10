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
import verification from "@/lib/provider-resources.verify.json";
import { formatPrice, formatRecordedPrice } from "@/lib/price-label";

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
    minUsd: number | null;
    maxUsd: number | null;
    underCent: number;
    underCentShare: number | null;
    method: string;
  };
  providers: ProviderResourceRecord[];
  unresolved: { host: string; reason: string }[];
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
export const PROVIDER_VERIFICATION: ProviderVerification = verification as ProviderVerification;

/**
 * A distribution value as money, with `not recorded` for a missing one — never `$null`.
 *
 * The distribution pools quotes from every network in the record, so the label says that scope
 * rather than picking one chain (#944).
 */
export function usdLabel(value: number | null | undefined): string {
  return value === null || value === undefined
    ? "not recorded"
    : formatPrice({ amountText: String(value), aggregate: "advertised quote, all networks" });
}

/**
 * The recorded decimal string, never reformatted into a rounded display price (#944).
 *
 * Chain scope comes from the record's own `networks`: one chain is named, several are counted, and a
 * record with none is an explicit aggregate rather than a guessed network.
 */
export function priceLabel(record: Pick<ProviderResourceRecord, "priceUsdText" | "networks">): string {
  const networks = record.networks ?? [];
  const labels =
    networks.length === 1
      ? { asset: "USD quote", chain: networks[0] }
      : networks.length > 1
        ? { asset: "USD quote", chain: `${networks.length} networks` }
        : { aggregate: "advertised quote, chain not recorded" };
  return formatRecordedPrice(record.priceUsdText, labels);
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
