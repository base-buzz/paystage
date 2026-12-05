import generated from "./unclaimed-hit-rate.generated.json";

/**
 * The measured bulk-file hit rate behind `/unclaimed` (#704).
 *
 * Row #704 asked one question: of 1,000 names drawn independently of Oklahoma's owner-level unclaimed-property file, how
 * many appear in it by **last name + given-name initial**? The answer is 638 of 1,000 — but that is a *name-match* rate,
 * not the probability that a particular person owns property, and the page has to keep those apart. The price band's
 * 1–5% input is a claim-conversion assumption about a specific person; this measurement cannot confirm or revise it, and
 * saying otherwise would be the exact kind of false precision the row exists to prevent.
 *
 * Everything here is **derived from two integers**. `hitRate()` refuses a zero denominator instead of returning 0%,
 * because "no names were screened" and "no names matched" are different findings and only one of them is a rate. The
 * Wilson interval is recomputed from the same counts rather than read from the artefact, so the interval and the rate
 * cannot come from different denominators.
 */

export interface HitRateSource {
  url: string;
  linkingPage: string;
  fileName: string;
  bytes: number;
  sha256: string;
  dataRows: number;
  malformedRows: number;
  columns: number;
  columnsUsed: string[];
  publishedDate: string;
  publishedDateEvidence: string;
  fetchedAt: string;
}

export interface NeutralNamesSource {
  kind: string;
  url: string;
  sha256: string;
}

export interface Sample {
  seed: string;
  n: number;
  derivation: Record<string, string>;
  sources: NeutralNamesSource[];
}

export interface AmountBand {
  id: string;
  label: string;
  min: number;
  max: number | null;
  names: number;
}

export interface HitRateCounts {
  denominator: number;
  hits: number;
  misses: number;
  cityQualifiedHits: number;
  exactGivenHits: number;
}

export interface HitRate {
  numerator: number;
  denominator: number;
  value: number;
  percent: number;
  wilson95: { low: number; high: number; percentLow: number; percentHigh: number };
}

export interface Sensitivity {
  hits: number;
  denominator: number;
  percent: number;
  wilson95: [number, number];
}

export interface PrecisionCounts {
  sampled: number;
  plausible: number;
  notPlausible: number;
}

export interface PrecisionRate {
  numerator: number;
  denominator: number;
  value: number;
  percent: number;
  wilson95: { low: number; high: number; percentLow: number; percentHigh: number };
}

export interface Precision {
  row: number;
  question: string;
  definition: { recall: string; precision: string; not: string };
  sample: { frame: string; frameSize: number; n: number; seed: string; method: string };
  counts: PrecisionCounts;
  rate: PrecisionRate;
  sensitivity: {
    singleAddress: { plausible: number; denominator: number; value: number; percent: number; wilson95: number[]; label: string };
  };
}

export const SOURCE: HitRateSource = generated.source;
export const SAMPLE: Sample = generated.sample;
export const COUNTS: HitRateCounts = generated.counts;
export const BANDS: AmountBand[] = generated.bands;
export const BAND_BASIS: string = generated.bandBasis;
export const MATCHED_ROWS = generated.matchedRows;
export const MATCH_KEY = generated.matchKey;
export const SENSITIVITIES = generated.sensitivities;
export const PRECISION: Precision = generated.precision;
export const PRECISION_COUNTS: PrecisionCounts = generated.precision.counts;
export const PRECISION_SENSITIVITY = generated.precision.sensitivity;

/**
 * A rate is a division of two integers. A denominator of zero is **undefined**, not zero percent: the caller asked
 * "what share of no names matched" and the honest answer is that no share exists.
 */
export function hitRate(hits: number, denominator: number): number {
  if (!Number.isInteger(hits) || !Number.isInteger(denominator)) {
    throw new Error(`hitRate: ${hits}/${denominator} is not a ratio of counts`);
  }
  if (denominator <= 0) {
    throw new Error("hitRate: zero denominator — no names were screened, so there is no rate (not 0%)");
  }
  if (hits < 0 || hits > denominator) {
    throw new Error(`hitRate: ${hits} hits out of ${denominator} names is impossible`);
  }
  return hits / denominator;
}

