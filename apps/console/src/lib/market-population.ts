/**
 * The corrected addressable denominator for the 402board market population (#1144 / R339).
 *
 * The numbers are imported from the generated record — never typed in a component — so a re-sweep
 * that writes a new sweep/re-probe file changes the published denominator after the generator runs,
 * and no hand edit can move it. `bin/check-market-population.mjs` re-derives the record and refuses
 * drift between the inputs, the generated JSON and this module's consumers.
 */
import generated from "@/lib/market-population.generated.json";

export interface MarketPopulation {
  schema: string;
  source: string;
  reprobeSource: string;
  sweep: {
    at: string | null;
    sourceTotal: number;
    fetched: number;
    complete: boolean;
    snapshot: string | null;
  };
  window: string;
  reprobeWindow: string | null;
  probed: number;
  answered402: number;
  withPayee: number;
  realPayee: number;
  /** 402 hosts whose challenge names a payee after the current path is re-swept with redirects followed. */
  addressable: number;
  never402: number;
  null402: number;
  zeroAddresses: string[];
  addressableBasis: {
    sweepWithPayee: number;
    reprobed: number;
    recoverable: number;
    stillWithoutPayee: number;
    noLonger402: number;
    breakdown: {
      addressPresentOnFirstPass?: number;
      redirectedOnFirstPass?: number;
      recoveredAfterRedirect?: number;
      recoveredFromErrorPage?: number;
    } | null;
  };
  caveat: string;
  definitions: Record<string, string>;
}

export const MARKET_POPULATION = generated as unknown as MarketPopulation;

/** The sweep's own window: every denominator is dated by the capture that measured it. */
export const MARKET_POPULATION_WINDOW = MARKET_POPULATION.window;

export function formatMarketCount(value: number): string {
  return value.toLocaleString("en-US");
}
