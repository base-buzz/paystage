/**
 * `paystage.provenance` — PayStage's own convention for saying which dataset an answer was derived
 * from. x402 v1/v2 define no provenance field and none of the nine extension specs carries a
 * dataset source, version or as-of date (R780, measured 2026-12-21 against coinbase/x402 main
 * `26119fd9`), so this is NOT an x402 standard: it is a custom extension carried under
 * `PaymentRequired.extensions`, and x402scan/vAPI Call read only `bazaar` until they preserve
 * unknown keys (#1527, R501). The readable half therefore travels in the route `description` for
 * discoverers that strip unknown extensions.
 *
 * The payload shape is exactly `{ source, datasetVersion, as_of, snapshotId }`. The JSON Schema and
 * the two-track explanation live in `docs/specs/provenance-extension.md` and are served at
 * `https://paystage.xyz/specs/paystage-provenance-1.schema.json`.
 *
 * ## The one `as_of` format (#2022, R855)
 *
 * `as_of` is an **ISO-8601 date in UTC, `YYYY-MM-DD`** — the date the data is true for.
 * `normaliseAsOf()` accepts that date or an ISO-8601 datetime (`…T…Z` or `…T…+hh:mm`), converts
 * a datetime to its **UTC date**, and always names the raw shape it read (`rawShape`: `date`,
 * `iso-datetime-utc` or `iso-datetime-offset`) beside the normalised value. Anything else,
 * including the non-date values R855 found in the market (`rolling_probes`, `2024`) and Unix
 * seconds, is rejected (returns null). Only the `YYYY-MM-DD` value is ever published: a datetime
 * must be truncated before it reaches `as_of`.
 *
 * R855 (2026-12-25) measured the as-of field on **66 as-of hosts**: **58 usable dates**, of which
 * **32 ISO-8601 UTC datetimes** and **20 date-only `YYYY-MM-DD`** (the other date shapes were 2
 * offsets and 2 Unix seconds); 2 returned non-dates (`rolling_probes`, `2024`), 2 declared only a
 * schema and 6 returned no value that day. That is why one normalisation rule is published and why
 * the schema still accepts a datetime while published values are date-only.
 *
 * `INTEL402_SNAPSHOT_SHA256` is the sha256 of the committed snapshot bytes. It is a constant because
 * the Worker bundle cannot hash its own imported JSON at request time; `scripts/check-provenance-
 * extension.mjs` recomputes it from the file and fails when the snapshot is regenerated without
 * updating the id, so this literal cannot silently drift.
 */
import PROVENANCE_SCHEMA from "./paystage-provenance-1.schema.json";

export const PROVENANCE_EXTENSION_KEY = "paystage.provenance";

export const PROVENANCE_SCHEMA_URL = "https://paystage.xyz/specs/paystage-provenance-1.schema.json";

export const PROVENANCE_JSON_SCHEMA = PROVENANCE_SCHEMA as Record<string, unknown>;

export const INTEL402_SNAPSHOT_PATH = "apps/hosted/src/intel402-snapshot.generated.json";

export const INTEL402_SNAPSHOT_SHA256 =
  "4af8349e2eb3c0c6afcf15543f46e6626d6b14d44e6fefd14fb132bb37b8147f";

/** The published `as_of` format: an ISO-8601 calendar date in UTC, `YYYY-MM-DD`. */
export const AS_OF_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** The JSON Schema pattern source for `as_of` (a date, or a datetime the reader truncates to UTC). */
export const AS_OF_SCHEMA_PATTERN =
  "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2}))?$";

/**
 * What the normaliser read before it normalised: a calendar date, an ISO-8601 datetime in UTC
 * (`…Z`), or an ISO-8601 datetime with an offset (`…+hh:mm`). Named on every normalisation result
 * so a date that came from a datetime never loses its raw shape.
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
  /** The raw shape the value came from, so a truncated value always says what it was. */
  rawShape: AsOfRawShape;
  /** The input exactly as received (trimmed), before truncation. */
  raw: string;
}

const ISO_DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Classify a raw value's shape, or null when it is not an accepted date/datetime. */
export function asOfRawShape(value: unknown): AsOfRawShape | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (AS_OF_DATE_PATTERN.test(text)) return "date";
  if (!ISO_DATETIME_PATTERN.test(text)) return null;
  return text.endsWith("Z") ? "iso-datetime-utc" : "iso-datetime-offset";
}

