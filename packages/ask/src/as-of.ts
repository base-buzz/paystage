/**
 * The one date PayStage asks for and publishes: `as_of`.
 *
 * R850 (2026-12-22) read the R799 freshness-field evidence (2,374 stored 402 challenges, 198 hosts
 * with a freshness-shaped field, 21 names in 8 concepts) and found three concepts that are not
 * interchangeable:
 *
 *   - `as_of`   the date the underlying data is true for — the only one that answers "is this current?"
 *   - `fetched` / `retrieved`  when the server fetched it; the buyer already knows when it called
 *   - `generated`  when the record or answer was produced (synthesis time), not the data's date
 *
 * So `as_of` is the one date in the contract, and `fetched`/`generated` stay **optional metadata**.
 * They never substitute: a payload that carries `fetched_at` alone has no date for our purposes,
 * because a fetch time says nothing about the currency of the data. This module is the single
 * implementation of that rule; the browser card, the headless API and the hosted provenance
 * extension all read it, and `scripts/check-as-of-convention.mjs` holds the copies in step.
 */

/** The one date field. Snake case is the wire form (the ask object and `paystage.provenance`). */
export const AS_OF_FIELD = "as_of";

/**
 * Metadata that may accompany `as_of` and must never stand in for it. Sorted, and matched
 * case-sensitively against the payload's own keys (a payload may use either case).
 */
export const AS_OF_METADATA_FIELDS = Object.freeze([
  "fetched_at",
  "fetchedAt",
  "generated_at",
  "generatedAt",
  "retrieved_at",
  "retrievedAt",
  "updated_at",
  "updatedAt",
]);

/**
 * ISO-8601: a calendar date, or a date-time with a zone. The same pattern the
 * `paystage.provenance` JSON Schema publishes for `as_of`.
 */
export const AS_OF_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/**
 * Parse an `as_of` value into its canonical form, or null when it is not a readable ISO-8601 date.
 *
 * A calendar date stays a calendar date (`2026-12-01`), because that is the granularity the data
 * has and expanding it to a midnight timestamp would invent a time. A date-time is normalised to
 * UTC ISO (`2026-12-01T00:00:00.000Z`) so two writers of the same instant compare equal.
 */
export function parseAsOf(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const text = value.trim();
  if (!AS_OF_PATTERN.test(text)) return null;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return null;
  return text.length === 10 ? text : new Date(ms).toISOString();
}

/** The calendar date (`YYYY-MM-DD`) of an `as_of` value, for display and ageing. Null when unreadable. */
export function asOfDate(value: unknown): string | null {
  const parsed = parseAsOf(value);
  return parsed === null ? null : parsed.slice(0, 10);
}

/** True only when the payload itself carries a readable `as_of`. Metadata does not count. */
export function hasAsOf(payload: unknown): boolean {
  return asOfOf(payload) !== null;
}

/**
 * The payload's `as_of` in canonical form, or null. Deliberately does **not** fall back to
 * `fetched_at`, `generated_at`, `retrieved_at`, `updated_at` or `at`: a payload with only one of
 * those has no date we can publish as the date the data is true for.
 */
export function asOfOf(payload: unknown): string | null {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
  return parseAsOf((payload as Record<string, unknown>)[AS_OF_FIELD]);
}

/**
 * The optional metadata dates a payload carries, verbatim and labelled by their own key. Callers
 * may show them beside `as_of` (as "fetched"/"generated") but must not use them as its value.
 */
export function metadataDates(payload: unknown): Record<string, string> {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return {};
  const record = payload as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const field of AS_OF_METADATA_FIELDS) {
    const value = record[field];
    if (typeof value === "string" && value.trim() !== "") out[field] = value.trim();
  }
  return out;
}

/**
 * A payload's date, for a reader that has a record and maybe a page clock.
 *
 * The order is the point: the record's `as_of` first, then the caller's own clock as a clearly
 * separate fallback for a page that has no record at all. Metadata dates are never in this chain.
 */
export function asOfOr(payload: unknown, fallback: string): string {
  return asOfOf(payload) ?? fallback;
}
