import inputs from "./unclaimed-fanout.json";
import { PRICE } from "./unclaimed-pricing";

/**
 * The fan-out cost model behind `/unclaimed` (#714).
 *
 * R68 measured three state portals at 4.9–6.3 s to usable and estimated about 10 s per state per name, which is 47 states
 * in 7.8 browser-minutes. This module turns that into dollars against a named hosting price, and it exists because the
 * two ways the resulting page can lie are both arithmetic:
 *
 *  1. **a provider price gets typed in as a per-minute number** — the quote is an hourly rate, so the per-minute figure
 *     has to be derived, and the derivation has to move when the quote does;
 *  2. **an unmeasured quantity becomes zero** — per-state variance and the blocked-state rate are not measured, and a
 *     `null` that is coerced to 0 produces a confident total for a quantity nobody measured. Every estimate therefore
 *     returns `null` with status `unverified` when an input is null, never a number.
 *
 * The 47-state total is always labelled `extrapolated`: the 10 s rate was measured on three portals, not forty-seven, and
 * applying it to the other forty-four is an assumption about their portals, not a measurement of them.
 */

export type EstimateStatus = "measured" | "extrapolated" | "unverified";

export interface FanOutEstimate {
  status: EstimateStatus;
  /** `null` when an input is unverified. Never 0 — zero would read as "measured to cost nothing". */
  browserMinutes: number | null;
  /** `null` when an input is unverified. */
  costUsd: number | null;
}

export interface HostingInput {
  usdPerHour: number;
  concurrentBrowserSessions: number;
}

