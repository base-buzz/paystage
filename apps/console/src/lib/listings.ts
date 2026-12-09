/**
 * The market population (#598).
 *
 * The board used to rank only the hosts our probe had called — 27–30 of them — and called that "the board". The market
 * is larger: `listings.generated.json` is a committed copy of the listings ingest (`bin/ingest-listings.mjs`) holding
 * the merged listing count and a `settled` flag per row. This module loads that copy and exposes it as
 * `marketSellers()`; it never reads `/work/ops` at request time, because a deploy must not depend on the ops tree.
 *
 * **The settled figure is counted from the rows (#746), not read from `counts.settled`.** The aggregate is a copied
 * number with no derivation in this tree; the rows carry the `settled` flag and the observatory's `transfers7d`, so
 * `settledHostCount()` counts hosts with a settlement inside the 7-day window. The count is dated by the capture it
 * was read from (`MARKET_SOURCE.capturedOn`) beside every rendering, because the listings capture and the
 * observatory's own capture are different days.
 *
 * Two rules it enforces, and the page repeats in prose:
 *
 *  - **A listing is a claim; a settlement is evidence.** `settled` and `transfers7d` come from the x402 Observatory,
 *    which counts USDC transfers to payout addresses over 7 days. They are not our index and the page says so.
 *  - **Missing is `unknown`, never 0.** 632 atlas-only listings carry no transfer fields at all; a seller whose
 *    `transfers7d` is absent is not ranked with a zero, it is kept out of the settled population and counted.
 *
 * The join to `events` is not done here: the listings file carries **no payee address**, so this module also exposes the
 * host→payee index the board has from its own probe (`directory.generated.json`). `deriveMarket()` in board-model joins
 * the two by lower-cased host and payee.
 */
import generated from "@/lib/listings.generated.json";

export interface MarketListing {
  host: string;
  listed: boolean;
  settled: boolean;
  provenance: string[];
  name: string | null;
  /** The observatory's flag at its last check — a record, dated by `checkedAt`, not by the price's capture. */
  live: boolean | null;
  responseMs: number | null;
  /**
   * The price this row advertises. Its date is the capture's `generatedAt`, because the upstream row
   * carries no price timestamp: `checkedAt` is the per-host check date and did not move while the
   * price did (#776 / R125). `uptime72h` is deliberately absent — it is frozen at the same check and
   * a published sentence may not use it without that date or a probe of our own.
   */
  cheapestUsd: number | null;
  /** USDC transfers to payout addresses in the observatory's 7-day window. Absent (not zero) on atlas-only rows. */
  transfers7d: number | null;
  payers7d: number | null;
  income7dUsd: number | null;
  networks: string[];
  sharedPayout: boolean;
  verifiedBy: string | null;
  checkedAt: string | null;
  routes: number | null;
  minPriceUsd: number | null;
  toolList: boolean;
}

export interface ListingsSnapshot {
  generatedAt: string;
  sources: { observatory: number; atlas: number; censusAdvertised: number | null };
  /**
   * The upstream aggregates. `settled` is deliberately absent (#746): it is a copied figure, so the board must
   * not read it. Use `settledHostCount(snapshot)` for the settled population.
   */
  counts: { total: number; listed: number; withToolList: number; priced: number; bothPricedAndSettled: number };
  listings: MarketListing[];
}

/** The committed snapshot. Regenerate by copying the market file, never by editing this one. */
export const MARKET: ListingsSnapshot = generated as ListingsSnapshot;

/** Where the snapshot came from and when it was captured — printed beside every number it supplies. */
export const MARKET_SOURCE = {
  source: "x402 Observatory",
  capturedOn: "2026-12-01",
  generatedAt: MARKET.generatedAt,
  windowDays: 7,
  definition:
    "USDC transfers to payout addresses over 7 days, multi-chain (all networks) — the observatory's count, not our index and not HTTP calls; it publishes no per-chain split",
} as const;

