/**
 * The one place an admin number or timestamp becomes text.
 *
 * The dashboard's rule is that a figure never ships without its window, its `n` and an `as of`. That
 * rule is only enforceable if "as of" is rendered the same way everywhere, so it lives here and every
 * tab imports it. Times are **New Zealand time**, computed rather than hand-added, because the UTC
 * offset changes twice a year and a hand-added hour is silently wrong for a week either side.
 *
 * Nothing here reads the clock: the caller passes the timestamp it actually read.
 */

const NZ_TIME = new Intl.DateTimeFormat("en-NZ", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Pacific/Auckland",
  timeZoneName: "short",
});

/** `2026-12-13, 07:41 NZDT` — or `unknown` when the source did not state when it was read. */
export function formatNzt(iso: string | null | undefined): string {
  if (!iso) return "unknown";
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return "unknown";
  return NZ_TIME.format(at);
}

/** `2026-12-13` — a date with no time, for a source that only carries a day. */
export function formatDay(value: string | null | undefined): string {
  if (!value) return "unknown";
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return match ? match[1] : "unknown";
}

const COUNT = new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 0 });

export function formatInteger(value: number): string {
  return COUNT.format(value);
}

const USDC = new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 6 });

export function formatUsdc(value: number): string {
  return USDC.format(value);
}

/**
 * Spend is where null and zero are different facts, so they get different text.
 *
 *   - `null` is a row the ledger recorded without a price: **`— (unpriced)`**, never `$0.00`.
 *   - `0` is a call the provider quoted as free: **`$0.00`**.
 *   - a sub-cent amount keeps six places (`$0.000153`), because `$0.00` would erase a real bill.
 *
 * A missing value is treated as unknown, not as a cheap call. `undefined` is not `0`.
 */
export function formatSpendUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "— (unpriced)";
  if (value === 0) return "$0.00";
  return `$${value.toFixed(Math.abs(value) < 0.01 ? 6 : 2)}`;
}

/** A percentage from a fraction in [0,1]; the caller decides whether it has the denominator at all. */
export function formatPercent(fraction: number, digits = 1): string {
  return `${(fraction * 100).toFixed(digits)}%`;
}

/** `3 open · 2 closed` style bucket rows for `BarChart`. */
export interface Bucket {
  key: string;
  count: number;
}
