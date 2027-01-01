/**
 * Parser for Cook County, IL parcel and recorder source rows into the
 * RecordSeal raw record shape:
 *
 *   {
 *     schema, id, source_id, source_class, source_version, jurisdiction,
 *     entity_type, native_id, source_url, source_dataset_id, retrieved_at,
 *     raw_sha256, licence_record_id, content_type, storage_location,
 *     payload, promoted_at
 *   }
 *
 * Three input shapes are parsed from the same Socrata portal:
 *   - Assessor - Assessed Values (uzyt-m557): one raw record per PIN per
 *     tax year, entity_type "parcel".
 *   - Assessor - Parcel Addresses (3723-97qp): one raw record per PIN per
 *     year, entity_type "parcel_address". Owner and mailing name/address
 *     fields (mail_address_*, owner_address_*) are stripped before hashing
 *     and storing; only the situs property address is kept.
 *   - Recorder of Deeds bulk (4f2q-h3b7): one raw record per recorded
 *     document, entity_type "deed".
 *
 * `raw_sha256` is the SHA-256 of the key-sorted canonical JSON of `payload`.
 */

import { createHash } from "node:crypto";
import { normalisePin, normaliseText } from "./normalise.js";
import {
  DATASETS,
  JURISDICTION,
  LICENCE_RECORD_ID,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
} from "./source.js";

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const EXCLUDED_ADDRESS_FIELD_RE = /^(?:mail_address_|owner_address_)/i;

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
      "context.retrieved_at must be an ISO-8601 UTC date-time (e.g. 2026-12-30T14:19:47Z)",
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

function stripExcludedAddressFields(row) {
  const cleaned = {};
  for (const [key, value] of Object.entries(row)) {
    if (!EXCLUDED_ADDRESS_FIELD_RE.test(key)) cleaned[key] = value;
  }
  return cleaned;
}

function rowsFromInput(input, key, label) {
  if (Array.isArray(input)) {
    return { rows: input, retrievedAt: null, sourceVersion: null };
  }
  const object = requirePlainObject(input, `${label} input`);
  if (Array.isArray(object[key])) {
    return {
      rows: object[key],
      retrievedAt: object.retrieved_at ?? null,
      sourceVersion: object.source_version ?? null,
    };
  }
  if (Array.isArray(object.rows)) {
    return {
      rows: object.rows,
      retrievedAt: object.retrieved_at ?? null,
      sourceVersion: object.source_version ?? null,
    };
  }
  if (object.pin !== undefined || object.document_number !== undefined) {
    return {
      rows: [object],
      retrievedAt: object.retrieved_at ?? null,
      sourceVersion: object.source_version ?? null,
    };
  }
  throw new Error(
    `input must be an array of ${label} rows or an object with a ${key} array`,
  );
}

function baseRawRecord({
  context,
  retrievedAt,
  sourceVersion,
  entityType,
  nativeId,
  datasetId,
  sourceUrl,
  payload,
}) {
  const rawSha256 = sha256Hex(stableStringify(payload));
  return {
    schema: "recordseal.record.v1",
    id: `${SOURCE_ID}:${entityType === "deed" ? "deed" : entityType === "parcel_address" ? "address" : "assessor"}:${nativeId}`,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: sourceVersion,
    jurisdiction: context.jurisdiction ?? JURISDICTION,
    entity_type: entityType,
    native_id: nativeId,
    source_url: sourceUrl,
    source_dataset_id: datasetId,
    retrieved_at: retrievedAt,
    raw_sha256: rawSha256,
    licence_record_id: context.licence_record_id ?? LICENCE_RECORD_ID,
    content_type: "application/json",
    storage_location: context.storage_location ?? null,
    payload,
    promoted_at: context.promoted_at ?? null,
  };
}

function assessorSourceUrl(pin, year) {
  return `${DATASETS.assessed_values.url}?pin=${encodeURIComponent(pin)}&year=${encodeURIComponent(year)}`;
}

function addressSourceUrl(pin, year) {
  return `${DATASETS.parcel_addresses.url}?pin=${encodeURIComponent(pin)}&year=${encodeURIComponent(year)}`;
}

function recorderSourceUrl(documentNumber) {
  return `${DATASETS.recorder_bulk.url}?document_number=${encodeURIComponent(documentNumber)}`;
}

function requirePlainRow(row, label) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new Error(`${label} must be an object`);
  }
  return row;
}

/**
 * Parse one Assessor - Assessed Values row into a RecordSeal raw record.
 * `context.retrieved_at` is required.
 */
export function parseAssessorValue(row, context = {}) {
  const source = requirePlainRow(row, "assessor row");
  const pin = normalisePin(source.pin);
  if (pin === null) {
    throw new Error(
      `assessor row has missing or invalid 14-digit PIN ${JSON.stringify(source.pin)}`,
    );
  }
  const year = normaliseText(source.year);
  if (year === null || !/^\d{4}$/.test(year)) {
    throw new Error(
      `assessor row has missing or invalid year ${JSON.stringify(source.year)}`,
    );
  }
  const retrievedAt = requireRetrievedAt(context.retrieved_at);
  const nativeId = `${pin}:${year}`;
  return baseRawRecord({
    context,
    retrievedAt,
    sourceVersion: context.source_version ?? SOURCE_VERSION,
    entityType: "parcel",
    nativeId,
    datasetId: DATASETS.assessed_values.id,
    sourceUrl: context.source_url ?? assessorSourceUrl(pin, year),
    payload: { ...source },
  });
}

