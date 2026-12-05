import inputs from "./courts-pricing.json";

/**
 * The arithmetic behind the courts section on `/categories` (#706).
 *
 * The row asked for a per-document price band, a benchmark and a margin that is arithmetic rather than
 * assertion. The two ways a page can appear to do that while getting it wrong are:
 *
 *  1. **a typed margin** — someone writes "$0.15" in the JSX and the inputs move underneath it, so the
 *     page keeps rendering an answer that no longer follows from its own source costs;
 *  2. **an unverified cost rendered as a number** — CourtListener publishes membership prices but no
 *     commercial price, and a page that divides our price by a guessed commercial cost publishes a
 *     margin the source never stated.
 *
 * So the inputs live in `courts-pricing.json` with their status, and this module derives every figure.
 * `margin()` refuses to compute against an `unverified` cost and returns the status instead; the page
 * and the test both read that status rather than a number.
 *
 * **The unit is one document.** A lookup is a different product: PACER charges a search by the pages
 * generated, with no maximum, so it cannot be put in this table without its own measurement.
 */

export const RESEARCH_ID = inputs.researchId;
export const READ_ON = inputs.readOn;
export const UNIT = inputs.unit;
export const PRICE = inputs.price;
export const BENCHMARK = inputs.benchmark;
export const PACER = inputs.pacer;
export const COURT_LISTENER = inputs.courtListener;
export const LICENCE = inputs.licence;

export type CostStatus = "verified" | "unverified";

/** JSON imports widen a status string; an unknown value must read as unverified, never as verified. */
function asStatus(value: string): CostStatus {
  return value === "verified" ? "verified" : "unverified";
}

export interface SourceCost {
  key: string;
  label: string;
  detail: string;
  /** `null` when the source published no price; never a placeholder number. */
  usd: number | null;
  status: CostStatus;
}

/**
 * The three PACER cost states plus the alternative that cannot be priced.
 *
 * The waiver is a real state, not a trick: PACER waives the fee while a quarter's charges stay at or
 * below $30, so a low-volume run pays nothing. It is shown because hiding it would overstate the
 * source cost at the low end — and it is not a business plan, because the same clause that waives the
 * fee does not grant a right to resell (see `licence`).
 */
export const SOURCE_COSTS: SourceCost[] = [
  {
    key: "waiver",
    label: "Quarterly waiver",
    detail: "PACER: $30 or less in a quarter means fees are waived",
    usd: 0,
    status: asStatus(PACER.status),
  },
  {
    key: "one-page",
    label: "One page",
    detail: "PACER: $0.10 per page",
    usd: PACER.perPageUsd,
    status: asStatus(PACER.status),
  },
  {
    key: "document-cap",
    label: "Document at the cap",
    detail: "PACER: $3 maximum for a document",
    usd: PACER.documentCapUsd,
    status: asStatus(PACER.status),
  },
  {
    key: "courtlistener-commercial",
    label: "CourtListener commercial agreement",
    detail: "No commercial price is published",
    usd: null,
    status: "unverified",
  },
];

export interface PricePoint {
  cents: number;
  usd: number;
}

export const PRICE_POINTS: PricePoint[] = PRICE.pointsCents.map((cents) => ({
  cents,
  usd: cents / 100,
}));

export const PRICE_LOW_USD = PRICE.lowCents / 100;
export const PRICE_HIGH_USD = PRICE.highCents / 100;

export interface Margin {
  status: CostStatus;
  usd: number | null;
  /** Margin as a percentage of our price, not of the cost. */
  percent: number | null;
}

/**
 * `margin = price − cost`, or `unverified` when the cost has no published figure.
 *
 * The null is the point: an absent price is not zero, and a page that substitutes zero would show a
 * 100% margin on a cost nobody has read.
 */
export function margin(priceUsd: number, cost: SourceCost): Margin {
  if (cost.status !== "verified" || cost.usd === null) {
    return { status: "unverified", usd: null, percent: null };
  }
  const usd = priceUsd - cost.usd;
  return { status: "verified", usd, percent: (usd / priceUsd) * 100 };
}

export interface PriceRow extends PricePoint {
  atWaiver: Margin;
  atOnePage: Margin;
  atDocumentCap: Margin;
  breakEvenPages: number;
}

const cost = (key: string): SourceCost => {
  const found = SOURCE_COSTS.find((entry) => entry.key === key);
  if (!found) throw new Error(`courts-pricing: no source cost named ${key}`);
  return found;
};

/** How many pages our price can cover at PACER's per-page rate before the margin reaches zero. */
export function breakEvenPages(priceUsd: number): number {
  return priceUsd / PACER.perPageUsd;
}

/** The four price points, with the margin at each verified cost state. */
export const ROWS: PriceRow[] = PRICE_POINTS.map((point) => ({
  ...point,
  atWaiver: margin(point.usd, cost("waiver")),
  atOnePage: margin(point.usd, cost("one-page")),
  atDocumentCap: margin(point.usd, cost("document-cap")),
  breakEvenPages: breakEvenPages(point.usd),
}));

/** The three verified PACER states, named for the page's table headers. */
export const WAIVER_COST = cost("waiver");
export const ONE_PAGE_COST = cost("one-page");
export const DOCUMENT_CAP_COST = cost("document-cap");

/** The unverified alternative, kept out of the numeric table by construction. */
export const COURT_LISTENER_COMMERCIAL = cost("courtlistener-commercial");

export interface Differential {
  cheaperLowUsd: number;
  cheaperHighUsd: number;
  belowLowPercent: number;
  belowHighPercent: number;
}

/**
 * Docket Alarm's $4 is the benchmark, and the measure is the same one: one document.
 * The differential is therefore a subtraction, not a category comparison.
 */
export const DIFFERENTIAL: Differential = {
  cheaperLowUsd: BENCHMARK.priceUsd - PRICE_HIGH_USD,
  cheaperHighUsd: BENCHMARK.priceUsd - PRICE_LOW_USD,
  belowLowPercent: (1 - PRICE_HIGH_USD / BENCHMARK.priceUsd) * 100,
  belowHighPercent: (1 - PRICE_LOW_USD / BENCHMARK.priceUsd) * 100,
};

/** Two decimals, matching the cents-denominated band. */
export function usd(value: number, digits = 2): string {
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

/** A signed dollar delta, with a real minus sign so a loss cannot read as a price. */
export function signedUsd(value: number): string {
  return `${value < 0 ? "−" : "+"}${usd(Math.abs(value))}`;
}

/** `25¢` for the band, `$0.25` where a dollar figure is clearer. */
export function cents(centsValue: number): string {
  return `${centsValue}¢`;
}

export function percent(value: number, digits = 1): string {
  return `${Number(value.toFixed(digits))}%`;
}

/** A signed percentage, so a negative margin is visibly negative. */
export function signedPercent(value: number, digits = 1): string {
  return `${value < 0 ? "−" : "+"}${percent(Math.abs(value), digits)}`;
}

/** One margin cell: a number for a verified cost, the word for an unverified one. */
export function marginLabel(value: Margin): string {
  if (value.status !== "verified" || value.usd === null || value.percent === null) return "unverified";
  return `${signedUsd(value.usd)} (${signedPercent(value.percent)})`;
}
