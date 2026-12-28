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
 *
 * ## The one format (#2022, R855)
 *
 * The published value is an **ISO-8601 date in UTC, `YYYY-MM-DD`** — the date the data is true for.
 * A datetime is accepted on input and truncated to its UTC date (`2026-11-20T00:00:00.000Z` ->
 * `2026-11-20`; an offset like `+13:00` converts to its UTC instant first). `normaliseAsOf()` names
 * the raw shape it read (`date`, `iso-datetime-utc`, `iso-datetime-offset`) beside the normalised
 * value, so a truncated date never loses what it came from. Non-dates (`rolling_probes`, `2024`,
 * Unix seconds) are rejected.
 *
 * R855 (2026-12-25) measured the as-of field on 66 as-of hosts: 58 usable dates, of which 32
 * datetimes and 20 dates written `YYYY-MM-DD`; 2 were non-dates (`rolling_probes`, `2024`), 2
 * declared only a schema and 6 returned no value that day.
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
 * The one published format (#2022, R855): an ISO-8601 date in UTC, `YYYY-MM-DD`.
 */
export const AS_OF_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Input pattern: a calendar date, or an ISO-8601 date-time with a zone. The same pattern the
 * `paystage.provenance` JSON Schema publishes for `as_of`. A date-time is accepted on input and
 * truncated to its UTC date before it is published.
 */
export const AS_OF_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/**
 * The shape a raw accepted value had before normalisation. Every normalised result names its
 * raw shape (#2022): a value truncated from a datetime never loses the fact that it was one.
 */
export type AsOfRawShape = "date" | "iso-datetime-utc" | "iso-datetime-offset";

export const AS_OF_RAW_SHAPES: readonly AsOfRawShape[] = Object.freeze([
  "date",
  "iso-datetime-utc",
  "iso-datetime-offset",
]);

export interface NormalisedAsOf {
  /** The value to publish: `YYYY-MM-DD`, always the UTC date. */
  value: string;
  /** The shape the raw value had: a date, a UTC datetime (`…Z`) or an offset datetime (`…+hh:mm`). */
  rawShape: AsOfRawShape;
  /** The raw input, trimmed, before truncation. */
  raw: string;
}

const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isRealUtcDate(text: string): boolean {
  const ms = Date.parse(`${text}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === text;
}

/**
 * Read one raw `as_of` value and return its UTC date plus the raw shape it came from, or null when
 * it is not accepted (#2022, R855):
 *
 *   - `2026-12-01` stays `2026-12-01`, `rawShape: "date"` (a non-existent calendar date is null);
 *   - `2026-11-20T00:00:00.000Z` truncates to `2026-11-20`, `rawShape: "iso-datetime-utc"`;
 *   - `2026-12-01T00:30:00+13:00` converts to the UTC instant first and truncates to `2026-11-30`,
 *     `rawShape: "iso-datetime-offset"`;
 *   - `rolling_probes`, `2024`, Unix seconds, prose and empty values are rejected (null).
 *
 * A datetime is always truncated to the UTC date; it is never published as a timestamp.
 */
export function normaliseAsOf(value: unknown): NormalisedAsOf | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (raw === "") return null;
  if (AS_OF_DATE_PATTERN.test(raw)) {
    if (!isRealUtcDate(raw)) return null;
    return { value: raw, rawShape: "date", raw };
  }
  if (!ISO_DATETIME_PATTERN.test(raw)) return null;
  if (!isRealUtcDate(raw.slice(0, 10))) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  const iso = new Date(ms).toISOString();
  return {
    value: iso.slice(0, 10),
    rawShape: raw.endsWith("Z") ? "iso-datetime-utc" : "iso-datetime-offset",
    raw,
  };
}

/**
 * Parse an `as_of` value into the one published format, or null when it is not a readable
 * ISO-8601 date or datetime. An accepted datetime is truncated to its UTC date (`YYYY-MM-DD`).
 */
export function parseAsOf(value: unknown): string | null {
  return normaliseAsOf(value)?.value ?? null;
}

/** The calendar date (`YYYY-MM-DD`) of an `as_of` value, for display and ageing. Null when unreadable. */
export function asOfDate(value: unknown): string | null {
  return parseAsOf(value);
}

/** True only when the payload itself carries a readable `as_of`. Metadata does not count. */
export function hasAsOf(payload: unknown): boolean {
  return asOfOf(payload) !== null;
}

/**
 * The payload's `as_of` in the published format, or null. Deliberately does **not** fall back to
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
