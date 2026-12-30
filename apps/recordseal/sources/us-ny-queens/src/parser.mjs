// NYC Open Data / ACRIS parser for the Queens County (borough 4) RecordSeal source.
//
// ACRIS (Automated City Register Information System) publishes real-property
// documents as four linked Socrata datasets sharing `document_id`:
//   master  bnx9-e6tj  document details (borough, doc type, dates, amount)
//   legals  8h5j-fqxa  parcel details (borough, block, lot, street, unit)
//   parties 636b-3b5g  party names and addresses
//   remarks 9p4w-7npp  free-text document remarks
//
// This module reads the four JSON row sets, keeps the documents that are
// Queens records (recorded in borough 4 or with at least one Queens parcel),
// joins the rows by document_id and emits one raw RecordSeal record per
// document with the provenance fields the local graph expects.

import { createHash } from "node:crypto";

export const SOURCE_ID = "us-ny-queens-acris";
export const SOURCE_CLASS = "property";
export const SOURCE_VERSION = "us-ny-queens-acris@2026-12-30";
export const JURISDICTION = "US-NY-Queens";
export const JURISDICTION_NAME = "Queens County, New York";
export const FIPS = "36081";
export const BOROUGH_CODE = 4;
export const BOROUGH_NAME = "Queens";
export const DEFAULT_RETRIEVED_AT = "2026-12-30T00:00:00Z";
export const LICENCE_RECORD_ID = "us-ny-queens-acris-nyc-open-data-2026-12-30";

export const DATASET_IDS = Object.freeze({
  master: "bnx9-e6tj",
  legals: "8h5j-fqxa",
  parties: "636b-3b5g",
  remarks: "9p4w-7npp",
});

export const DATASET_URLS = Object.freeze({
  master: "https://data.cityofnewyork.us/resource/bnx9-e6tj.json",
  legals: "https://data.cityofnewyork.us/resource/8h5j-fqxa.json",
  parties: "https://data.cityofnewyork.us/resource/636b-3b5g.json",
  remarks: "https://data.cityofnewyork.us/resource/9p4w-7npp.json",
});

export class AcrisParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "AcrisParseError";
  }
}

/** Deterministic JSON: object keys sorted, array order preserved. */
export function canonicalise(value) {
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value !== null && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalise(value[key]);
    return out;
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalise(value));
}

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function asArray(value, name) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new AcrisParseError(`ACRIS ${name} rows must be an array`);
  return value;
}

function requireRowObject(row, dataset, index) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) {
    throw new AcrisParseError(`${dataset}[${index}]: row must be an object`);
  }
}

function requireDocumentId(row, dataset, index) {
  const id = row.document_id;
  if (typeof id !== "string" || id.trim() === "") {
    throw new AcrisParseError(`${dataset}[${index}]: missing or empty document_id`);
  }
  return id.trim();
}

function isBorough(value, borough) {
  if (value === undefined || value === null || value === "") return false;
  return Number(value) === Number(borough);
}

function groupByDocument(rows, dataset) {
  const map = new Map();
  rows.forEach((row, index) => {
    requireRowObject(row, dataset, index);
    const id = requireDocumentId(row, dataset, index);
    const list = map.get(id);
    if (list) list.push(row);
    else map.set(id, [row]);
  });
  return map;
}

function sortRows(rows) {
  return [...rows].sort((a, b) => {
    const ka = canonicalJson(a);
    const kb = canonicalJson(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

/**
 * Parse a bundle of ACRIS Socrata JSON rows into raw RecordSeal records.
 *
 * @param {{master?: object[], legals?: object[], parties?: object[], remarks?: object[]}} bundle
 * @param {object} [options]
 * @param {string} [options.retrievedAt] ISO UTC retrieval time stamped on every record
 * @param {string} [options.licenceRecordId] licence record id referenced by every record
 * @param {string} [options.sourceVersion] source version label
 * @param {string} [options.sourceId] source id override
 * @param {number} [options.borough] ACRIS borough code to select (default 4 = Queens)
 * @param {string} [options.sourceUrl] source URL stamped on every record
 */
export function parseAcrisBundle(bundle, options = {}) {
  if (bundle === null || typeof bundle !== "object" || Array.isArray(bundle)) {
    throw new AcrisParseError("ACRIS bundle must be an object with master/legals/parties/remarks arrays");
  }
  const sourceId = options.sourceId ?? SOURCE_ID;
  const sourceVersion = options.sourceVersion ?? SOURCE_VERSION;
  const retrievedAt = options.retrievedAt ?? DEFAULT_RETRIEVED_AT;
  const licenceRecordId = options.licenceRecordId ?? LICENCE_RECORD_ID;
  const borough = options.borough ?? BOROUGH_CODE;
  const sourceUrl = options.sourceUrl ?? DATASET_URLS.master;

  const masterRows = asArray(bundle.master, "master");
  const legalRows = asArray(bundle.legals, "legals");
  const partyRows = asArray(bundle.parties, "parties");
  const remarkRows = asArray(bundle.remarks, "remarks");

  const masterByDoc = new Map();
  masterRows.forEach((row, index) => {
    requireRowObject(row, "master", index);
    const id = requireDocumentId(row, "master", index);
    if (masterByDoc.has(id)) {
      throw new AcrisParseError(`master: duplicate document_id ${id}`);
    }
    masterByDoc.set(id, row);
  });

  const legalsByDoc = groupByDocument(legalRows, "legals");
  const partiesByDoc = groupByDocument(partyRows, "parties");
  const remarksByDoc = groupByDocument(remarkRows, "remarks");

  // A document belongs to Queens when it was recorded in borough 4 or when at
  // least one of its parcels is in borough 4. Cross-borough documents are kept
  // whole so a Queens parcel is not detached from its deed.
  const kept = new Set();
  for (const [id, master] of masterByDoc) {
    if (isBorough(master.recorded_borough, borough)) kept.add(id);
  }
  for (const [id, legals] of legalsByDoc) {
    if (legals.some((legal) => isBorough(legal.borough, borough))) kept.add(id);
  }

  const records = [...kept].sort().map((documentId) => {
    const master = masterByDoc.get(documentId) ?? null;
    const legals = sortRows(legalsByDoc.get(documentId) ?? []);
    const parties = sortRows(partiesByDoc.get(documentId) ?? []);
    const remarks = sortRows(remarksByDoc.get(documentId) ?? []);
    const payload = { master, legals, parties, remarks };
    return {
      id: `${sourceId}:${documentId}`,
      source_id: sourceId,
      source_class: SOURCE_CLASS,
      source_version: sourceVersion,
      native_id: documentId,
      source_url: sourceUrl,
      retrieved_at: retrievedAt,
      raw_sha256: sha256Hex(canonicalJson(payload)),
      licence_record_id: licenceRecordId,
      payload,
    };
  });

  return {
    source_id: sourceId,
    source_class: SOURCE_CLASS,
    source_version: sourceVersion,
    jurisdiction: JURISDICTION,
    jurisdiction_name: JURISDICTION_NAME,
    fips: FIPS,
    borough,
    dataset_ids: DATASET_IDS,
    retrieved_at: retrievedAt,
    licence_record_id: licenceRecordId,
    records,
  };
}
