/**
 * The facilitator-cost block on `/price-index` (#1097).
 *
 * **Correction carried by this module:** the 30% is a share of the on-chain gas, not of the call price. A fee that
 * were 30% of a 2¢ call would be $0.006; the fetched model puts it near $0.0006, i.e. about 3% of the call. Every
 * figure the page renders is derived from the dated inputs in `facilitator-costs.generated.json`; nothing here is a
 * remembered spot price, and every scenario names the percentile and the multiplier it was computed at.
 *
 * The generator (`scripts/gen-facilitator-costs.mjs`) owns the fetches and the verbatim source assertion. This file
 * owns the arithmetic, so the margin table and the break-even line are a function of the inputs rather than typed
 * numbers that can drift from them.
 */
import generated from "@/lib/facilitator-costs.generated.json";
import { PROVIDER_RESOURCES } from "@/lib/provider-resources";

export interface FacilitatorCosts {
  schema: string;
  generatedAt: string;
  /** True only when the record was written from fixtures because the network was unavailable. */
  unverified: boolean;
  quote: {
    text: string;
    assertedSubstring: string;
    url: string;
    readOn: string;
    readAt: string;
  };
  scenarios: { derived: true; note: string; values: number[] };
  feeFormula: {
    url: string;
    readOn: string;
    gasMultiplier: number;
    freeSettlementsPerReceivingWallet: number;
    creditsPerUsd: number;
    creditUsd: number;
  };
  gas: {
    url: string;
    readOn: string;
    readAt: string;
    chain: string;
    chainId: number;
    spotWei: number;
    blocksSampled: number;
    percentile: number;
    p50Wei: number;
    p95Wei: number;
    oldestBlock: string;
  };
  ethUsd: { url: string; readOn: string; readAt: string; value: number };
  gasPerSettlement: {
    url: string;
    readOn: string;
    readAt: string;
    value: number;
    measuredGasUsed: number;
    sampleTxHash: string;
    basis: string;
  };
}

export const FACILITATOR_COSTS: FacilitatorCosts = generated as FacilitatorCosts;

/** The scenarios the break-even line and the margin table carry. They are model choices, recorded in the file. */
export const MULTIPLIERS: number[] = FACILITATOR_COSTS.scenarios.values;

/** 0.1¢ to 5¢ in 0.1¢ steps — the band where a per-settlement fee is material against the price. */
export const MARGIN_PRICES_USD: number[] = Array.from({ length: 50 }, (_, index) => (index + 1) / 1000);

export function percentileGasWei(doc: FacilitatorCosts, percentile: 50 | 95 = 50): number {
  if (percentile === 50) return doc.gas.p50Wei;
  if (percentile === 95) return doc.gas.p95Wei;
  throw new Error(`percentileGasWei: ${percentile} is not recorded`);
}

/** Gas cost in USD before the facilitator's 30%, at a named percentile. */
export function gasCostUsd(doc: FacilitatorCosts, percentile: 50 | 95 = 50): number {
  return (percentileGasWei(doc, percentile) * doc.gasPerSettlement.value * doc.ethUsd.value) / 1e18;
}

/**
 * The fee = gas × 1.3 × scenario multiplier, at a named percentile.
 *
 * The scenario multiplier is **on top of** the formula's 1.3: a `1×` scenario is the quoted fee, and `10×` is a gas
 * spike ten times that cost. Treating the scenario as a replacement for the 1.3 was the bug this signature prevents.
 */
export function feeUsd(
  doc: FacilitatorCosts,
  { percentile = 50, multiplier = 1 }: { percentile?: 50 | 95; multiplier?: number } = {},
): number {
  return gasCostUsd(doc, percentile) * doc.feeFormula.gasMultiplier * multiplier;
}

/** The break-even price is the fee: a call at this price leaves zero margin. */
export function breakEvenUsd(
  doc: FacilitatorCosts,
  options: { percentile?: 50 | 95; multiplier?: number } = {},
): number {
  return feeUsd(doc, options);
}

/** Positional wrappers so a page can state the fee at a tier without a percentile-named object key. */
export function feeUsdAt(doc: FacilitatorCosts, tier: 50 | 95, multiplier = 1): number {
  return feeUsd(doc, { percentile: tier, multiplier });
}

export function breakEvenUsdAt(doc: FacilitatorCosts, tier: 50 | 95, multiplier = 1): number {
  return breakEvenUsd(doc, { percentile: tier, multiplier });
}

/** The first 1,000 settlements per receiving wallet are free, worth $1 at $0.001 per credit. */
export function freeTierUsd(doc: FacilitatorCosts = FACILITATOR_COSTS): number {
  return doc.feeFormula.freeSettlementsPerReceivingWallet * doc.feeFormula.creditUsd;
}

export function marginUsd(priceUsd: number, fee: number): number {
  return priceUsd - fee;
}

export function marginPercent(priceUsd: number, fee: number): number {
  return ((priceUsd - fee) / priceUsd) * 100;
}

export interface MarginRow {
  priceUsd: number;
  feeOne: number;
  marginOne: number;
  marginTen: number;
  marginThirty: number;
  marginHundred: number;
}

/** One row per price from 0.1¢ to 5¢; margin = price − fee at each multiplier. */
export function marginTable(doc: FacilitatorCosts = FACILITATOR_COSTS): MarginRow[] {
  return MARGIN_PRICES_USD.map((priceUsd) => ({
    priceUsd,
    feeOne: feeUsd(doc, { percentile: 50, multiplier: 1 }),
    marginOne: marginUsd(priceUsd, feeUsd(doc, { percentile: 50, multiplier: 1 })),
    marginTen: marginUsd(priceUsd, feeUsd(doc, { percentile: 50, multiplier: 10 })),
    marginThirty: marginUsd(priceUsd, feeUsd(doc, { percentile: 50, multiplier: 30 })),
    marginHundred: marginUsd(priceUsd, feeUsd(doc, { percentile: 50, multiplier: 100 })),
  }));
}

/** Count and share of the committed priced-provider rows below a break-even line. */
export function providersBelowBreakEven(doc: FacilitatorCosts = FACILITATOR_COSTS) {
  const prices = PROVIDER_RESOURCES.providers.map((provider) => provider.priceUsd);
  const rows = MULTIPLIERS.map((multiplier) => {
    const threshold = breakEvenUsd(doc, { percentile: 50, multiplier });
    const below = prices.filter((price) => price < threshold).length;
    return { multiplier, threshold, below, total: prices.length, share: prices.length === 0 ? null : below / prices.length };
  });
  return { doc, prices, rows };
}

/** `$0.000624` — enough decimals to keep a sub-cent fee from rounding to zero, and no trailing zeros. */
export function usdAmount(value: number, digits = 6): string {
  const sign = value < 0 ? "-" : "";
  const fixed = Math.abs(value).toFixed(digits);
  return `${sign}$${fixed.replace(/0+$/, "").replace(/\.$/, "")}`;
}

/** `3.1%` with one decimal for a share of the call price. */
export function percentOne(value: number): string {
  return `${value.toFixed(1)}%`;
}
