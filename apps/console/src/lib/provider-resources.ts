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
import priceTierRecord from "@/lib/price-tiers.generated.json";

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
  groups: {
    signature: string | null;
    hosts: string[];
    priceUsd: number;
    /** Every member host carries the snapshot's payoutAddressShared flag — still not a payee address (R22). */
    payoutAddressShared: boolean;
  }[];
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

/* ---------------------------------------------------------------------------------------------------------- */
/* #1120 — the price-tier histogram with activity, from the committed R327 record.                             */
/* ---------------------------------------------------------------------------------------------------------- */

export interface PriceTierRow {
  id: string;
  label: string;
  range: string;
  /** One row per priced host listing in the provider record — never de-duplicated. */
  hostListings: number;
  hostListingShare: number | null;
  /** One row per identical-figure payee group (a lower bound on distinct payees, not a seller count). */
  payeeGroups: number;
  payeeGroupShare: number | null;
  /** Payee groups with `transfers7d > 0` in the 7-day capture window. */
  activePayeeGroups: number;
  activeShare: number | null;
}

export interface PriceTierRecord {
  schema: string;
  source: {
    providerRecord: string;
    priceField: string;
    providerCaptureDate: string | null;
    priceDetailReadOn: string | null;
    snapshot: string | null;
    snapshotDate: string | null;
    snapshotSha256: string | null;
    snapshotRows: number;
  };
  activity: { definition: string; windowDays: number; field: string; note: string };
  method: { join: string; grouping: string; unmatched: string; tiers: { id: string; label: string; range: string }[] };
  population: {
    pricedHostListings: number;
    matchedHostListings: number;
    unmatchedHostListings: number;
    payeeGroups: number;
    matchedPayeeGroups: number;
    unmatchedPayeeGroups: number;
  };
  tiers: PriceTierRow[];
}

export const PRICE_TIERS: PriceTierRecord = priceTierRecord as PriceTierRecord;

/** The exact active definition R327 used and the row requires: ≥1 transfer in 7 days, breadth not depth. */
export const PRICE_TIER_ACTIVE_DEFINITION = PRICE_TIERS.activity.definition;

export const HOST_LISTINGS_LABEL = "host listings";
export const PAYEE_GROUPS_LABEL = "payee groups";

export function countText(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : value.toLocaleString("en-US");
}

