/**
 * The settled statement total, in integer micro-USDC (#1106).
 *
 * The lander strip and `GET /api/settled` used to sum `Number(row.amount_usdc)` in a `reduce`, which is
 * a float decode of a `numeric(18,6)` column — the same column the accrual reads as text and parses with
 * `decimalToMinor`. One column, two decoders: `0.002 × 41` is exactly `0.082` in integer micro-USDC and
 * `0.08199999999999999` in doubles, so the strip and the invoice could disagree about the same money.
 *
 * The route now selects `amount_usdc::text` and this module does the arithmetic with `BigInt`. It is pure
 * and separate from the route because Next.js route files may only export handlers and segment config —
 * and because the agreement test needs to call the same function the endpoint calls, not a copy of it.
 */

import { decimalToMinorOrNull, formatMinor } from "./minor-units";

/** One `events` row as the statement read selects it: `amount_usdc` is text, never a JSON number. */
export type SettledRow = {
  amount_usdc?: string | number | null;
  ts: string;
  source: string;
};

export type SettledTotals = {
  /** Rows read. */
  rows: number;
  /** Exact sum in micro-USDC. */
  totalMinor: bigint;
  /** The exact sum as a six-decimal USDC string — the value the endpoint ships and the strip renders. */
  totalUsdc: string;
  /** Rows that carry an amount. */
  priced: number;
  /** Rows written before amounts were recorded (#131). Counted, never summed as zero. */
  withoutAmount: number;
};

/**
 * Sum the amounts exactly.
 *
 * A row whose amount is missing is counted in `withoutAmount` and contributes nothing; a row whose amount
 * is present but unparseable is the same thing — it cannot contribute a number nobody can find, and the
 * count is what makes that visible. No rounding, no float, no `toFixed`.
 */
export function settledTotals(rows: readonly SettledRow[]): SettledTotals {
  let totalMinor = 0n;
  let priced = 0;
  for (const row of rows) {
    const minor = decimalToMinorOrNull(row.amount_usdc);
    if (minor === null) continue;
    priced += 1;
    totalMinor += minor;
  }
  return {
    rows: rows.length,
    totalMinor,
    totalUsdc: formatMinor(totalMinor),
    priced,
    withoutAmount: rows.length - priced,
  };
}
