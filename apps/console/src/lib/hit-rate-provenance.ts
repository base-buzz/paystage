import generated from "./hit-rate-provenance.generated.json";

/**
 * The unclaimed hit rate, with the state, file and date behind every figure (#721, #722).
 *
 * Two measurements exist and they are **not interchangeable**:
 *
 *  - **Wisconsin** (R69, read 2026-12-03) counts owners in the state's published `HeirFinderCD.xlsx`: 595,677 distinct
 *    owners in 774,221 rows, median $270.89, p90 $1,595.00. Its hit rate is those owners over a population of about
 *    5.9 million — a **share of residents**, with an approximate denominator.
 *  - **Oklahoma** (R704/R789, read 2026-12-05) screens 1,000 neutral names against `RegularFinderFile_20261029.csv`:
 *    638 matched (recall 63.8%) and 16 of 100 sampled matches plausibly belong to one person (precision 16.0%).
 *
 * Dividing Wisconsin's owner count by Oklahoma's 1,000-name sample would produce a number that belongs to neither
 * measurement, which is the defect this module exists to prevent. So the projection carries one row per figure, each
 * with its own `state`, `file` and `dateRead`, and the percentages are computed by the generator from their own counts.
 * {@link UNVERIFIED_ELSEWHERE} and {@link OKLAHOMA_UNVERIFIED_ELSEWHERE} are the sentences #722 requires beside them:
 * one state is not fifty, and R82 found no second owner-level file to check the rate against.
 */

export interface ProvenanceRow {
  id: string;
  figure: string;
  kind: "rate" | "count" | "money";
  value: number;
  valueDisplay: string;
  numerator?: number;
  denominator?: number;
  state: string;
  file: string;
  dateRead: string;
  dateReadBasis?: string;
  basis: string;
  sourceId: string;
  quote: string | null;
}

export interface ProvenanceSource {
  id: string;
  title: string;
  path: string;
  date: string;
}

export interface HitRateProvenance {
  schema: string;
  row: number;
  pilot: { state: string; first: boolean; why: string };
  unverifiedElsewhere: { wisconsin: string; oklahoma: string; basis: string };
  sources: ProvenanceSource[];
  rows: ProvenanceRow[];
}

export const PROVENANCE = generated as unknown as HitRateProvenance;

export const PROVENANCE_ROWS: ProvenanceRow[] = PROVENANCE.rows;

/** Wisconsin is the pilot's first state, because it is the one state that publishes an owner-level file (R82). */
export const PILOT = generated.pilot;

/**
 * #722's required sentence, printed beside the Wisconsin figures. It carries the state and the date the file was read,
 * so no surface can quote the figure with the state but without when it was measured.
 */
export const UNVERIFIED_ELSEWHERE: string = generated.unverifiedElsewhere.wisconsin;

/** The same discipline for the Oklahoma figures: measured there, not projected to any other state. */
export const OKLAHOMA_UNVERIFIED_ELSEWHERE: string = generated.unverifiedElsewhere.oklahoma;

export const UNVERIFIED_ELSEWHERE_BASIS: string = generated.unverifiedElsewhere.basis;

/**
 * The open-data-portal route is not a second population (#1867, R851; refreshed from R857, read 2026-12-24): the Socrata
 * federation search for unclaimed property returns five datasets, four of them municipal or demo, and the only
 * state-level listing is Texas's 2021 file, which is non-tabular — a README-only blob whose rows API answers 410 and
 * whose access is request-only by email. That file has no downloadable row count or owner columns, so it is
 * unmeasured as a data file and Wisconsin's owner share is still the only measured population for this rate.
 */
export const OPEN_DATA_ROUTE_UNMEASURED =
  "The open-data-portal route is not a second population: the Socrata federation search for unclaimed property returns five datasets, four of them municipal or demo, and the one state-level listing — Texas's 2021 file — is a non-tabular, README-only blob whose rows API answers 410 and whose access is request-only by email. That Texas 2021 file has no downloadable row count or owner columns, so it is unmeasured as a data file and Wisconsin is the only measured population for this owner share.";

/**
 * The sentence that keeps the two measurements apart. It is a constant so the page, the test and the guard assert the
 * same words — a page that starts treating the Oklahoma name-match recall as Wisconsin's owner share is red.
 */
export const TWO_MEASUREMENTS =
  "These are different quantities and are never combined: Wisconsin's figure is the share of the state's residents its file lists as owners, while Oklahoma's recall and precision count whether a name returns a record and whether that record carries a second identifier. Each rate is divided by its own denominator.";

/** The 1–5% band input, and why neither measurement replaces it (R704/R789 measured the band untested, not contradicted). */
export const ASSUMPTION_STATUS =
  "The price band's 1 to 5 percent input is a claim-probability assumption about a specific person. The Oklahoma measurement tests name matching, not claim probability, and concluded the band is untested, not contradicted; Wisconsin's owner share is measured against an approximate population denominator. So the band keeps its label, and both measurements sit beside it rather than in place of it.";

/** A rate with no numerator, denominator, state, file or date is not publishable. Used by the test and the guard. */
export function provenanceGaps(row: ProvenanceRow): string[] {
  const gaps: string[] = [];
  for (const field of ["state", "file", "dateRead", "figure", "valueDisplay"] as const) {
    if (typeof row[field] !== "string" || row[field].trim() === "") gaps.push(`${row.id}: no ${field}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dateRead ?? "")) gaps.push(`${row.id}: dateRead is not an ISO date`);
  if (row.kind === "rate") {
    if (!Number.isInteger(row.numerator) || !Number.isInteger(row.denominator) || (row.denominator ?? 0) <= 0) {
      gaps.push(`${row.id}: a rate must carry its numerator and a non-zero denominator`);
    }
    if (!/^\d+(?:\.\d+)?%$/.test(row.valueDisplay)) gaps.push(`${row.id}: a rate must display as a percentage`);
  }
  return gaps;
}
