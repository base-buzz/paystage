/**
 * Backlog #947 — the two stored payee counts, each with the population it describes and the date it was captured.
 *
 * These are **different populations**, not two readings of one count:
 *
 *   - `CATALOGUE_PAYEES` counts the addresses that list at least one accept in the catalogue (`census.generated.json`,
 *     `supply.payees`). A recipient that settles on chain without advertising is invisible to it.
 *   - `MARKET_PAYEES` counts the addresses carrying measured 7-day volume, taken from the `payTo` in the unpaid
 *     challenge and joined to the volume capture (`market-payees.generated.json`, `totals.payees`).
 *
 * Both pages read their figure from this module, so a surface cannot print a count without its stored artefact and its
 * date. `/lab` prints both, each labelled, because the two must never be silently reconciled into one number.
 *
 * Backlog #1033 — `PayeeFigure` **extends** the shared `PopulationFigure`; it does not fork it. The extra fields are
 * the payee-specific basis that forbids adding the two counts, not a second shape for the count itself.
 */
import CENSUS from "@/lib/census.generated.json";
import MARKET_COUNTS_RECORD from "@/lib/market-counts.record.json";
import { PAYEE_MARKET } from "@/lib/market-payees";
import { PROVIDER_RESOURCES } from "@/lib/provider-resources";
import { formatPopulation, populationFigure, type PopulationFigure } from "@/lib/population-figure";

export interface PayeeFigure extends PopulationFigure<"payees"> {
  /** A second capture date when the figure joins two artefacts (the market figure does). */
  joinedDate: string | null;
  label: string;
  /** Resource-side catalogue versus host-side sweep — the distinction that forbids adding them. */
  basis: "resource-side catalogue" | "host-side sweep";
}

/** `census.generated.json` has no per-figure date; `snapshot` is the catalogue's own capture filename. */
const catalogueDate = CENSUS.snapshot.replace(/\.json$/, "");

export const CATALOGUE_PAYEES: PayeeFigure = populationFigure({
  source: { file: "census.generated.json", field: "supply.payees" },
  count: CENSUS.supply.payees,
  date: catalogueDate,
  joinedDate: null,
  label: "distinct payees in the catalogue",
  basis: "resource-side catalogue",
  population: "payees",
});

export const MARKET_PAYEES: PayeeFigure = populationFigure({
  source: { file: "market-payees.generated.json", field: "totals.payees" },
  count: PAYEE_MARKET.totals.payees,
  date: PAYEE_MARKET.sources.payeeSweep.sweepDate ?? "unstated",
  joinedDate: PAYEE_MARKET.sources.volume.captureAt ?? null,
  label: "distinct payees with 7-day volume",
  basis: "host-side sweep",
  population: "payees",
});

/**
 * The host denominators the market figure was measured on, kept beside it for the same reason.
 *
 * These are **hostnames**, not payees: the joined count is the hosts the payee sweep and the volume capture
 * agree on, the swept count is every host the sweep read. Both inherit the sweep's own `sweepDate`; no
 * per-figure date exists in `market-payees.generated.json`.
 */
export const MARKET_JOINED_HOSTS: PopulationFigure<"hostnames"> = populationFigure({
  source: { file: "market-payees.generated.json", field: "join.joinedHosts" },
  count: PAYEE_MARKET.join.joinedHosts,
  date: PAYEE_MARKET.sources.payeeSweep.sweepDate ?? "unstated",
  population: "hostnames",
});

export const MARKET_SWEPT_HOSTS: PopulationFigure<"hostnames"> = populationFigure({
  source: { file: "market-payees.generated.json", field: "join.sweptHosts" },
  count: PAYEE_MARKET.join.sweptHosts,
  date: PAYEE_MARKET.sources.payeeSweep.sweepDate ?? "unstated",
  population: "hostnames",
});

/** Delegate to the one renderer, so a payee count cannot leave this module by a different formatting path. */
export function formatPayeeCount(figure: PayeeFigure): string {
  return formatPopulation(figure);
}

/**
 * Backlog #1117 / R325 — the four market counts, side by side with their units.
 *
 * The four numbers are **different populations**, not four readings of one market:
 *
 *   - `host listings` — the 4,723 priced host listings in the observatory's per-provider record;
 *     a listing is a listing, not a seller.
 *   - `identical-figure groups` — R323's ~1,310 groups when hosts sharing the same
 *     `(transfers7d, income7dUsd, payers7d)` collapse to one. This is a **price artefact**, a proxy
 *     and a lower bound on sharing, not an address or seller count; R326 found 28% of its multi-host
 *     groups over-grouped (115 of 407 hold more than one payee).
 *   - `payee addresses` — 2,361 distinct `payTo` records in the 2026-12-06 host sweep (R167/R152).
 *   - `shipping payees` — 308 of those payees run at least two paying mainnet hosts (R167).
 *
 * The seller count on every surface is the payee join's (2,361 payee records · 308 shipping payees)
 * and is never derived from the identical-figure grouping. The host-listing count is read live from
 * the committed provider record so it cannot drift; the other three are stamped research figures in
 * `market-counts.record.json` and are re-derived from the ops captures by
 * `scripts/check-market-count-units.mjs` when that volume is mounted.
 */
export const MARKET_COUNT_UNITS = [
  "host listings",
  "identical-figure groups",
  "payee addresses",
  "shipping payees",
] as const;

