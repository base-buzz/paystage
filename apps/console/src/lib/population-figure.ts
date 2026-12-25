/**
 * Backlog #1033 — **a population count reaches `/lab` in exactly one shape.**
 *
 * A denominator without its population and its capture date is a number a reader cannot audit: `2,101` is
 * meaningless until it says *hostnames* and *read 2026-12-05*. `PopulationFigure` is that sentence as data, and
 * every count on `/lab` is rendered through `formatPopulation(figure)` rather than `value.toLocaleString()`.
 *
 * `source.file` / `source.field` name where the bytes came from; `date` is the source's **own** capture date,
 * never today's. Where the generated artefact does not carry a per-figure date, the figure inherits the
 * block-level date and the comment beside the constant names the exact field it was inherited from.
 */
import CENSUS from "@/lib/census.generated.json";

export type Population = "payees" | "operators" | "hostnames" | "accepts" | "resources";

export interface PopulationFigure<P extends Population = Population> {
  count: number;
  population: P;
  source: { file: string; field: string };
  /** The capture date of the source, `YYYY-MM-DD`; `"unstated"` when the row records none. */
  date: string;
}

/** A field name has to agree with the population it is labelled with — see `populationFigure`. */
const FIELD_NOUN: Record<Population, RegExp> = {
  payees: /payee/i,
  operators: /operator/i,
  hostnames: /host|hostname/i,
  // `supply.listingTotals.*` are accepts split by network verdict, so "listing" is an accepts field here.
  accepts: /accept|listing/i,
  resources: /resource/i,
};

/**
 * Build (and validate) a population figure.
 *
 * The runtime assertion is the wrong-population test: a count read from `supply.payees` labelled `hostnames`
 * throws here instead of printing a host count that is really a payee count. The compile-time generic catches
 * the other direction — a `PopulationFigure<"payees">` cannot be passed where `PopulationFigure<"hostnames">`
 * is required.
 */
export function populationFigure<const F extends PopulationFigure>(figure: F): F {
  if (!Number.isFinite(figure.count) || figure.count < 0) {
    throw new Error(
      `population figure ${figure.source.file}:${figure.source.field} has a non-finite count (${figure.count})`,
    );
  }
  if (!FIELD_NOUN[figure.population].test(figure.source.field)) {
    throw new Error(
      `population figure ${figure.source.file}:${figure.source.field} is labelled ${figure.population} but the field is not a ${figure.population} field`,
    );
  }
  return figure;
}

/** The one renderer. A raw `.toLocaleString()` on a population field is what `check-lab-denominators` rejects. */
export function formatPopulation(figure: PopulationFigure): string {
  return figure.count.toLocaleString("en-US");
}

/**
 * The catalogue block's capture date.
 *
 * `census.generated.json` has no per-figure date: it has one block-level `supply.measuredAt` and one
 * `supply.snapshot` filename. Both read `2026-12-05` for the committed bytes, and the date is taken from
 * `supply.measuredAt` (ISO timestamp, date part) rather than recomputed. `supply.snapshot` is the fallback.
 */
const SUPPLY_DATE = String(CENSUS.supply.measuredAt ?? CENSUS.snapshot).slice(0, 10);

/** The facilitator feed the catalogue was read from, quoted so the sentence can name its source. */
export const SUPPLY_SOURCE_URL = CENSUS.supply.source;
export const SUPPLY_DATE_READ = SUPPLY_DATE;

/**
 * Supply-block figures.
 *
 * Everything below reads `census.generated.json` `supply.*`; the date for each is the block-level
 * `supply.measuredAt` above, not a per-field timestamp.
 */
export const SUPPLY_RESOURCES = populationFigure({
  count: CENSUS.supply.resources,
  population: "resources",
  source: { file: "census.generated.json", field: "supply.resources" },
  date: SUPPLY_DATE,
});

export const SUPPLY_ACCEPTS = populationFigure({
  count: CENSUS.supply.accepts,
  population: "accepts",
  source: { file: "census.generated.json", field: "supply.accepts" },
  date: SUPPLY_DATE,
});

export const SUPPLY_HOSTNAMES = populationFigure({
  count: CENSUS.supply.hosts,
  population: "hostnames",
  source: { file: "census.generated.json", field: "supply.hosts" },
  date: SUPPLY_DATE,
});

export const SUPPLY_PAYEES = populationFigure({
  count: CENSUS.supply.payees,
  population: "payees",
  source: { file: "census.generated.json", field: "supply.payees" },
  date: SUPPLY_DATE,
});

/** `supply.listingTotals` splits the same accepts by network verdict; the field is `supply.listingTotals.*`. */
export const LISTING_ALL_ACCEPTS = populationFigure({
  count: CENSUS.supply.listingTotals.all,
  population: "accepts",
  source: { file: "census.generated.json", field: "supply.listingTotals.all" },
  date: SUPPLY_DATE,
});

export const LISTING_MAINNET_ACCEPTS = populationFigure({
  count: CENSUS.supply.listingTotals.mainnet,
  population: "accepts",
  source: { file: "census.generated.json", field: "supply.listingTotals.mainnet" },
  date: SUPPLY_DATE,
});

export const LISTING_TESTNET_ACCEPTS = populationFigure({
  count: CENSUS.supply.listingTotals.testnet,
  population: "accepts",
  source: { file: "census.generated.json", field: "supply.listingTotals.testnet" },
  date: SUPPLY_DATE,
});

export const LISTING_UNCLASSIFIED_ACCEPTS = populationFigure({
  count: CENSUS.supply.listingTotals.unclassified,
  population: "accepts",
  source: { file: "census.generated.json", field: "supply.listingTotals.unclassified" },
  date: SUPPLY_DATE,
});

/**
 * A probe row's payee count.
 *
 * `probe_runs` carries no per-figure date either: the row's `run_at` is the capture time, so the figure's date
 * is that timestamp's date part. `field` names the exact path inside the row (`summary.payees` for the stored
 * summary, `headline.payees` for the `payees/accepts` headline the tile parses).
 */
export function probePayeeFigure(args: {
  count: number;
  probe: string;
  field: string;
  runAt: string | null | undefined;
}): PopulationFigure<"payees"> {
  return populationFigure({
    count: args.count,
    population: "payees",
    // The probe is part of the field so the figure itself says which row the count came from.
    source: { file: "probe_runs", field: `${args.probe}.${args.field}` },
    date: args.runAt ? String(args.runAt).slice(0, 10) : "unstated",
  });
}
