/**
 * The one decoder for numeric columns at the query boundary.
 *
 * PostgREST does not guarantee a shape for a PostgreSQL numeric: `numeric(18,6)` can arrive as a JSON
 * number (which loses precision and must never reach money arithmetic), an integer can arrive as a
 * number, and a JSON fixture seam can carry either as a string. Every raw value is therefore decoded
 * here, once, and a value that cannot be read exactly comes back as `null` — **never `0` and never
 * `NaN`**, because both of those render as a measurement a reader would believe.
 *
 * The two decoders differ on purpose:
 *
 *  - `asAmount` reads money: a non-negative decimal, up to the column's own precision. `"0.012345"`
 *    is 0.012345; `"1,234.56"` is `null`, because a comma may be a decimal mark in one locale and a
 *    thousands separator in another, and guessing which would invent a figure.
 *  - `asCount` reads a count: a non-negative safe integer. `"42"` is 42; `"42.0"`, `"1,234"` and a
 *    value beyond `Number.MAX_SAFE_INTEGER` are `null`, because a count that lost a digit is not a
 *    count.
 *
 * No exponent notation, no whitespace inside the number and no leading `+`/`-`: canonical Postgres
 * text never produces them, so accepting them would only widen what a typo can pass as.
 */

/** The cell text a missing or unparseable value renders as. Never `0`, never an em dash. */
export const UNREADABLE = "unreadable";

const DECIMAL = /^\d+(?:\.\d+)?$/;
const INTEGER = /^\d+$/;

/** Decode a money column. `null` means unreadable; it is not a zero. */
export function asAmount(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "" || !DECIMAL.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Decode an integer count column. `null` means unreadable; it is not a zero. */
export function asCount(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "" || !INTEGER.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
