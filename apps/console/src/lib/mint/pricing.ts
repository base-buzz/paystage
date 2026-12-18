/**
 * The price band mint402 recommends — derived, not invented.
 *
 * A seller asks "what do I charge?" and the honest answer is a number the market already advertises, with the
 * population and the read date attached. This module takes the committed advertised-price capture behind
 * `/price-index/advertised` (R122), keeps the Base/USDC x402 prices, and reports their p50 and p90. The recommended
 * single price is the median — the middle of what x402 sellers were already asking — and the page prints the band,
 * the sample size and the date so a reader can disagree with it.
 *
 * It reuses the existing pricing helpers (`usd`, `priceText`) and the existing capture reader, so there is no second
 * definition of "price" in this app.
 */
import { ADVERTISED_PRICES, advertisedPriceRows } from "@/lib/advertised-prices";
import { HOSTED_NETWORK, HOSTED_USDC } from "@/lib/hosted-endpoints";
import { asCount } from "@/lib/numeric";
import { priceText, usd } from "@/lib/price-comparison";

import { HISTORY_MULTIPLE, historyBasis, type MintKind } from "./kind";

export interface MintPrice {
  /** `current` (one value) or `history` (a series over time). */
  kind: MintKind;
  /** Recommended single price, in millionths of a USDC — exact, never re-derived from a float. */
  priceMicroUsd: number;
  lowUsd: number;
  highUsd: number;
  /** `$0.003–$0.02`, printed as one string. */
  text: string;
  sample: number;
  pair: string;
  readOn: string;
  /** The sentence that must travel with the number wherever it is rendered. */
  basis: string;
}

/** USDC has six decimals; the capture stores atomic units as strings. */
const ATOMIC_PER_USD = 1_000_000;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) throw new Error("percentile of an empty population");
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index];
}

/**
 * The committed capture's Base/USDC population, one price per endpoint.
 *
 * Multiple `accepts[]` entries on one probe are the same seller quoting the same endpoint, so the first match per URL
 * is kept. A row with no readable amount is dropped rather than counted as zero.
 */
export function baseUsdcAdvertisedPrices(): number[] {
  const seen = new Set<string>();
  const amounts: number[] = [];
  for (const row of advertisedPriceRows()) {
    if (row.status !== 402) continue;
    if (row.network !== HOSTED_NETWORK) continue;
    if ((row.asset ?? "").toLowerCase() !== HOSTED_USDC.toLowerCase()) continue;
    if (!row.maxAmountRequired || !/^\d+$/.test(row.maxAmountRequired)) continue;
    if (seen.has(row.url)) continue;
    const atomic = asCount(row.maxAmountRequired);
    if (atomic === null || atomic <= 0) continue;
    seen.add(row.url);
    amounts.push(atomic);
  }
  return amounts.sort((a, b) => a - b);
}

/**
 * The band. A population under five is refused at import time: one or two asks are an anecdote, not a price we can
 * defend, and the build should fail rather than print a confident-looking number from them.
 */
export function mintPrice(kind: MintKind = "current"): MintPrice {
  const amounts = baseUsdcAdvertisedPrices();
  if (amounts.length < 5) {
    throw new Error(`mint price band needs at least 5 advertised Base USDC prices; the capture has ${amounts.length}`);
  }
  const baseLowAtomic = percentile(amounts, 0.5);
  const baseHighAtomic = percentile(amounts, 0.9);
  const baseLowUsd = baseLowAtomic / ATOMIC_PER_USD;
  const baseHighUsd = baseHighAtomic / ATOMIC_PER_USD;
  const readOn = ADVERTISED_PRICES.capture.finishedAt.slice(0, 10);

  /**
   * A history listing defaults to 2.5× the comparable current price. The arithmetic is integer micro-dollars with
   * 5/2 (a half-micro remainder rounds to the nearest micro), never a float multiplication on a dollar string.
   */
  const scale = (atomic: number) => (kind === "history" ? Math.round((atomic * 5) / 2) : atomic);
  const lowAtomic = scale(baseLowAtomic);
  const highAtomic = scale(baseHighAtomic);
  const lowUsd = lowAtomic / ATOMIC_PER_USD;
  const highUsd = highAtomic / ATOMIC_PER_USD;

  const basis =
    kind === "history"
      ? historyBasis({
          currentBandText: priceText(baseLowUsd, baseHighUsd),
          baseSample: amounts.length,
          baseReadOn: readOn,
        })
      : `p50–p90 of ${amounts.length} Base USDC prices advertised by x402 sellers, read ${readOn}. ` +
        `The median ${usd(lowUsd)} is the recommended price; an advertised price is what a seller asked, not what a buyer paid.`;

  return {
    kind,
    priceMicroUsd: lowAtomic,
    lowUsd,
    highUsd,
    text: priceText(lowUsd, highUsd),
    sample: amounts.length,
    pair: "USDC on Base (eip155:8453)",
    readOn,
    basis,
  };
}
