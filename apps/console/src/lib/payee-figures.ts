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
 */
import CENSUS from "@/lib/census.generated.json";
import MARKET_COUNTS_RECORD from "@/lib/market-counts.record.json";
import { PAYEE_MARKET } from "@/lib/market-payees";
import { PROVIDER_RESOURCES } from "@/lib/provider-resources";

export interface PayeeFigure {
  /** Where the count comes from, so a reader can trace it to the artefact. */
  source: { file: string; field: string };
  count: number;
  /** The capture date of the primary artefact, `YYYY-MM-DD`. */
  date: string;
  /** A second capture date when the figure joins two artefacts (the market figure does). */
  joinedDate: string | null;
  label: string;
  /** Resource-side catalogue versus host-side sweep — the distinction that forbids adding them. */
  population: "resource-side catalogue" | "host-side sweep";
}

const catalogueDate = CENSUS.snapshot.replace(/\.json$/, "");

export const CATALOGUE_PAYEES: PayeeFigure = {
  source: { file: "census.generated.json", field: "supply.payees" },
  count: CENSUS.supply.payees,
  date: catalogueDate,
  joinedDate: null,
  label: "distinct payees in the catalogue",
  population: "resource-side catalogue",
};

export const MARKET_PAYEES: PayeeFigure = {
  source: { file: "market-payees.generated.json", field: "totals.payees" },
  count: PAYEE_MARKET.totals.payees,
  date: PAYEE_MARKET.sources.payeeSweep.sweepDate ?? "unstated",
  joinedDate: PAYEE_MARKET.sources.volume.captureAt ?? null,
  label: "distinct payees with 7-day volume",
  population: "host-side sweep",
};

/** The host denominators the market figure was measured on, kept beside it for the same reason. */
export const MARKET_PAYEE_HOSTS = {
  joined: PAYEE_MARKET.join.joinedHosts,
  swept: PAYEE_MARKET.join.sweptHosts,
} as const;

export function formatPayeeCount(figure: PayeeFigure): string {
  return figure.count.toLocaleString("en-US");
}

/**
 * Backlog #1117 / R325 — the four market counts, side by side with their units.
 *
 * The four numbers are **different populations**, not four readings of one market:
 *
 *   - `host listings` — the 4,723 priced host listings in the observatory's per-provider record;
 *     a listing is a listing, not a seller.
 *   - `identical-figure groups` — R323's ~1,310 groups when hosts sharing the same
 *     `(transfers7d, income7dUsd, payers7d)` collapse to one. This is a **proxy, a lower bound on
 *     sharing**, not an address count; R326 found 28% of its multi-host groups over-grouped.
 *   - `payee addresses` — 2,361 distinct `payTo` records in the 2026-12-06 host sweep (R167/R152).
 *   - `shipping payees` — 308 of those payees run at least two paying mainnet hosts (R167).
 *
 * The host-listing count is read live from the committed provider record so it cannot drift; the
 * other three are stamped research figures in `market-counts.record.json` and are re-derived from the
 * ops captures by `scripts/check-market-count-units.mjs` when that volume is mounted.
 */
export const MARKET_COUNT_UNITS = [
  "host listings",
  "identical-figure groups",
  "payee addresses",
  "shipping payees",
] as const;

export type MarketCountUnit = (typeof MARKET_COUNT_UNITS)[number];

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

/**
 * The four counts side by side, each next to its unit. `~1,310 identical-figure groups` always carries
 * its proxy caveat in the same line, so it cannot be read as a payee or seller count.
 */
export function marketCountLine(counts: readonly MarketCount[] = MARKET_COUNTS): string {
  return counts
    .map((count) =>
      count.id === "identical-figure-groups"
        ? `${count.display} ${count.unit} (proxy, lower bound on sharing)`
        : `${count.display} ${count.unit}`,
    )
    .join(" · ");
}

/** The side-by-side line plus each count's window, so a surface cannot print a count without one. */
export function marketCountsSentence(counts: readonly MarketCount[] = MARKET_COUNTS): string {
  const windows = counts.map((count) => `${count.display} ${count.unit} — ${count.window}`).join("; ");
  return `The four market counts side by side: ${marketCountLine(counts)}. Windows: ${windows}.`;
}