export type MarketCountUnit = (typeof MARKET_COUNT_UNITS)[number];

/** R326's join of the multi-host identical-figure groups to the payee sweep. */
export interface IdenticalFigureOverGrouping {
  /** Share of multi-host groups with more than one payee — the published 28%. */
  overGroupedPct: number;
  overGroupedGroups: number;
  singlePayeeGroups: number;
  noPayeeGroups: number;
  multiHostGroups: number;
  hostsInMultiHostGroups: number;
  hostsInSinglePayeeGroups: number;
  singlePayeeHostPct: number;
  medianValuePerTransferOverGroupedUsd: number;
  medianValuePerTransferAllGroupsUsd: number;
  payeeSweepDate: string;
  method: string;
}

export interface MarketCount {
  id: string;
  value: number;
  display: string;
  approximate?: boolean;
  unit: MarketCountUnit;
  /** The 7-day window or dated sweep the count was measured over. */
  window: string;
  captureDate: string;
  source: string;
  derivation: string;
  proxy: boolean;
  /** True for the identical-figure grouping: a price de-duplication, never a seller count. */
  priceArtefact?: boolean;
  /** The 28% over-grouping beside the identical-figure group count (R326). */
  overGrouping?: IdenticalFigureOverGrouping;
  note: string;
  arithmetic?: { matched: number; sharedHosts: number; multiHostGroups: number; unmatched: number };
}

interface MarketCountRecord {
  schema: string;
  recordedOn: string;
  note: string;
  counts: (Omit<MarketCount, "unit"> & { unit: string })[];
}

const COUNT_RECORD = MARKET_COUNTS_RECORD as unknown as MarketCountRecord;

function withLiveHostListingCount(raw: MarketCountRecord["counts"][number]): MarketCount {
  if (raw.id === "host-listings") {
    const value = PROVIDER_RESOURCES.population.withPricedPath;
    return { ...raw, value, display: value.toLocaleString("en-US"), unit: raw.unit as MarketCountUnit };
  }
  return { ...raw, unit: raw.unit as MarketCountUnit };
}

export const MARKET_COUNTS: readonly MarketCount[] = COUNT_RECORD.counts.map(withLiveHostListingCount);

export const MARKET_COUNTS_RECORDED_ON = COUNT_RECORD.recordedOn;

export function marketCount(id: MarketCount["id"], counts: readonly MarketCount[] = MARKET_COUNTS): MarketCount {
  const found = counts.find((count) => count.id === id);
  if (!found) throw new Error(`payee-figures: no market count with id "${id}"`);
  return found;
}

/** R326's 28% over-grouping, read from the committed record so no surface can retype it. */
export const IDENTICAL_FIGURE_OVER_GROUPING: IdenticalFigureOverGrouping =
  marketCount("identical-figure-groups").overGrouping ??
  (() => {
    throw new Error("payee-figures: the identical-figure group record has no overGrouping block");
  })();

/** The payee join's seller count, never the identical-figure grouping's. */
export interface PayeeJoinSellerCount {
  basis: string;
  payeeRecords: number;
  shippingPayees: number;
  payeeSweepDate: string;
}

export const PAYEE_JOIN_SELLER_COUNT: PayeeJoinSellerCount = (() => {
  const record = MARKET_COUNTS_RECORD as unknown as { sellerCount?: PayeeJoinSellerCount };
  if (!record.sellerCount) throw new Error("payee-figures: the market counts record has no sellerCount block");
  return record.sellerCount;
})();

/**
 * The four counts side by side, each next to its unit. `~1,310 identical-figure groups` always carries
 * its price-artefact label and the 28% over-grouping in the same line, so it cannot be read as a
 * payee or seller count.
 */
export function marketCountLine(counts: readonly MarketCount[] = MARKET_COUNTS): string {
  return counts
    .map((count) =>
      count.id === "identical-figure-groups"
        ? `${count.display} ${count.unit} (price artefact, ${count.overGrouping?.overGroupedPct ?? IDENTICAL_FIGURE_OVER_GROUPING.overGroupedPct}% over-grouped, lower bound on sharing)`
        : `${count.display} ${count.unit}`,
    )
    .join(" · ");
}

/**
 * The seller count is the payee join's, and the grouping derives no seller count from itself.
 * Rendered beside the four counts so a reader never leaves the panel thinking ~1,310 is a seller count.
 */
export function sellerCountLine(counts: readonly MarketCount[] = MARKET_COUNTS): string {
  const payees = counts.find((count) => count.id === "payee-addresses");
  const shipping = counts.find((count) => count.id === "shipping-payees");
  const payeeDisplay = payees?.display ?? PAYEE_JOIN_SELLER_COUNT.payeeRecords.toLocaleString("en-US");
  const shippingDisplay = shipping?.display ?? PAYEE_JOIN_SELLER_COUNT.shippingPayees.toLocaleString("en-US");
  return `The seller count is the payee join's: ${payeeDisplay} payee records (${payeeDisplay} payee addresses) · ${shippingDisplay} shipping payees.`;
}

/** The side-by-side line plus each count's window, so a surface cannot print a count without one. */
export function marketCountsSentence(counts: readonly MarketCount[] = MARKET_COUNTS): string {
  const windows = counts.map((count) => `${count.display} ${count.unit} — ${count.window}`).join("; ");
  return `The four market counts side by side: ${marketCountLine(counts)}. Windows: ${windows}. ${sellerCountLine(counts)}`;
}