function usable(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** One browser-minute costs the hourly price divided by 60 and by the number of browser slots the host runs at once. */
export function usdPerBrowserMinute(hosting: HostingInput = inputs.hosting): number | null {
  if (!usable(hosting.usdPerHour) || !usable(hosting.concurrentBrowserSessions)) return null;
  return hosting.usdPerHour / 60 / hosting.concurrentBrowserSessions;
}

/** A state count times a per-state duration. Both inputs must be positive finite numbers or the result is unknown. */
export function browserMinutesFor(stateCount: unknown, secondsPerState: unknown): number | null {
  if (!usable(stateCount) || !usable(secondsPerState)) return null;
  return (stateCount * secondsPerState) / 60;
}

/** The only place a dollar cost is produced. A null minute count or rate stays null; it does not become zero. */
export function costUsdFor(browserMinutes: number | null, usdPerMinute: number | null): number | null {
  if (browserMinutes === null || usdPerMinute === null) return null;
  if (!Number.isFinite(browserMinutes) || !Number.isFinite(usdPerMinute)) return null;
  return browserMinutes * usdPerMinute;
}

export interface EstimateInputs {
  stateCount: unknown;
  secondsPerState: unknown;
  hosting?: HostingInput;
  /** True when the per-state rate came from a different set of states than `stateCount`. */
  extrapolated: boolean;
}

export function fanOutEstimate({
  stateCount,
  secondsPerState,
  hosting = inputs.hosting,
  extrapolated,
}: EstimateInputs): FanOutEstimate {
  const browserMinutes = browserMinutesFor(stateCount, secondsPerState);
  const usdPerMinute = usdPerBrowserMinute(hosting);
  const costUsd = costUsdFor(browserMinutes, usdPerMinute);
  if (browserMinutes === null || costUsd === null) {
    return { status: "unverified", browserMinutes: null, costUsd: null };
  }
  return { status: extrapolated ? "extrapolated" : "measured", browserMinutes, costUsd };
}

export const SECONDS_PER_STATE: number | null = inputs.measurement.secondsPerStatePerName;
export const MEASURED_PORTALS = inputs.measurement.portals;
export const TOTAL_STATES: number = inputs.states.total;
export const TRANCHE_STATES: number = inputs.states.tranche;
export const VARIANCE = inputs.variance;
export const HOSTING = inputs.hosting;

export const USD_PER_BROWSER_MINUTE = usdPerBrowserMinute();

/** The measured rate on one state, then the two totals the page publishes. Both totals are extrapolations. */
export const PER_STATE: FanOutEstimate = fanOutEstimate({
  stateCount: 1,
  secondsPerState: SECONDS_PER_STATE,
  extrapolated: true,
});

export const TRANCHE: FanOutEstimate = fanOutEstimate({
  stateCount: TRANCHE_STATES,
  secondsPerState: SECONDS_PER_STATE,
  extrapolated: true,
});

export const TOTAL: FanOutEstimate = fanOutEstimate({
  stateCount: TOTAL_STATES,
  secondsPerState: SECONDS_PER_STATE,
  extrapolated: true,
});

/**
 * The same 47-state total at R68's planning rate ($0.01 per browser-minute, a $0.60/hour VM), kept so the page can show
 * what changed: the named quote is not the rate R68 assumed, and the difference is what the row asked to price.
 */
export const R68_USD_PER_BROWSER_MINUTE = 0.01;
export const TOTAL_AT_R68_RATE =
  TOTAL.browserMinutes === null ? null : TOTAL.browserMinutes * R68_USD_PER_BROWSER_MINUTE;
export const NAMED_RATE_IS_R68_TIMES =
  USD_PER_BROWSER_MINUTE === null ? null : R68_USD_PER_BROWSER_MINUTE / USD_PER_BROWSER_MINUTE;

/** What one fully used droplet answers in a month, at the 47-state rate — the capacity side of the same arithmetic. */
export const NAMES_PER_DROPLET_MONTH =
  TOTAL.costUsd === null ? null : inputs.hosting.usdPerMonth / TOTAL.costUsd;

/** The provider's per-start minimum. A droplet started and destroyed per name pays this, not the per-minute arithmetic. */
export const MINIMUM_CHARGE_USD = inputs.hosting.minimumChargeUsd;

/**
 * How slow a state would have to be before the 47-state hosting bill alone reached the top of the price band. This is the
 * one number that says whether hosting can kill the band: at the named price the answer is "a state would have to take
 * about eighteen minutes", which is a coverage question, not a price one.
 */
export const BREAK_EVEN_SECONDS_PER_STATE =
  USD_PER_BROWSER_MINUTE === null || !usable(PRICE.highCents)
    ? null
    : (PRICE.highCents / 100) / ((TOTAL_STATES * USD_PER_BROWSER_MINUTE) / 60);

/** The twelve states hold this share of the national population, used to say what the tranche covers. */
export const TRANCHES_POPULATION_SHARE =
  inputs.states.chosen.reduce((total, state) => total + state.population, 0) /
  inputs.states.populationSource.nationalPopulation;

export const CHOSEN_STATES = inputs.states.chosen;
export const POPULATION_SOURCE = inputs.states.populationSource;

/** Percentage of the band's ceiling and floor that the 47-state hosting bill consumes. */
function shareOfPrice(costUsd: number | null, cents: number): number | null {
  if (costUsd === null) return null;
  return (costUsd / (cents / 100)) * 100;
}

export const TOTAL_SHARE_OF_CEILING = shareOfPrice(TOTAL.costUsd, PRICE.highCents);
export const TOTAL_SHARE_OF_FLOOR = shareOfPrice(TOTAL.costUsd, PRICE.lowCents);
export const TRANCHE_SHARE_OF_CEILING = shareOfPrice(TRANCHE.costUsd, PRICE.highCents);

/** Five decimals, because a per-state cost is fractions of a cent and rounding it to cents turns it into a zero. */
export function usdFine(value: number | null): string {
  return value === null ? "unverified" : `$${value.toFixed(5)}`;
}

/** Cents with three decimals, for the same reason. */
export function centsFine(value: number | null): string {
  return value === null ? "unverified" : `${(value * 100).toFixed(3)}¢`;
}

export function minutes(value: number | null): string {
  return value === null ? "unverified" : value.toFixed(2);
}

export function seconds(value: number | null): string {
  return value === null ? "unverified" : Math.round(value).toLocaleString("en-US");
}

export function percent(value: number | null, digits = 2): string {
  return value === null ? "unverified" : `${value.toFixed(digits)}%`;
}

/** A ratio such as "33.6 times cheaper"; null stays unverified rather than printing 0.0. */
export function times(value: number | null, digits = 1): string {
  return value === null ? "unverified" : value.toFixed(digits);
}

export function count(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "unverified" : Math.round(value).toLocaleString("en-US");
}

export const FAN_OUT_ROWS = [
  { id: "state", label: "one state, one name", states: 1, estimate: PER_STATE },
  { id: "tranche", label: `the first tranche — ${TRANCHE_STATES} states, one name`, states: TRANCHE_STATES, estimate: TRANCHE },
  { id: "total", label: `all ${TOTAL_STATES} states, one name`, states: TOTAL_STATES, estimate: TOTAL },
] as const;
