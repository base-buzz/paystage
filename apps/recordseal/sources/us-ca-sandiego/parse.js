/**
 * Parser for San Diego County ARCC Appraisal Map (Parcel Lines) ArcGIS rows
 * into the RecordSeal raw record shape:
 *
 *   {
 *     schema, id, source_id, source_class, source_version, jurisdiction,
 *     entity_type, native_id, source_url, source_dataset_id, retrieved_at,
 *     raw_sha256, licence_record_id, content_type, storage_location,
 *     payload, promoted_at
 *   }
 *
 * One raw record is one assessor parcel row keyed by its 10-digit APN.
 * `payload` is the raw ArcGIS `attributes` object unchanged; `raw_sha256` is
 * the SHA-256 of the key-sorted canonical JSON of that payload.
 *
 * Owner name / mailing-address fields (OWN_*, if present in an input row) are
 * stripped before hashing/storing so the module never carries them forward.
 */

import { createHash } from "node:crypto";
import { normaliseApn, normaliseText } from "./normalise.js";
import {
  DATASET,
  JURISDICTION,
  LICENCE_RECORD_ID,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
} from "./source.js";

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const OWNER_FIELD_RE = /^OWN_/;

export function stableStringify(value) {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(",")}}`;
}

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function requireRetrievedAt(value) {
  if (
    typeof value !== "string" ||
    !ISO_DATETIME_RE.test(value) ||
    Number.isNaN(Date.parse(value))
  ) {
    throw new Error(
      "context.retrieved_at must be an ISO-8601 UTC date-time (e.g. 2026-12-30T10:21:54Z)",
    );
  }
  return value;
}

function requirePlainObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value;
}

function attributesOf(featureOrAttributes) {
  const object = requirePlainObject(featureOrAttributes, "ArcGIS feature");
  return requirePlainObject(
    object.attributes ?? object,
    "ArcGIS feature attributes",
  );
}

function stripOwnerFields(attributes) {
  const cleaned = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (!OWNER_FIELD_RE.test(key)) cleaned[key] = value;
  }
  return cleaned;
}

function sourceQueryUrl(apn) {
  const where = encodeURIComponent(`APN='${apn}'`);
  return `${DATASET.query_url}?where=${where}&outFields=*&returnGeometry=false&f=json`;
}

/**
 * Parse one ArcGIS feature (or its attributes object) into a RecordSeal raw record.
 * `context.retrieved_at` is required.
 */
export function parseParcelFeature(featureOrAttributes, context = {}) {
  const attributes = attributesOf(featureOrAttributes);
  const rawApn = normaliseText(attributes.APN);
  const apn = normaliseApn(rawApn);
  if (apn === null) {
    throw new Error(
      `parcel row has missing or invalid APN ${JSON.stringify(attributes.APN)}`,
    );
  }

  const retrievedAt = requireRetrievedAt(context.retrieved_at);
  const payload = stripOwnerFields(attributes);
  const rawSha256 = sha256Hex(stableStringify(payload));
  const sourceVersion = context.source_version ?? SOURCE_VERSION;
  const sourceUrl = context.source_url ?? sourceQueryUrl(apn);

  return {
    schema: "recordseal.record.v1",
    id: `${SOURCE_ID}:${apn}`,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: sourceVersion,
    jurisdiction: context.jurisdiction ?? JURISDICTION,
    entity_type: "parcel",
    native_id: apn,
    source_url: sourceUrl,
    source_dataset_id: context.source_dataset_id ?? `${DATASET.service_name}#${DATASET.layer_id}`,
    retrieved_at: retrievedAt,
    raw_sha256: rawSha256,
    licence_record_id: context.licence_record_id ?? LICENCE_RECORD_ID,
    content_type: "application/json",
    storage_location: context.storage_location ?? null,
    payload,
    promoted_at: context.promoted_at ?? null,
  };
}

function rowsFromInput(input) {
  if (Array.isArray(input)) {
    return { rows: input, retrievedAt: null, sourceVersion: null };
  }
  const object = requirePlainObject(input, "parcel input");
  if (Array.isArray(object.features)) {
    return {
      rows: object.features,
      retrievedAt: object.retrieved_at ?? null,
      sourceVersion: object.source_version ?? null,
    };
  }
  if (object.attributes && typeof object.attributes === "object") {
    return {
      rows: [object],
      retrievedAt: object.retrieved_at ?? null,
      sourceVersion: object.source_version ?? null,
    };
  }
  if (object.APN !== undefined) {
    return {
      rows: [object],
      retrievedAt: object.retrieved_at ?? null,
      sourceVersion: object.source_version ?? null,
    };
  }
  throw new Error(
    "input must be an ArcGIS response/fixture with a features array, an array of features, or one feature/attributes object",
  );
}

/**
 * Parse an ArcGIS response, a committed fixture, an array of features, or one
 * feature/attributes object into RecordSeal raw records.
 */
export function parseParcelLines(input, context = {}) {
  const { rows, retrievedAt, sourceVersion } = rowsFromInput(input);
  const resolvedRetrievedAt = requireRetrievedAt(
    context.retrieved_at ?? retrievedAt,
  );
  const resolvedVersion =
    context.source_version ?? sourceVersion ?? SOURCE_VERSION;

  return rows.map((row) =>
    parseParcelFeature(row, {
      ...context,
      retrieved_at: resolvedRetrievedAt,
      source_version: resolvedVersion,
    }),
  );
}

export function extractAttributesFromFixture(fixture) {
  const { rows } = rowsFromInput(fixture);
  return rows.map((row) => stripOwnerFields(attributesOf(row)));
}
