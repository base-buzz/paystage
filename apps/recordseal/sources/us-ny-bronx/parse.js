/**
 * Parser for NYC Open Data ACRIS real-property rows into the RecordSeal raw
 * record shape (recordseal.raw_records / the resolve fixtures):
 *
 *   {
 *     id, source_id, source_class, source_version, native_id,
 *     source_url, retrieved_at, raw_sha256, licence_record_id,
 *     content_type, storage_location, payload, promoted_at
 *   }
 *
 * One RecordSeal raw record is one ACRIS document (`document_id`), with the
 * master row plus its legals, parties and remarks rows in `payload`.
 * `raw_sha256` is the SHA-256 of the canonical (key-sorted) JSON bytes of the
 * payload, so the same source rows always hash to the same value.
 */

import { createHash } from "node:crypto";
import {
  BOROUGH_CODE,
  BOROUGHS,
  DATASETS,
  LICENCE_RECORD_ID,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
} from "./source.js";

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

/** Map an ACRIS borough code or name to its numeric code ("1".."5"), or null. */
export function canonicalBorough(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().toLowerCase().replace(/[._-]+/g, " ");
  if (["1", "mn", "manhattan", "new york", "new york county"].includes(text)) return "1";
  if (["2", "bx", "bronx", "the bronx", "bronx county"].includes(text)) return "2";
  if (["3", "bk", "brooklyn", "kings", "kings county"].includes(text)) return "3";
  if (["4", "qn", "queens", "queens county"].includes(text)) return "4";
  if (["5", "si", "staten island", "richmond", "richmond county"].includes(text)) return "5";
  return null;
}

/**
 * The property borough of a document: the first legal row's borough when
 * legals exist, otherwise the master row's recorded borough.
 */
export function propertyBorough(master, legals = []) {
  for (const legal of legals) {
    const code = canonicalBorough(legal?.borough);
    if (code) return code;
  }
  return canonicalBorough(master?.recorded_borough);
}

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
}

function requireArray(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
}

function requireRetrievedAt(value) {
  if (typeof value !== "string" || !ISO_DATETIME_RE.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error("context.retrieved_at must be an ISO-8601 UTC date-time (e.g. 2026-12-30T06:40:26Z)");
  }
  return value;
}

/**
 * Parse one ACRIS document bundle into a RecordSeal raw record.
 *
 * `bundle` is `{ master, legals?, parties?, remarks? }`; `context` carries
 * `retrieved_at` (required), and optional `source_version`, `source_url`,
 * `licence_record_id`, `storage_location`.
 */
export function parseAcrisDocument(bundle, context = {}) {
  requireObject(bundle, "ACRIS document bundle");
  const { master, legals = [], parties = [], remarks = [] } = bundle;
  requireObject(master, "ACRIS master row");
  requireArray(legals, "ACRIS legals");
  requireArray(parties, "ACRIS parties");
  requireArray(remarks, "ACRIS remarks");

  const documentId = typeof master.document_id === "string" ? master.document_id.trim() : "";
  if (!documentId) throw new Error("ACRIS master row is missing document_id");
  if (typeof master.doc_type !== "string" || master.doc_type.trim() === "") {
    throw new Error(`ACRIS ${documentId}: missing doc_type`);
  }
  if (canonicalBorough(master.recorded_borough) === null) {
    throw new Error(`ACRIS ${documentId}: missing or unknown recorded_borough ${JSON.stringify(master.recorded_borough)}`);
  }
  if (!master.document_date) throw new Error(`ACRIS ${documentId}: missing document_date`);
  if (!master.recorded_datetime) throw new Error(`ACRIS ${documentId}: missing recorded_datetime`);

  const retrievedAt = requireRetrievedAt(context.retrieved_at);
  const payload = {
    master,
    legals: legals.map((row) => ({ ...row })),
    parties: parties.map((row) => ({ ...row })),
    remarks: remarks.map((row) => ({ ...row })),
  };
  const sourceVersion = context.source_version ?? SOURCE_VERSION;
  const sourceUrl =
    context.source_url ??
    `${DATASETS.master.url}?document_id=${encodeURIComponent(documentId)}`;

  return {
    id: `${SOURCE_ID}:${documentId}`,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: sourceVersion,
    native_id: documentId,
    source_url: sourceUrl,
    retrieved_at: retrievedAt,
    raw_sha256: sha256Hex(stableStringify(payload)),
    licence_record_id: context.licence_record_id ?? LICENCE_RECORD_ID,
    content_type: "application/json",
    storage_location: context.storage_location ?? null,
    payload,
    promoted_at: null,
  };
}

