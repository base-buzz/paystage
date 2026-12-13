/**
 * **#1116 — a percentile without its population is a defect, not a style issue.**
 *
 * `/price-index` publishes percentiles of the cheapest advertised call. A percentile is meaningless without the
 * population it counts, so every label on that page is built here and carries one of two populations:
 *
 *  - **host listings** — one row per observatory host. A payee that lists ten hosts is counted ten times, so this
 *    is a distribution over *listings*, not over sellers;
 *  - **payee groups** — one row per distinct payee, keyed on a payee identity the source actually carries.
 *
 * ## Why the payee distribution is not published yet
 *
 * The row that asked for it (#1116) joined `provider-resources.generated.json` to a `market-snapshots/2026-12-13-*.json.gz`
 * capture and grouped hosts by their `(payers7d, transfers7d, income7dUsd)` values. **That tuple is not a payee
 * identity.** It is a set of transfer statistics; on the 2026-12-13 capture the largest group is 1,178 hosts whose
 * payers, transfers and income are all zero — the key groups inactivity, not a payee. Publishing the resulting count
 * as "payee groups" would publish a number the source cannot support.
 *
 * No committed artefact carries a payout address:
 *
 *  - `provider-resources.generated.json` has `host`, prices and `transfers7d`/`income7dUsd`, but no payee column;
 *  - the committed `market-observatory.providers.json` (captured 2026-12-06) carries `host`, `income7dUsd`,
 *    `transfers7d`, `payers7d` — `payers7d` is a *count of payers*, not an identity;
 *  - `listings.generated.json` carries `sharedPayout`, a boolean — enough to say a payout address is shared, not
 *    enough to say which hosts share it.
 *
 * So the page takes the drop-if: it publishes the **host-listing** distribution, labelled as such, and states that
 * the payee figure is not computable. `dedupedPriceDistribution` exists so the day a source carries a payout address,
 * the fixture-tested grouping is ready — it is never called on rows that do not carry that field.
 */

export type Percentile = "p50" | "p90";

export const HOST_LISTING_LABEL = "host listings";
export const PAYEE_GROUP_LABEL = "payee groups";
/** The word rendered in place of a number that cannot be computed — never a blank, a zero, or another population's figure. */
export const NOT_COMPUTABLE = "not computable";

export interface HostListingPopulation {
  kind: "host-listings";
  label: typeof HOST_LISTING_LABEL;
  /** Count of priced host listings; `null` only when a per-capture row did not record it. */
  count: number | null;
}

export interface PayeeGroupPopulation {
  kind: "payee-groups";
  label: typeof PAYEE_GROUP_LABEL;
  count: number;
  /** The identity the grouping used, named in the copy so a reader can audit it. */
  key: string;
}

export interface UncomputablePopulation {
  kind: "not-computable";
  label: string;
  reason: string;
}

export type Population = HostListingPopulation | PayeeGroupPopulation | UncomputablePopulation;

export function hostListingPopulation(count: number | null): HostListingPopulation {
  return { kind: "host-listings", label: HOST_LISTING_LABEL, count };
}

export function payeeGroupPopulation(count: number, key: string = "payout address"): PayeeGroupPopulation {
  return { kind: "payee-groups", label: PAYEE_GROUP_LABEL, count, key };
}

export function uncomputablePopulation(reason: string): UncomputablePopulation {
  return { kind: "not-computable", label: PAYEE_GROUP_LABEL, reason };
}

const countText = (count: number) => count.toLocaleString("en-US");

/**
 * `p50 · 4,723 host listings` / `p50 · 1,110 payee groups` / `p50 · payee groups — not computable`.
 *
 * The only way the page may spell a percentile: the population is part of the label, so a bare `p50` cannot be
 * rendered even by accident. `scripts/check-provider-resources.mjs` fails the build on a literal percentile token
 * outside a call to this function.
 */
export function percentileLabel(percentile: Percentile, population: Population): string {
  if (population.kind === "not-computable") {
    return `${percentile} · ${population.label} — ${NOT_COMPUTABLE}`;
  }
  if (population.count === null) {
    return `${percentile} · ${population.label} (count not recorded)`;
  }
  return `${percentile} · ${countText(population.count)} ${population.label}`;
}

const LABELLED_PERCENTILE =
  /^p(?:50|90) · (?:(?:\d{1,3}(?:,\d{3})*|\d+) (?:host listings|payee groups)|(?:host listings|payee groups) \(count not recorded\)|payee groups — not computable)$/;

/** True only for a string that names a percentile **and** its population — the predicate the guard and tests share. */
export function hasPopulationLabel(label: string): boolean {
  return LABELLED_PERCENTILE.test(label);
}

/**
 * The figure beside a percentile label, already guarded by its population: a not-computable population can never
 * borrow the other distribution's number, and a missing recorded value is named rather than shown as `$0`.
 */
export function percentileFigure(valueUsd: number | null | undefined, population: Population): string {
  if (population.kind === "not-computable") return NOT_COMPUTABLE;
  if (valueUsd === null || valueUsd === undefined) return "not recorded";
  return `$${valueUsd}`;
}

