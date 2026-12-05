import inputs from "./unclaimed-pricing.json";

/**
 * The arithmetic behind `/unclaimed` (#699).
 *
 * The price band is a *decision*, and the page has to show its working or it is a number with a story attached. So the
 * inputs live in `unclaimed-pricing.json` with their status — verified statute, assumed recovery, assumed hit rate — and
 * every dollar figure is derived here at render time. Nothing derived is stored, because a stored derived number is the
 * one that quietly stops matching its own inputs.
 *
 * The unit of the whole page is **one query to one finder**: what it costs them, and what one answer is expected to be
 * worth to them. It is not a forecast of anyone's revenue and it is not advice to anyone.
 *
 * **A correction worth keeping.** The backlog row that asked for this page summarised the outcome as "$1.50–150" per query.
 * The arithmetic does not support the upper figure: 1–5% hits × 30% × $500–$2,000 is **$1.50–$30**, and $150 is the fee on a
 * single $500 recovery, i.e. the value at a 100% hit rate. The page publishes the computed range and the check recomputes it,
 * so the wrong number cannot come back by being copied into a sentence.
 */
export const PRICE = inputs.price;
export const FEE_CAP = inputs.feeCap;
export const RECOVERY = inputs.assumptions.recoveryUsd;
export const HIT_RATE = inputs.assumptions.hitRate;

export const priceLowUsd = PRICE.lowCents / 100;
export const priceHighUsd = PRICE.highCents / 100;

/** Two decimals, because the band is in cents and the derived values are in dollars. */
export function usd(value: number, digits = 2): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** The finder's own fee on one successful claim, at the statute's cap. Nothing here is ours. */
export function feeAtCapUsd(recoveryUsd: number): number {
  return (FEE_CAP.percent / 100) * recoveryUsd;
}

/**
 * What one query is worth to a finder before they make it: the cap applied to the recovery, weighted by the chance the
 * name is a hit. A miss is worth nothing to them, which is why the hit rate multiplies everything.
 */
export function expectedValuePerQueryUsd(hitRatePercent: number, recoveryUsd: number): number {
  return feeAtCapUsd(recoveryUsd) * (hitRatePercent / 100);
}

export interface Corner {
  hitRatePercent: number;
  recoveryUsd: number;
  feeAtCapUsd: number;
  expectedValueUsd: number;
  label: string;
}

/** The four corners of two ranges, so the reader can check the two the summary sentence uses. */
export const CORNERS: Corner[] = [
  { hitRatePercent: HIT_RATE.lowPercent, recoveryUsd: RECOVERY.low, label: "fewest hits, smallest recovery" },
  { hitRatePercent: HIT_RATE.lowPercent, recoveryUsd: RECOVERY.high, label: "fewest hits, largest recovery" },
  { hitRatePercent: HIT_RATE.highPercent, recoveryUsd: RECOVERY.low, label: "most hits, smallest recovery" },
  { hitRatePercent: HIT_RATE.highPercent, recoveryUsd: RECOVERY.high, label: "most hits, largest recovery" },
].map((corner) => ({
  ...corner,
  feeAtCapUsd: feeAtCapUsd(corner.recoveryUsd),
  expectedValueUsd: expectedValuePerQueryUsd(corner.hitRatePercent, corner.recoveryUsd),
}));

/** The two numbers the page actually leans on: the cheapest answer and the most expensive one. */
export const WORST_EV_USD = expectedValuePerQueryUsd(HIT_RATE.lowPercent, RECOVERY.low);
export const BEST_EV_USD = expectedValuePerQueryUsd(HIT_RATE.highPercent, RECOVERY.high);

/** How many times our price fits inside the expected value at each end. */
export const FLOOR_FITS_IN_WORST = WORST_EV_USD / priceLowUsd;
export const CEILING_FITS_IN_BEST = BEST_EV_USD / priceHighUsd;

/** Our ceiling as a share of the worst-corner expected value — the one comparison a seller should refuse. */
export const CEILING_SHARE_OF_WORST = priceHighUsd / WORST_EV_USD;

export interface Batch {
  names: number;
  lowUsd: number;
  highUsd: number;
}

/** What a batch costs at each end of the band. `names × cents ÷ 100`. */
export const BATCHES: Batch[] = [1_000, 10_000].map((names) => ({
  names,
  lowUsd: (names * PRICE.lowCents) / 100,
  highUsd: (names * PRICE.highCents) / 100,
}));

/** "one-sixth" is a number a reader can verify: 25 cents is a sixth of $1.50. */
export const CEILING_FRACTION_OF_WORST = `1/${Math.round(1 / CEILING_SHARE_OF_WORST)}`;