/**
 * Group ACRIS rows by document_id and parse each master document.
 *
 * `bundle` is `{ rows: { master, legals?, parties?, remarks? }, fetched_at }`
 * (the fixture shape) or `{ master, legals?, parties?, remarks?, fetched_at }`.
 *
 * By default only documents whose property borough is the Bronx ("2") are
 * returned; other-borough documents are listed in `skipped` with their
 * property borough. Pass `{ borough: null }` to include every borough.
 */
export function parseAcrisBundle(bundle, options = {}) {
  requireObject(bundle, "ACRIS bundle");
  const rows = bundle.rows ?? bundle;
  const masterRows = rows.master;
  requireArray(masterRows, "ACRIS master rows");
  const legals = rows.legals ?? [];
  const parties = rows.parties ?? [];
  const remarks = rows.remarks ?? [];
  requireArray(legals, "ACRIS legals rows");
  requireArray(parties, "ACRIS parties rows");
  requireArray(remarks, "ACRIS remarks rows");

  const groupByDocument = (list, label) => {
    const map = new Map();
    for (const row of list) {
      requireObject(row, `ACRIS ${label} row`);
      const id = typeof row.document_id === "string" ? row.document_id.trim() : "";
      if (!id) throw new Error(`ACRIS ${label} row is missing document_id`);
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(row);
    }
    return map;
  };
  const legalsById = groupByDocument(legals, "legals");
  const partiesById = groupByDocument(parties, "parties");
  const remarksById = groupByDocument(remarks, "remarks");

  const targetBorough = options.borough === undefined ? BOROUGH_CODE : options.borough;
  const targetCode = targetBorough === null ? null : canonicalBorough(targetBorough);
  if (targetBorough !== null && targetCode === null) {
    throw new Error(`unknown borough filter ${JSON.stringify(targetBorough)}`);
  }

  const context = {
    retrieved_at: bundle.fetched_at ?? options.retrieved_at,
    source_version: options.source_version,
    licence_record_id: options.licence_record_id,
    storage_location: options.storage_location,
  };

  const seen = new Set();
  const records = [];
  const skipped = [];
  for (const master of masterRows) {
    requireObject(master, "ACRIS master row");
    const documentId = typeof master.document_id === "string" ? master.document_id.trim() : "";
    if (!documentId) throw new Error("ACRIS master row is missing document_id");
    if (seen.has(documentId)) throw new Error(`ACRIS duplicate document_id ${documentId}`);
    seen.add(documentId);

    const docLegals = legalsById.get(documentId) ?? [];
    const docParties = partiesById.get(documentId) ?? [];
    const docRemarks = remarksById.get(documentId) ?? [];
    const borough = propertyBorough(master, docLegals);
    if (targetCode !== null && borough !== targetCode) {
      skipped.push({
        native_id: documentId,
        property_borough: borough,
        property_borough_name: borough ? BOROUGHS[borough]?.name ?? null : null,
        reason: `property borough ${borough ?? "unknown"} is not ${targetCode} (${BOROUGHS[targetCode]?.name ?? targetCode})`,
      });
      continue;
    }
    records.push(
      parseAcrisDocument(
        { master, legals: docLegals, parties: docParties, remarks: docRemarks },
        context,
      ),
    );
  }
  return { records, skipped };
}

/** Parse a JSON string in the fixture shape into RecordSeal raw records. */
export function parseAcrisJson(text, options = {}) {
  return parseAcrisBundle(JSON.parse(text), options);
}