/**
 * Read one raw `as_of` value and return its UTC date plus the raw shape it came from, or null
 * when it is not accepted.
 *
 * - `YYYY-MM-DD` stays as-is (`rawShape: "date"`); a non-existent calendar date is rejected.
 * - An ISO-8601 datetime (`2026-11-20T00:00:00.000Z`) is truncated to its UTC date
 *   (`2026-11-20`, `rawShape: "iso-datetime-utc"`).
 * - An ISO-8601 datetime with an offset (`2026-12-01T00:30:00+13:00`) is converted to the UTC
 *   instant first and then truncated to its UTC date (`2026-11-30`, `rawShape: "iso-datetime-offset"`).
 * - `rolling_probes`, `2024`, Unix seconds, prose and empty values are rejected (null).
 */
function isRealUtcDate(text: string): boolean {
  const ms = Date.parse(`${text}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === text;
}

export function normaliseAsOf(value: unknown): NormalisedAsOf | null {
  const rawShape = asOfRawShape(value);
  if (rawShape === null) return null;
  const raw = (value as string).trim();
  if (rawShape === "date") {
    if (!isRealUtcDate(raw)) return null;
    return { value: raw, rawShape, raw };
  }
  if (!isRealUtcDate(raw.slice(0, 10))) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return { value: new Date(ms).toISOString().slice(0, 10), rawShape, raw };
}

/** True only for a published `as_of`: a real `YYYY-MM-DD` UTC calendar date. */
export function isPublishedAsOf(value: unknown): boolean {
  return typeof value === "string" && AS_OF_DATE_PATTERN.test(value) && normaliseAsOf(value)?.rawShape === "date";
}

const INTEL402_DATASET_SLUG = "intel402-seller-snapshot";
const INTEL402_SNAPSHOT_SCHEMA = "intel402-seller-snapshot/v2";
const INTEL402_SNAPSHOT_AS_OF = "2026-12-01";

/**
 * The snapshot's own date, read through the one normaliser. `rawShape` is kept beside the
 * normalised value so the published field's provenance is explicit even when the input was a date.
 */
const INTEL402_AS_OF_READING = normaliseAsOf(INTEL402_SNAPSHOT_AS_OF);
if (INTEL402_AS_OF_READING === null) {
  throw new Error(`INTEL402_SNAPSHOT_AS_OF ${JSON.stringify(INTEL402_SNAPSHOT_AS_OF)} is not an ISO-8601 date`);
}
export const INTEL402_PROVENANCE_AS_OF = INTEL402_AS_OF_READING;

/** `slug@date#sha256:<64 hex>` — the same shape #669 gives every served record's snapshot_id. */
export const INTEL402_PROVENANCE = {
  source: INTEL402_SNAPSHOT_PATH,
  datasetVersion: INTEL402_SNAPSHOT_SCHEMA,
  as_of: INTEL402_AS_OF_READING.value,
  snapshotId: `${INTEL402_DATASET_SLUG}@${INTEL402_AS_OF_READING.value}#sha256:${INTEL402_SNAPSHOT_SHA256}`,
} as const;

/** The derived-data routes that must carry `paystage.provenance` (checked by scripts/check-provenance-extension.mjs). */
export const DERIVED_DATA_ROUTES = [
  "POST /v1/intel402/seller",
  "POST /v1/intel402/category",
  "POST /v1/intel402/cost",
] as const;

/** A readable provenance sentence for discoverers that display only the resource `description`. */
export function provenanceDescription(question: string): string {
  return `${question} Derived from PayStage intel402 snapshot (datasetVersion ${INTEL402_PROVENANCE.datasetVersion}, as_of ${INTEL402_PROVENANCE.as_of}); exact id in ${PROVENANCE_EXTENSION_KEY}.`;
}

/** Attach the four-field object under `extensions["paystage.provenance"]` beside the bazaar extension. */
export function withProvenance<T extends Record<string, unknown>>(
  extensions: T,
): T & { [PROVENANCE_EXTENSION_KEY]: typeof INTEL402_PROVENANCE } {
  return { ...extensions, [PROVENANCE_EXTENSION_KEY]: INTEL402_PROVENANCE };
}
