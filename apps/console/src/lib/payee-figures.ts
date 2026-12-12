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
import { PAYEE_MARKET } from "@/lib/market-payees";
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
