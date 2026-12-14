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
 *    a price some host listing actually asks.
 */
import generated from "@/lib/provider-resources.generated.json";
import payeeGroupsGenerated from "@/lib/provider-payee-groups.generated.json";
import { PAYEE_SWEEP } from "@/lib/payee-sweep";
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
 * The rows the page links: the host listings with the most recorded transfers first, because a link to a
 * real host listing's resource is the point. A record with no settlement figure is still in the full JSON —
 * it is just not presented as a host listing with a proven transfer count.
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
/**
 * #1115 / R320: the observatory reports a payee's 7-day figures on every host listing behind that payee.
 * On 2026-12-01, all 68 `*.fmf-x402.workers.dev` rows in the provider record carried exactly
 * `transfers7d: 388` and `income7dUsd: 0.75` — one payee's total repeated 68 times, not 68 sellers with 388
 * transfers each. A per-host sum over these rows overcounts by the number of listings sharing the payee.
 *
 * The committed provider record does not carry the observatory's `payoutAddressShared` flag or an address,
 * so the payee is joined from the committed payee sweep (`payee-sweep.generated.json`, the same 4,723 hosts,
 * read from the `PAYMENT-REQUIRED` challenge). A group is only called one payee when:
 *
 *   - two or more host listings resolve to the same non-zero payee address, and
 *   - their `transfers7d` and `income7dUsd` are identical (a figure repeated per listing, not per-host values).
 *
 * Anything less stays a host-listing figure; it is never labelled one payee on identical numbers alone.
 */
const ZERO_ADDRESS = /^0x0{40}$/;

/** Lower-case, non-zero payee address (EVM or another chain), or null when the value is not a readable payee. */
export function normalisePayeeAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  return address === "" || ZERO_ADDRESS.test(address) ? null : address;
}

export type PayeeLookup = ReadonlyMap<string, string | null> | Record<string, string | null | undefined>;

/** Normalised payee address per host, from the committed payee sweep. */
export const PROVIDER_PAYEES: ReadonlyMap<string, string | null> = new Map(
  PAYEE_SWEEP.rows.map((row) => [
    row.host.trim().toLowerCase(),
    normalisePayeeAddress(row.payTo ?? row.payees?.[0] ?? null),
  ]),
);

function payeeResolver(lookup: PayeeLookup): (host: string) => string | null {
  if (lookup instanceof Map) {
    return (host) => normalisePayeeAddress(lookup.get(host.trim().toLowerCase()) ?? null);
  }
  const record = lookup as Record<string, string | null | undefined>;
  return (host) => normalisePayeeAddress(record[host.trim().toLowerCase()] ?? null);
}

export interface SharedPayeeFigureGroup {
  /** The shared non-zero payee address, lower-case. */
  payee: string;
  /** Every host listing in the record that reports this payee's identical 7-day figure. */
  hosts: string[];
  hostListings: number;
  transfers7d: number;
  income7dUsd: number;
  /** `68 host listings · 1 payee · 388 transfers (payee total)` — rendered in place of the repeated host values. */
  label: string;
}

/** The exact published label for a per-payee figure, never a per-host total. */
export function sharedPayeeFigureLabel(group: Pick<SharedPayeeFigureGroup, "hostListings" | "transfers7d">): string {
  const hosts = group.hostListings.toLocaleString("en-US");
  const transfers = group.transfers7d.toLocaleString("en-US");
  return `${hosts} host listings · 1 payee · ${transfers} transfers (payee total)`;
}

/**
 * Every figure in the record that is repeated across two or more host listings sharing one payee.
 * One group per (payee, transfers7d, income7dUsd), sorted by host-listing count then transfers.
 */
export function sharedPayeeFigureGroups(
  record: Pick<ProviderResources, "providers"> = PROVIDER_RESOURCES,
  payeeByHost: PayeeLookup = PROVIDER_PAYEES,
): SharedPayeeFigureGroup[] {
  const payeeOf = payeeResolver(payeeByHost);
  const groups = new Map<string, { payee: string; hosts: string[]; transfers7d: number; income7dUsd: number }>();
  for (const provider of record.providers) {
    if (typeof provider.transfers7d !== "number" || typeof provider.income7dUsd !== "number") continue;
    const payee = payeeOf(provider.host);
    if (payee === null) continue;
    const key = `${payee}|${provider.transfers7d}|${provider.income7dUsd}`;
    const existing = groups.get(key);
    if (existing) {
      existing.hosts.push(provider.host);
    } else {
      groups.set(key, {
        payee,
        hosts: [provider.host],
        transfers7d: provider.transfers7d,
        income7dUsd: provider.income7dUsd,
      });
    }
  }
  return [...groups.values()]
    .filter((group) => group.hosts.length >= 2)
    .map((group) => {
      const hosts = [...group.hosts].sort((a, b) => a.localeCompare(b));
      return {
        payee: group.payee,
        hosts,
        hostListings: hosts.length,
        transfers7d: group.transfers7d,
        income7dUsd: group.income7dUsd,
        label: sharedPayeeFigureLabel({ hostListings: hosts.length, transfers7d: group.transfers7d }),
      };
    })
    .sort(
      (a, b) =>
        b.hostListings - a.hostListings ||
        b.transfers7d - a.transfers7d ||
        a.payee.localeCompare(b.payee),
    );
}

export type ProviderFigureField = "transfers7d" | "income7dUsd";

export interface SharedPayeeAggregateProblem {
  field: ProviderFigureField;
  payee: string;
  hosts: string[];
}

/**
 * The guard behind #1115: an aggregate may not sum two or more rows that share a payee. For every
 * pair of rows the same payee covers, the aggregate counts that payee once, not once per listing.
 */
export function sharedPayeeAggregateProblems(
  rows: readonly Pick<ProviderResourceRecord, "host" | "transfers7d" | "income7dUsd">[],
  fields: readonly ProviderFigureField[] = ["transfers7d", "income7dUsd"],
  payeeByHost: PayeeLookup = PROVIDER_PAYEES,
): SharedPayeeAggregateProblem[] {
  const payeeOf = payeeResolver(payeeByHost);
  const problems: SharedPayeeAggregateProblem[] = [];
  for (const field of fields) {
    const byPayee = new Map<string, string[]>();
    for (const row of rows) {
      if (typeof row[field] !== "number") continue;
      const payee = payeeOf(row.host);
      if (payee === null) continue;
      const list = byPayee.get(payee);
      if (list) list.push(row.host);
      else byPayee.set(payee, [row.host]);
    }
    for (const [payee, hosts] of byPayee) {
      if (hosts.length > 1) {
        problems.push({ field, payee, hosts: [...hosts].sort((a, b) => a.localeCompare(b)) });
      }
    }
  }
  return problems;
}

/** Throws when an aggregate would sum rows that share a payee — the failure #1115 exists to stop. */
export function assertNoSharedPayeeAggregate(
  rows: readonly Pick<ProviderResourceRecord, "host" | "transfers7d" | "income7dUsd">[],
  fields: readonly ProviderFigureField[] = ["transfers7d", "income7dUsd"],
  payeeByHost: PayeeLookup = PROVIDER_PAYEES,
): void {
  const problems = sharedPayeeAggregateProblems(rows, fields, payeeByHost);
  if (problems.length === 0) return;
  const first = problems[0];
  throw new Error(
    `an aggregate over ${first.field} sums ${first.hosts.length} host listings that share one payee (${first.payee}): ${first.hosts.join(", ")} — count the payee once, not once per listing`,
  );
}