/**
 * Precision is a ratio of a different pair of integers than recall: plausible matches over the names *sampled from the
 * matches*, not over the 1,000 names screened. It is a separate function so the two can never silently share a
 * denominator, and it refuses a zero sample for the same reason `hitRate` refuses a zero one.
 */
export function precisionRate(plausible: number, sampled: number): number {
  if (!Number.isInteger(plausible) || !Number.isInteger(sampled)) {
    throw new Error(`precisionRate: ${plausible}/${sampled} is not a ratio of counts`);
  }
  if (sampled <= 0) {
    throw new Error("precisionRate: zero denominator — no matches were sampled, so there is no precision (not 0%)");
  }
  if (plausible < 0 || plausible > sampled) {
    throw new Error(`precisionRate: ${plausible} plausible out of ${sampled} sampled matches is impossible`);
  }
  return plausible / sampled;
}

/** Wilson score interval for a binomial proportion, 95% by default. Throws on a zero denominator for the same reason. */
export function wilson95(hits: number, denominator: number, z = 1.96): [number, number] {
  const p = hitRate(hits, denominator);
  const size = denominator;
  const d = 1 + (z * z) / size;
  const centre = (p + (z * z) / (2 * size)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / size + (z * z) / (4 * size * size))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Derived at import time from the counts, not from the stored percentage. */
export const RATE = hitRate(generated.counts.hits, generated.counts.denominator);
export const INTERVAL = wilson95(generated.counts.hits, generated.counts.denominator);
export const CITY_QUALIFIED_RATE = hitRate(generated.counts.cityQualifiedHits, generated.counts.denominator);
export const CITY_QUALIFIED_INTERVAL = wilson95(generated.counts.cityQualifiedHits, generated.counts.denominator);
export const EXACT_GIVEN_RATE = hitRate(generated.counts.exactGivenHits, generated.counts.denominator);
export const EXACT_GIVEN_INTERVAL = wilson95(generated.counts.exactGivenHits, generated.counts.denominator);

/** Recall and precision are different quantities with different denominators; the names say which is which. */
export const RECALL_LABEL = "names that matched at least one record";
export const PRECISION_LABEL = "matches that plausibly belong to one person";
export const PRECISION_RATE = precisionRate(
  generated.precision.counts.plausible,
  generated.precision.counts.sampled,
);
export const PRECISION_INTERVAL = wilson95(
  generated.precision.counts.plausible,
  generated.precision.counts.sampled,
);
export const SINGLE_ADDRESS_PRECISION = precisionRate(
  generated.precision.sensitivity.singleAddress.plausible,
  generated.precision.sensitivity.singleAddress.denominator,
);

/** One decimal place is enough for a rate whose interval is ±3 points; more would claim precision the sample lacks. */
export function percent(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

/** The denominator is the point of the row, so it is printed with thousands separators and never dropped. */
export function count(value: number): string {
  return value.toLocaleString("en-US");
}

export function bytesLabel(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)} GB`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  return `${count(value)} bytes`;
}

/** A hash in a page is evidence, not decoration: show enough to compare against the download, not all 64 characters. */
export function shortHash(value: string): string {
  return `${value.slice(0, 12)}…`;
}

/**
 * The one sentence the row's "does it confirm or revise the 1–5%" clause turns on. It is a constant so the guard can
 * assert that the page and the artefact tell the same story — the measurement is a name-match rate and the price input
 * is a claim-probability assumption, and they are not the same quantity.
 */
export const PRICE_ASSUMPTION_STATUS =
  "does not confirm or revise the price band's 1–5% input: that input is a claim-probability assumption about a specific person, while this measurement counts whether the bulk file returns any record for a name at all. They are different quantities, and the 1–5% stays an assumption.";

/**
 * #789's sentence, printed on the page rather than left to a report: a low precision figure is not evidence against the
 * 1–5%. The pair measures name-to-address corroboration, which is a different quantity from claim probability, so the
 * price input is **untested by this data**, not contradicted by it.
 */
export const PRICE_ASSUMPTION_UNTESTED =
  "The 1–5% assumption is untested by this data, not contradicted.";