/* ---------------------------------------------------------------------------------------------------------- */
/* The payee de-duplication, ready for a source that carries a payee identity.                                 */
/* ---------------------------------------------------------------------------------------------------------- */

/** The identity a de-duplicated distribution must group on. Not `payers7d`, not `payoutAddressShared`. */
export const PAYEE_GROUP_KEY = "payout address";

export interface PayeeListing {
  host: string;
  /** The payee identity the source carries, in the form the source carries it. Required — never inferred. */
  payoutAddress: string;
  /** The cheapest advertised call for this listing, in USD. */
  priceUsd: number;
}

export interface PayeeGroup {
  payoutAddress: string;
  hosts: string[];
  /** One payee may list many resources; the group's figure is its cheapest advertised call, as for a host. */
  cheapestUsd: number;
}

/**
 * Group listings by their **payout address** — the payee identity, read from the row, never guessed from a
 * statistic. A row without one throws: the drop-if is that the source has no payee identity, not that the key is
 * inconvenient.
 */
export function groupByPayee(rows: PayeeListing[]): PayeeGroup[] {
  const groups = new Map<string, PayeeGroup>();
  for (const row of rows) {
    if (typeof row.payoutAddress !== "string" || row.payoutAddress.trim() === "") {
      throw new Error(`groupByPayee: ${row.host ?? "a listing"} carries no payout address — the source has no payee identity`);
    }
    if (!Number.isFinite(row.priceUsd) || row.priceUsd < 0) {
      throw new Error(`groupByPayee: ${row.host} has no readable price`);
    }
    const key = row.payoutAddress.trim().toLowerCase();
    const existing = groups.get(key);
    if (existing) {
      existing.hosts.push(row.host);
      existing.cheapestUsd = Math.min(existing.cheapestUsd, row.priceUsd);
    } else {
      groups.set(key, { payoutAddress: key, hosts: [row.host], cheapestUsd: row.priceUsd });
    }
  }
  return [...groups.values()];
}

/** Nearest-rank percentile over a price list — the same rule the host-listing distribution uses. */
export function nearestRankPercentile(prices: number[], p: number): number | null {
  if (prices.length === 0) return null;
  if (!(p >= 0 && p <= 1)) throw new Error(`nearestRankPercentile: p must be 0..1, got ${p}`);
  const sorted = [...prices].sort((a, b) => a - b);
  return sorted[Math.max(1, Math.ceil(p * sorted.length)) - 1];
}

export interface DedupedDistribution {
  /** Distinct payees — the population a de-duplicated percentile counts. */
  groupCount: number;
  p50Usd: number | null;
  p90Usd: number | null;
  minUsd: number | null;
  maxUsd: number | null;
  /** The identity the grouping used, so the copy can say it. */
  key: string;
  groups: PayeeGroup[];
}

/** The de-duplicated price distribution: one price per payee group, nearest-rank, never interpolated. */
export function dedupedPriceDistribution(rows: PayeeListing[]): DedupedDistribution {
  const groups = groupByPayee(rows);
  const prices = groups.map((group) => group.cheapestUsd);
  return {
    groupCount: groups.length,
    p50Usd: nearestRankPercentile(prices, 0.5),
    p90Usd: nearestRankPercentile(prices, 0.9),
    minUsd: prices.length ? Math.min(...prices) : null,
    maxUsd: prices.length ? Math.max(...prices) : null,
    key: PAYEE_GROUP_KEY,
    groups,
  };
}

/* ---------------------------------------------------------------------------------------------------------- */
/* The drop-if, as data the page renders.                                                                     */
/* ---------------------------------------------------------------------------------------------------------- */

/**
 * Evidence for the drop-if, kept next to the rule so the page and the tests quote the same sentence.
 *
 * Every clause is a fact about committed bytes in this tree:
 *  - `git ls-files` matches no `market-snapshots/` path: the 2026-12-13 capture the row measured lives in the ops
 *    volume, not the repository, and `scripts/gen-provider-resources.mjs` states it reads nothing from `/work/ops`;
 *  - the committed observatory copy (`market-observatory.providers.json`, at `2026-12-06`) carries `payers7d` — a
 *    count — and no payout address;
 *  - `listings.generated.json` carries `sharedPayout`, a boolean, which cannot group two hosts together.
 */
export const PAYEE_NOT_COMPUTABLE_REASON =
  "No committed artefact carries a payout address: the provider record and the observatory capture carry a payer count " +
  "(payers7d) and the listings capture carries a sharedPayout boolean, but neither names the payee. The 2026-12-13 " +
  "snapshot that the row measured is not in the repository, so it is not available at page build. Grouping by the " +
  "(payers7d, transfers7d, income7dUsd) values is not a payee identity — it puts every zero-activity listing in one " +
  "bucket — so no payee figure is published rather than one the source cannot support.";

/** The payee population the page publishes today: not computable, with the reason above. */
export const PAYEE_POPULATION: UncomputablePopulation = uncomputablePopulation(PAYEE_NOT_COMPUTABLE_REASON);
