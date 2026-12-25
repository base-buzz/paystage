/**
 * Backlog #1033 — every population count on `/lab` carries the population it counts, the source file + field and the
 * date it was captured, and reaches the page as a `PopulationFigure`, never as a bare number.
 *
 * These are **populations**, not readings of one total: resources, accepts and hostnames are different counts, and the
 * market join's swept/joined hostnames are a second sweep's. So the figure names its population, and a surface cannot
 * print a count without its stored artefact and its date.
 *
 * The two dates that exist in the committed data are taken from the files themselves:
 *
 *   - the census figures read `census.generated.json` (`supply.snapshot`, the facilitator feed's capture date);
 *   - the market host figures read `market-payees.generated.json` (`sources.payeeSweep.sweepDate`).
 *
 * Probe figures (`summary.payees`) are built at render time from the stored `probe_runs` row, because the count and the
 * run date are only known then. A row with no date reads `undated` rather than borrowing today's date.
 */
import CENSUS from "@/lib/census.generated.json";
import { PAYEE_MARKET } from "@/lib/market-payees";

/** The populations a figure can count. */
export type PopulationKind = "payees" | "operators" | "hostnames" | "accepts" | "resources";

export interface PopulationFigure {
  count: number;
  population: PopulationKind;
  source: { file: string; field: string };
  /** The capture date of the artefact, `YYYY-MM-DD` (or `undated` when the artefact records none). */
  date: string;
  /** Probe figures only: which probe produced the count. */
  probe?: string;
  /** Probe figures only: the run window the stored row covers. */
  window?: string;
}

export interface PopulationSource {
  file: string;
  field: string;
}

/** Build a figure. The count is a number; the population, source and date travel with it. */
export function populationFigure(
  count: number,
  population: PopulationKind,
  source: PopulationSource,
  date: string,
): PopulationFigure {
  return { count, population, source, date };
}

/**
 * Build the supply probe's payee figure from its stored row (`probe_runs`, `summary.payees`). The probe name and the
 * run window ride on the figure so the sentence that prints it can name both without retyping them.
 */
export function probePayeeFigure(
  count: number,
  probe: string,
  window: string,
  source: PopulationSource,
  date: string,
): PopulationFigure {
  return { ...populationFigure(count, "payees", source, date), probe, window };
}

/** The formatter every `/lab` population count goes through. */
export function formatPopulation(figure: PopulationFigure): string {
  return figure.count.toLocaleString("en-US");
}

/** The facilitator feed and capture date the census figures were read from. */
export const CENSUS_FACILITATOR = CENSUS.supply.source;
export const CENSUS_SNAPSHOT_DATE = CENSUS.supply.snapshot.replace(/\.json$/, "");

const censusSource = (field: string): PopulationSource => ({ file: "census.generated.json", field });

export const CENSUS_RESOURCES_FIGURE: PopulationFigure = populationFigure(
  CENSUS.supply.resources,
  "resources",
  censusSource("supply.resources"),
  CENSUS_SNAPSHOT_DATE,
);
export const CENSUS_ACCEPTS_FIGURE: PopulationFigure = populationFigure(
  CENSUS.supply.accepts,
  "accepts",
  censusSource("supply.accepts"),
  CENSUS_SNAPSHOT_DATE,
);
export const CENSUS_HOSTS_FIGURE: PopulationFigure = populationFigure(
  CENSUS.supply.hosts,
  "hostnames",
  censusSource("supply.hosts"),
  CENSUS_SNAPSHOT_DATE,
);
export const CENSUS_MAINNET_ACCEPTS_FIGURE: PopulationFigure = populationFigure(
  CENSUS.supply.listingTotals.mainnet,
  "accepts",
  censusSource("supply.listingTotals.mainnet"),
  CENSUS_SNAPSHOT_DATE,
);
export const CENSUS_TESTNET_ACCEPTS_FIGURE: PopulationFigure = populationFigure(
  CENSUS.supply.listingTotals.testnet,
  "accepts",
  censusSource("supply.listingTotals.testnet"),
  CENSUS_SNAPSHOT_DATE,
);
export const CENSUS_UNCLASSIFIED_ACCEPTS_FIGURE: PopulationFigure = populationFigure(
  CENSUS.supply.listingTotals.unclassified,
  "accepts",
  censusSource("supply.listingTotals.unclassified"),
  CENSUS_SNAPSHOT_DATE,
);
export const CENSUS_ALL_ACCEPTS_FIGURE: PopulationFigure = populationFigure(
  CENSUS.supply.listingTotals.all,
  "accepts",
  censusSource("supply.listingTotals.all"),
  CENSUS_SNAPSHOT_DATE,
);

const payeeSweepDate = PAYEE_MARKET.sources.payeeSweep.sweepDate ?? "undated";

export const MARKET_JOINED_HOSTS_FIGURE: PopulationFigure = populationFigure(
  PAYEE_MARKET.join.joinedHosts,
  "hostnames",
  { file: "market-payees.generated.json", field: "join.joinedHosts" },
  payeeSweepDate,
);
export const MARKET_SWEPT_HOSTS_FIGURE: PopulationFigure = populationFigure(
  PAYEE_MARKET.join.sweptHosts,
  "hostnames",
  { file: "market-payees.generated.json", field: "join.sweptHosts" },
  payeeSweepDate,
);
