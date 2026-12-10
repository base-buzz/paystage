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
import { PAYEE_MARKET } from "@/lib/market-payees";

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
