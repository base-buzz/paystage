/**
 * The one integer decoder for `public.events.amount_usdc` (#1106).
 *
 * `amount_usdc` is `numeric(18,6)` — USDC with six decimals. PostgREST decodes a `numeric` as a JSON
 * float when the column is selected as-is, and a float is the wrong type for money: `0.1 + 0.2` is not
 * `0.3`, and 41 transfers of `0.002` are not exactly `0.082` once they are doubles. So every reader
 * selects the column **as text** (`amount_usdc::text`, or the alias form
 * `amount_usdc:amount_usdc::text`), and this module turns that exact decimal string into an integer
 * number of micro-USDC with `BigInt`. A float never touches the value, so rounding is impossible by
 * construction.
 *
 * Pure and dependency-free on purpose: the server readers, the accrual, the board model and the
 * browser-side attribution table all import this same file, so there is one decoder and not four.
 *
 * The rules, kept from the accrual that first wrote them (#474):
 *
 *  - `null` / `undefined` / `""` means "not recorded" and returns `null` — never `0`, because zero is
 *    a measurement and "no amount" is not;
 *  - anything else must be a plain non-negative decimal with at most six fraction digits;
 *  - seven decimal places, a negative amount, or an exponent (`1e-7`) throws rather than rounds. A
 *    value the database cannot hold is a bug in the writer, and rounding it would hide the bug.
 */

/** Six decimal places, because `amount_usdc` is `numeric(18,6)`. */
export const MINOR_UNIT_SCALE = 6;
export const MINOR_UNITS_PER_USDC = 1_000_000n;

/**
 * A whole-USDC decimal string to integer micro-USDC.
 *
 * `null`/`undefined`/`""` means "not recorded" and returns null. Anything else must be a plain
 * non-negative decimal with at most six fraction digits. No float, no rounding, no exponent.
 */
export function decimalToMinor(value: unknown): bigint | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (text === "") return null;
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text);
  if (match === null) {
    throw new Error(`amount is not a non-negative decimal with at most 6 places: ${text}`);
  }
  const fraction = (match[2] ?? "").padEnd(MINOR_UNIT_SCALE, "0");
  return BigInt(match[1]) * MINOR_UNITS_PER_USDC + BigInt(fraction === "" ? "0" : fraction);
}

/**
 * Like `decimalToMinor`, but a malformed value is "not recorded" instead of an exception.
 *
 * Used where rows are validated in a loop and one bad row must be dropped, not take down the page:
 * a boundary reader reports what it could not read, it does not crash on it.
 */
export function decimalToMinorOrNull(value: unknown): bigint | null {
  try {
    return decimalToMinor(value);
  } catch {
    return null;
  }
}

/** Micro-USDC to a display string, still without floats. `82000n` -> `"0.082000"`. */
export function formatMinor(total: bigint | number): string {
  const value = typeof total === "bigint" ? total : BigInt(total);
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(MINOR_UNIT_SCALE + 1, "0");
  const whole = digits.slice(0, -MINOR_UNIT_SCALE);
  const fraction = digits.slice(-MINOR_UNIT_SCALE);
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

/** The exact sum of exact decimal strings, as micro-USDC. Used where a model sums rows it already parsed. */
export function sumMinor(values: Iterable<string | null | undefined>): bigint {
  let total = 0n;
  for (const value of values) {
    const minor = decimalToMinorOrNull(value);
    if (minor !== null) total += minor;
  }
  return total;
}

/** `a - b`, floored at zero, both exact decimal strings. The exact gap between two totals. */
export function nonNegativeDifference(a: string, b: string): bigint {
  const left = decimalToMinorOrNull(a) ?? 0n;
  const right = decimalToMinorOrNull(b) ?? 0n;
  return left > right ? left - right : 0n;
}

/** `$0.082000` — the exact decimal string with a unit sign, never a float formatter. */
export function formatUsdMinor(total: bigint): string {
  return `$${formatMinor(total)}`;
}