export interface MarketSeller {
  host: string;
  name: string | null;
  /** The observatory's 7-day settlement count. A number or `null` — never a zero standing in for missing. */
  settlements7d: number | null;
  payers7d: number | null;
  income7dUsd: number | null;
  networks: string[];
  checkedAt: string | null;
  provenance: string[];
  /** True when the seller names Base mainnet among its networks. */
  base: boolean;
  /** Payee addresses our own probe recorded for this host, lower-cased. Empty when the probe never saw it. */
  payees: string[];
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The settled population, ranked by the observatory's 7-day settlement count, then by host. */
export function marketSellers(snapshot: ListingsSnapshot = MARKET): MarketSeller[] {
  const sellers: MarketSeller[] = [];
  for (const listing of snapshot.listings) {
    if (!listing.settled) continue;
    const settlements7d = asNumber(listing.transfers7d);
    if (settlements7d === null) continue; // a settled flag with no count is not a ranking fact
    sellers.push({
      host: listing.host.trim().toLowerCase(),
      name: listing.name,
      settlements7d,
      payers7d: asNumber(listing.payers7d),
      income7dUsd: asNumber(listing.income7dUsd),
      networks: Array.isArray(listing.networks) ? listing.networks : [],
      checkedAt: listing.checkedAt,
      provenance: Array.isArray(listing.provenance) ? listing.provenance : [],
      base: Array.isArray(listing.networks) && listing.networks.includes("eip155:8453"),
      payees: [],
    });
  }
  sellers.sort((a, b) => (b.settlements7d ?? 0) - (a.settlements7d ?? 0) || a.host.localeCompare(b.host));
  return sellers;
}

/** From `snapshot.listings` to the settled rows the board ranks. The difference is reported, not lost. */
/**
 * The composition of the market population, as the snapshot records it.
 *
 * The board used to credit the observatory for the whole 5,705 and that was false: `sources` says **observatory 5,073** and the rest are merged from
 * other listings. **A page may state what a source contributed; it may not credit it for a total it does not hold** — the failure was in the step from
 * artefact to sentence, which is why the fix is here rather than in the data.
 */
export function marketSources(snapshot: ListingsSnapshot = MARKET): ListingsSnapshot["sources"] {
  return snapshot.sources;
}

export function marketCounts(snapshot: ListingsSnapshot = MARKET): {
  total: number;
  settledFlag: number;
  settledWithCount: number;
  withoutTransferFields: number;
} {
  let settledFlag = 0;
  let withoutTransferFields = 0;
  for (const listing of snapshot.listings) {
    if (listing.settled) settledFlag += 1;
    if (asNumber(listing.transfers7d) === null) withoutTransferFields += 1;
  }
  return { total: snapshot.listings.length, settledFlag, settledWithCount: marketSellers(snapshot).length, withoutTransferFields };
}

/**
 * The settled population, counted at build time from the committed rows (#746).
 *
 * A host is settled when the capture's 7-day flag is set **and** the observatory published a transfer count for it.
 * The second test is the same one `marketSellers()` uses: a flag without a count is not a ranking fact, and a missing
 * count is never folded in as zero. On the committed capture the two tests select the same rows, so this is a
 * derivation of the published figure, not a different number.
 */
export function settledHostCount(snapshot: ListingsSnapshot = MARKET): number {
  return snapshot.listings.filter((listing) => listing.settled && asNumber(listing.transfers7d) !== null).length;
}

/** The page's tab label, with the date of the capture the settled count was derived from. */
export function marketTabLabel(
  snapshot: ListingsSnapshot = MARKET,
  capturedOn: string = MARKET_SOURCE.capturedOn,
): string {
  return `Market · ${settledHostCount(snapshot).toLocaleString("en-US")} settled in 7d · listings captured ${capturedOn}`;
}

/**
 * The derived board figures and the basis each one is counted from (#746). One place, so a sentence cannot pair a
 * figure with another capture's date.
 */
export const MARKET_DERIVED = {
  mergedListings: MARKET.listings.length,
  observatoryListings: MARKET.sources.observatory,
  settledHosts: settledHostCount(MARKET),
  basis:
    "counted from the committed listings rows (settled flag + observatory transfers7d), not from counts.settled",
  capturedOn: MARKET_SOURCE.capturedOn,
} as const;

export const MARKET_NOTE =
  "These are market sellers, not the hosts we probed. A settlement here is a USDC transfer to the seller's payout address in the x402 Observatory's 7-day window — the observatory's count, multi-chain (all networks) with no per-chain split, not our Base-mainnet index and not an HTTP call. The networks column is what a seller advertises, not the chain the transfers landed on.";