/** A share as a one-decimal percent, or `—` when there is no denominator — never `0%` for a missing figure. */
export function sharePercent(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${(value * 100).toFixed(1)}%`;
}

/**
 * The guard for a rendered tier histogram. Every rendered tier row must carry both populations (host listings
 * and payee groups) plus the active share, and the section must state the activity definition. A row that drops
 * one population, or a page that drops the definition, returns a problem here — the check the row asks for.
 */
export function auditPriceTierMarkup(markup: string): string[] {
  const problems: string[] = [];
  if (!/data-active-definition/.test(markup)) {
    problems.push(`the page does not render the activity definition (missing data-active-definition)`);
  }
  const definition = /<strong[^>]*data-active-definition[^>]*>([\s\S]*?)<\/strong>/.exec(markup);
  const definitionText = definition ? definition[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "";
  if (definitionText !== "active = ≥1 transfer in 7 days") {
    problems.push(`the activity definition reads "${definitionText}", expected "active = ≥1 transfer in 7 days"`);
  }
  const rows = [...markup.matchAll(/<li[^>]*data-price-tier-row[^>]*>([\s\S]*?)<\/li>/g)];
  if (rows.length === 0) {
    problems.push("the page renders no tier rows");
    return problems;
  }
  rows.forEach((match, index) => {
    const row = match[1];
    const id = /data-price-tier="([^"]*)"/.exec(match[0])?.[1] ?? `row ${index + 1}`;
    if (!/data-host-listings="\d+"/.test(row)) problems.push(`tier ${id} renders without a host-listing count`);
    if (!/data-payee-groups="\d+"/.test(row)) problems.push(`tier ${id} renders without a payee-group count`);
    if (!/data-active-payee-groups="\d+"/.test(row)) problems.push(`tier ${id} renders without an active payee-group count`);
    if (!/data-active-share="[^"]+"/.test(row)) problems.push(`tier ${id} renders without an active share`);
    if (!row.includes(HOST_LISTINGS_LABEL)) problems.push(`tier ${id} does not name "${HOST_LISTINGS_LABEL}"`);
    if (!row.includes(PAYEE_GROUPS_LABEL)) problems.push(`tier ${id} does not name "${PAYEE_GROUPS_LABEL}"`);
  });
  return problems;
}

/* ---------------------------------------------------------------------------------------------------------- */
/* #1115 — shared-payee activity rows on the price index.                                                     */
/* ---------------------------------------------------------------------------------------------------------- */

/** The provider fields an activity row needs; the page's rows also carry the resource link. */
export interface ActivityProviderRow {
  host: string;
  priceUsd: number;
  transfers7d: number | null;
  income7dUsd: number | null;
}

export interface ActivityGroup<Row extends ActivityProviderRow = ProviderResourceRecord> {
  key: string;
  hosts: string[];
  /** Host listings in this row — one listing when no other listing reports the same figures. */
  hostListings: number;
  transfers7d: number;
  income7dUsd: number;
  /** Grounded only when every member's payee-group row carries payoutAddressShared: true. */
  payoutAddressShared: boolean;
  payeeGroupCount: number;
  /** The rendered label; a shared group's figure is a payee total, never a per-host figure. */
  label: string;
  provider: Row;
  rows: Row[];
}

type PayeeGroupMembership = {
  groups: { hosts: string[]; payoutAddressShared?: boolean }[];
};

/** The one label both the page and the guards use — no second wording can drift beside it. */
export function sharedPayeeActivityLabel(
  group: Pick<ActivityGroup, "hostListings" | "transfers7d" | "payoutAddressShared">,
): string {
  if (!(group.hostListings > 1)) return `${countText(group.transfers7d)} transfers`;
  const who = group.payoutAddressShared
    ? "1 payee"
    : `identical figures across ${countText(group.hostListings)} listings — possibly one payee`;
  return `${countText(group.hostListings)} host listings · ${who} · ${countText(group.transfers7d)} transfers (payee total)`;
}

/**
 * Collapse provider listings whose recorded `(transfers7d, income7dUsd)` figures are identical into one
 * activity row (R320's observed duplication). Membership in the committed identical-figures payee group
 * and its all-members `payoutAddressShared` flag decide whether the row can say "1 payee"; otherwise the
 * copy says "possibly one payee", never "one payee".
 */
export function deriveActivityGroups<Row extends ActivityProviderRow>(
  record: { providers: Row[] },
  payeeGroups: PayeeGroupMembership = PROVIDER_PAYEE_GROUPS,
): ActivityGroup<Row>[] {
  const hostGroup = new Map<string, number>();
  payeeGroups.groups.forEach((group, index) => {
    for (const host of group.hosts ?? []) hostGroup.set(host.toLowerCase(), index);
  });

  const groups = new Map<string, { key: string; rows: Row[] }>();
  for (const provider of record.providers ?? []) {
    if (typeof provider?.host !== "string") continue;
    if (typeof provider.transfers7d !== "number" || typeof provider.income7dUsd !== "number") continue;
    const key = `${provider.transfers7d}|${provider.income7dUsd}`;
    if (!groups.has(key)) groups.set(key, { key, rows: [] });
    groups.get(key)!.rows.push(provider);
  }

  return [...groups.values()]
    .map(({ key, rows }) => {
      const hosts = rows.map((row) => row.host).sort((a, b) => a.localeCompare(b));
      const payeeGroupIndexes = new Set(
        rows
          .map((row) => hostGroup.get(row.host.toLowerCase()))
          .filter((index): index is number => index !== undefined),
      );
      const onlyPayeeGroup =
        payeeGroupIndexes.size === 1 ? payeeGroups.groups[[...payeeGroupIndexes][0]] : null;
      const payoutAddressShared = onlyPayeeGroup?.payoutAddressShared === true;
      const hostListings = rows.length;
      const transfers7d = rows[0].transfers7d as number;
      const income7dUsd = rows[0].income7dUsd as number;
      const provider = [...rows].sort(
        (a, b) => a.priceUsd - b.priceUsd || a.host.localeCompare(b.host),
      )[0];
      return {
        key,
        hosts,
        hostListings,
        transfers7d,
        income7dUsd,
        payoutAddressShared,
        payeeGroupCount: payeeGroupIndexes.size,
        label: sharedPayeeActivityLabel({ hostListings, transfers7d, payoutAddressShared }),
        provider,
        rows,
      };
    })
    .sort(
      (a, b) =>
        b.transfers7d - a.transfers7d ||
        b.hostListings - a.hostListings ||
        a.hosts[0].localeCompare(b.hosts[0]),
    );
}

/**
 * The rows the price-index activity table ranks: one row per identical-figures group, highest recorded
 * transfers first. A shared payee appears once with its payee total, never once per host listing.
 */
export function linkedActivityGroups(limit = 12): ActivityGroup[] {
  return deriveActivityGroups<ProviderResourceRecord>(PROVIDER_RESOURCES, PROVIDER_PAYEE_GROUPS).slice(
    0,
    limit,
  );
}

/**
 * The shared-figure activity groups with the most host listings — the rows where a per-host ranking
 * would overcount most. Only one-payee-group rows with a recorded transfer are included: coincidental
 * identical figures across different payee groups are not a shared payee, and the zero-figure group is
 * not activity.
 */
export function largestSharedActivityGroups(limit = 10): ActivityGroup[] {
  return deriveActivityGroups<ProviderResourceRecord>(PROVIDER_RESOURCES, PROVIDER_PAYEE_GROUPS)
    .filter((group) => group.hostListings > 1 && group.payeeGroupCount === 1 && group.transfers7d > 0)
    .sort(
      (a, b) =>
        b.hostListings - a.hostListings ||
        b.transfers7d - a.transfers7d ||
        a.hosts[0].localeCompare(b.hosts[0]),
    )
    .slice(0, limit);
}

/**
 * The render guard for the activity rows: a row marked as a shared group must carry the per-payee
 * label. A row that drops it fails here, and the page test renders the committed page through this.
 */
export function auditSharedPayeeMarkup(markup: string): string[] {
  const problems: string[] = [];
  const rows = [...markup.matchAll(/<(?:tr|li)[^>]*data-activity-row[^>]*>([\s\S]*?)<\/(?:tr|li)>/g)];
  for (const match of rows) {
    const open = match[0].slice(0, match[0].indexOf(">") + 1);
    if (!/data-shared-payee=/.test(open)) continue;
    const count = /data-shared-payee="(\d+)"/.exec(open)?.[1] ?? "?";
    const text = match[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!/host listings/.test(text)) problems.push(`shared-payee row ${count} does not name "host listings"`);
    if (!/(?:1 payee|possibly one payee)/.test(text)) {
      problems.push(`shared-payee row ${count} does not name "1 payee" or "possibly one payee"`);
    }
    if (!/\(payee total\)/.test(text)) {
      problems.push(`shared-payee row ${count} does not label the figure "(payee total)"`);
    }
  }
  return problems;
}
