/**
 * **A non-receivable payee is never income (#1788 / R725 / R674 / R676).**
 *
 * R725 found `api.cleave.fi` carrying `income7dUsd` of $562,703,952 on a payee of
 * `0x0000000000000000000000000000000000000000` — 99.8% of the 2026-12-20 raw host sum — so any
 * income total that sums the per-host field without dropping the non-receivable sinks publishes a
 * burn address as the market's income. The same two addresses `@paystage/preflight` refuses as
 * `NON_RECEIVABLE` and the deny-list manifest counts as `LISTS.nonReceivable` (#1709) are the set:
 * the zero address and the canonical burn sentinel. They are reused from the evaluator's list, not
 * re-invented here; `LISTS.nonReceivable.addresses` is the published count that list must match.
 *
 * Every income-total consumer uses this module: the band totals in `market-inflow.ts` filter rows
 * through `incomeExcludingNonReceivable`, and the payee-cluster record excludes the same set whole.
 * The helper returns both the included total and the excluded amount, so a surface can print the
 * exclusion beside the total instead of silently shrinking it.
 */
import { NON_RECEIVABLE } from "@paystage/preflight";

import { LISTS } from "@/lib/lists.generated";

/** The non-receivable sinks, lower-case: zero address and canonical burn sentinel. */
export const NON_RECEIVABLE_PAYEES: readonly string[] = Object.freeze(
  [...new Set(NON_RECEIVABLE.map((address) => address.trim().toLowerCase()))].sort(),
);

/**
 * The published deny-list count for the same set. If this drifts from `NON_RECEIVABLE.length`, the
 * helper is filtering against a different list than the one `/lists` publishes.
 */
export const NON_RECEIVABLE_LIST_COUNT = LISTS.nonReceivable.addresses;

/** The zero address is one of the two non-receivable sinks; named for the copy. */
export const ZERO_ADDRESS_PAYEE = "0x0000000000000000000000000000000000000000";

/** True for any address in the non-receivable set, in any case. */
export function isNonReceivablePayee(address: string | null | undefined): boolean {
  if (typeof address !== "string") return false;
  const value = address.trim().toLowerCase();
  return value !== "" && NON_RECEIVABLE_PAYEES.includes(value);
}

/** True when the zero address is one of the addresses in the set. */
export function isZeroAddressPayee(address: string | null | undefined): boolean {
  return typeof address === "string" && address.trim().toLowerCase() === ZERO_ADDRESS_PAYEE;
}

/** True when any address a host publishes is non-receivable. One sink is enough to drop the host. */
export function namesNonReceivablePayee(
  addresses: readonly (string | null | undefined)[] | null | undefined,
): boolean {
  return Array.isArray(addresses) && addresses.some(isNonReceivablePayee);
}

/** One income row: at least one payee address (primary or advertised set) and its USDC inflow. */
export interface NonReceivableIncomeRow {
  /** The host's primary payTo, when it has one. */
  payee?: string | null;
  /** Every advertised payee on the host (payTo plus accepts[]), lower-case or raw. */
  payees?: readonly (string | null | undefined)[] | null;
  /** The row's income in USD, in whatever unit the consumer already uses. */
  incomeUsd: number;
}

export interface NonReceivableIncomeExclusion<T extends NonReceivableIncomeRow> {
  rows: number;
  includedRows: T[];
  excludedRows: T[];
  /** Sum of every row's income, before any exclusion. */
  rawSumUsd: number;
  /** Sum of the included rows' income, under the consumer's own rule (host rows or per-payee values). */
  includedSumUsd: number;
  /** Sum of the excluded rows' income. */
  excludedSumUsd: number;
  /** `excludedSumUsd / rawSumUsd`, or null when the raw sum is not positive. */
  excludedShareOfRawSum: number | null;
  /** Sum of distinct income values among the included rows — the R726 per-payee de-duplication. */
  dedupedIncludedUsd: number;
  distinctIncludedValues: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
const round4 = (value: number): number => Math.round(value * 10000) / 10000;

/**
 * Split income rows into receivable and non-receivable, and total both sides.
 *
 * The classification is a payee rule, not a host rule: a host naming the zero address (or the burn
 * sentinel) in its primary `payTo` or any `accepts[].payTo` is excluded whole, exactly as
 * `scripts/lib/payee-clusters.mjs` and the market's no-address block do. Rows with no readable payee
 * at all are kept in `includedRows` — absence is not evidence of a sink — and callers that publish
 * a total must still state their no-payee population themselves.
 */
export function incomeExcludingNonReceivable<T extends NonReceivableIncomeRow>(
  rows: readonly T[],
): NonReceivableIncomeExclusion<T> {
  const includedRows: T[] = [];
  const excludedRows: T[] = [];
  let rawSumUsd = 0;
  let includedSumUsd = 0;
  let excludedSumUsd = 0;
  for (const row of rows) {
    const income = Number.isFinite(row.incomeUsd) ? row.incomeUsd : 0;
    rawSumUsd += income;
    const rowIsExcluded = namesNonReceivablePayee(row.payees) || isNonReceivablePayee(row.payee);
    if (rowIsExcluded) {
      excludedRows.push(row);
      excludedSumUsd += income;
    } else {
      includedRows.push(row);
      includedSumUsd += income;
    }
  }
  const values = new Set(includedRows.map((row) => (Number.isFinite(row.incomeUsd) ? row.incomeUsd : 0)));
  return {
    rows: rows.length,
    includedRows,
    excludedRows,
    rawSumUsd: round2(rawSumUsd),
    includedSumUsd: round2(includedSumUsd),
    excludedSumUsd: round2(excludedSumUsd),
    excludedShareOfRawSum: rawSumUsd > 0 ? round4(excludedSumUsd / rawSumUsd) : null,
    dedupedIncludedUsd: round2([...values].reduce((sum, value) => sum + value, 0)),
    distinctIncludedValues: values.size,
  };
}

/** `$562.7M`, `$563.7M`, `$705K` — the compact form the exclusion line uses. */
export function compactUsd(value: number): string {
  if (!Number.isFinite(value)) return "not measured";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** A whole-dollar figure: `$705,050`. */
export function wholeUsd(value: number): string {
  if (!Number.isFinite(value)) return "not measured";
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

export interface IncomeExclusionFigures {
  /** The included total the surface already prints. */
  totalUsd: number;
  excludedUsd: number;
  rawSumUsd: number;
  excludedShareOfRawSum: number | null;
  excludedHosts: readonly { host: string; payees: readonly (string | null | undefined)[] }[];
}

/**
 * The line that sits beside an income total: the included figure, the excluded amount, the hosts
 * that carried it and its share of the raw sum. Every number is an input; no figure is typed into
 * the copy.
 */
export function formatIncomeExclusion(figures: IncomeExclusionFigures): string {
  if (!(figures.excludedUsd > 0)) {
    return `income excl. non-receivable ${wholeUsd(figures.totalUsd)} · no non-receivable payee carried inflow in this capture`;
  }
  const names = figures.excludedHosts.map((row) => row.host).join(", ");
  const zero = figures.excludedHosts.some((row) => row.payees.some(isZeroAddressPayee));
  const share =
    figures.excludedShareOfRawSum === null
      ? "share not measured"
      : `${(figures.excludedShareOfRawSum * 100).toFixed(1)}% of the ${compactUsd(figures.rawSumUsd)} raw host sum`;
  return `income excl. non-receivable ${wholeUsd(figures.totalUsd)} · excluded ${compactUsd(figures.excludedUsd)} (${zero ? "zero address" : "non-receivable"}; ${names}; ${share})`;
}