/** Parse an array / fixture slice of Assessor - Assessed Values rows. */
export function parseAssessorValues(input, context = {}) {
  const { rows, retrievedAt, sourceVersion } = rowsFromInput(
    input,
    "assessed_values",
    "assessor assessed values",
  );
  const resolvedRetrievedAt = requireRetrievedAt(
    context.retrieved_at ?? retrievedAt,
  );
  const resolvedVersion =
    context.source_version ?? sourceVersion ?? SOURCE_VERSION;
  return rows.map((row) =>
    parseAssessorValue(row, {
      ...context,
      retrieved_at: resolvedRetrievedAt,
      source_version: resolvedVersion,
    }),
  );
}

/**
 * Parse one Assessor - Parcel Addresses row into a RecordSeal raw record.
 * Owner/mailing name and address fields are stripped before hashing/storing.
 */
export function parseParcelAddress(row, context = {}) {
  const source = requirePlainRow(row, "parcel address row");
  const pin = normalisePin(source.pin);
  if (pin === null) {
    throw new Error(
      `parcel address row has missing or invalid 14-digit PIN ${JSON.stringify(source.pin)}`,
    );
  }
  const year = normaliseText(source.year);
  if (year === null || !/^\d{4}$/.test(year)) {
    throw new Error(
      `parcel address row has missing or invalid year ${JSON.stringify(source.year)}`,
    );
  }
  const retrievedAt = requireRetrievedAt(context.retrieved_at);
  const nativeId = `${pin}:${year}`;
  return baseRawRecord({
    context,
    retrievedAt,
    sourceVersion: context.source_version ?? SOURCE_VERSION,
    entityType: "parcel_address",
    nativeId,
    datasetId: DATASETS.parcel_addresses.id,
    sourceUrl: context.source_url ?? addressSourceUrl(pin, year),
    payload: stripExcludedAddressFields(source),
  });
}

/** Parse an array / fixture slice of Assessor - Parcel Addresses rows. */
export function parseParcelAddresses(input, context = {}) {
  const { rows, retrievedAt, sourceVersion } = rowsFromInput(
    input,
    "parcel_addresses",
    "assessor parcel addresses",
  );
  const resolvedRetrievedAt = requireRetrievedAt(
    context.retrieved_at ?? retrievedAt,
  );
  const resolvedVersion =
    context.source_version ?? sourceVersion ?? SOURCE_VERSION;
  return rows.map((row) =>
    parseParcelAddress(row, {
      ...context,
      retrieved_at: resolvedRetrievedAt,
      source_version: resolvedVersion,
    }),
  );
}

/**
 * Parse one Cook County Recorder of Deeds bulk row into a RecordSeal raw
 * record keyed by its document number.
 */
export function parseRecorderDocument(row, context = {}) {
  const source = requirePlainRow(row, "recorder row");
  const pin = normalisePin(source.pin);
  if (pin === null) {
    throw new Error(
      `recorder row has missing or invalid 14-digit PIN ${JSON.stringify(source.pin)}`,
    );
  }
  const documentNumber = normaliseText(source.document_number);
  if (documentNumber === null) {
    throw new Error(
      `recorder row has missing document_number ${JSON.stringify(source.document_number)}`,
    );
  }
  const retrievedAt = requireRetrievedAt(context.retrieved_at);
  const documentType = normaliseText(source.document_type);
  if (documentType === null) {
    throw new Error(
      `recorder row ${documentNumber} has missing document_type`,
    );
  }
  return baseRawRecord({
    context,
    retrievedAt,
    sourceVersion: context.source_version ?? SOURCE_VERSION,
    entityType: "deed",
    nativeId: documentNumber,
    datasetId: DATASETS.recorder_bulk.id,
    sourceUrl: context.source_url ?? recorderSourceUrl(documentNumber),
    payload: { ...source },
  });
}

/** Parse an array / fixture slice of Recorder of Deeds bulk rows. */
export function parseRecorderDocuments(input, context = {}) {
  const { rows, retrievedAt, sourceVersion } = rowsFromInput(
    input,
    "recorder_deeds",
    "recorder documents",
  );
  const resolvedRetrievedAt = requireRetrievedAt(
    context.retrieved_at ?? retrievedAt,
  );
  const resolvedVersion =
    context.source_version ?? sourceVersion ?? SOURCE_VERSION;
  return rows.map((row) =>
    parseRecorderDocument(row, {
      ...context,
      retrieved_at: resolvedRetrievedAt,
      source_version: resolvedVersion,
    }),
  );
}

/**
 * Parse a combined Cook County fixture bundle (assessed_values,
 * parcel_addresses, recorder_deeds) into all raw records.
 */
export function parseBundle(fixture, context = {}) {
  const object = requirePlainObject(fixture, "Cook County fixture");
  const hasAssessed = Array.isArray(object.assessed_values);
  const hasAddresses = Array.isArray(object.parcel_addresses);
  const hasRecorder = Array.isArray(object.recorder_deeds);
  if (!hasAssessed && !hasAddresses && !hasRecorder) {
    throw new Error(
      "fixture must contain at least one of assessed_values, parcel_addresses or recorder_deeds",
    );
  }
  const retrievedAt = requireRetrievedAt(
    context.retrieved_at ?? object.retrieved_at,
  );
  const ctx = { ...context, retrieved_at: retrievedAt };
  const records = [];
  if (hasAssessed) {
    records.push(...parseAssessorValues(object.assessed_values, ctx));
  }
  if (hasAddresses) {
    records.push(...parseParcelAddresses(object.parcel_addresses, ctx));
  }
  if (hasRecorder) {
    records.push(...parseRecorderDocuments(object.recorder_deeds, ctx));
  }
  return records;
}
