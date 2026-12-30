// Broward County, FL — Broward Property Appraiser parcel tax roll parser for
// the RecordSeal source module.
//
// The source is the "Broward County Parcel Tax Roll" feature layer
// (QAlertBCPA_Parcel_TaxRoll, layer 3) published by the BCPA GIS Team through
// Broward County's public ArcGIS Online organisation. It carries one row per
// parcel with the BCPA folio, owner and mailing address, situs address, legal
// description, land-use and valuation fields, and up to five recorded sale
// entries per parcel (SALE_DATE_n, DEED_TYPE_n, STAMP_AMOUNT_n, BOOK_n,
// PAGE_n). BOOK_n/PAGE_n are the Broward Clerk Official Records book/page
// references for the recorded instrument.
//
// This module reads ArcGIS FeatureSet JSON (or a plain array of parcel
// attribute rows), keeps every parcel row with a non-empty FOLIO, hashes the
// raw payload deterministically, and emits one raw RecordSeal record per
// parcel with the provenance fields the local graph expects.

import { createHash } from "node:crypto";

export const SOURCE_ID = "us-fl-broward-bcpa";
export const SOURCE_CLASS = "property";
export const SOURCE_VERSION = "us-fl-broward-bcpa@2026-12-30";
export const JURISDICTION = "US-FL-Broward";
export const JURISDICTION_NAME = "Broward County, Florida";
export const FIPS = "12011";
export const DATASET_ID = "QAlertBCPA_Parcel_TaxRoll";
export const LAYER_ID = 3;
export const SERVICE_URL =
  "https://services.arcgis.com/JMAJrTsHNLrSsWf5/arcgis/rest/services/QAlertBCPA_Parcel_TaxRoll/FeatureServer";
export const SOURCE_URL = `${SERVICE_URL}/${LAYER_ID}`;
export const ITEM_URL =
  "https://www.arcgis.com/home/item.html?id=21bf4b9fd62f45d6a8df52bbaa1815f3";
export const CLERK_URL = "https://officialrecords.broward.org/";
export const DEFAULT_RETRIEVED_AT = "2026-12-30T18:40:00Z";
export const LICENCE_RECORD_ID = "us-fl-broward-bcpa-arcgis-2026-12-30";
export const MAX_SALES = 5;

export class BrowardParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "BrowardParseError";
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

function requireRowObject(row, index) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) {
    throw new BrowardParseError(`parcel[${index}]: row must be an object`);
  }
}

function extractRows(bundle) {
  if (Array.isArray(bundle)) return bundle;
  if (bundle === null || typeof bundle !== "object") {
    throw new BrowardParseError(
      "Broward bundle must be an ArcGIS FeatureSet with features[] or an array of parcel attribute rows",
    );
  }
  if (Array.isArray(bundle.features)) {
    return bundle.features.map((feature, index) => {
      if (
        feature === null ||
        typeof feature !== "object" ||
        Array.isArray(feature) ||
        feature.attributes === null ||
        typeof feature.attributes !== "object" ||
        Array.isArray(feature.attributes)
      ) {
        throw new BrowardParseError(`features[${index}]: feature must carry an attributes object`);
      }
      return feature.attributes;
    });
  }
  if (Array.isArray(bundle.parcels)) return bundle.parcels;
  throw new BrowardParseError(
    "Broward bundle must be an ArcGIS FeatureSet with features[] or an array of parcel attribute rows",
  );
}

function requireFolio(row, index) {
  for (const key of ["FOLIO", "FOLIO_NUMBER", "PARCELNO"]) {
    const value = row[key];
    if (value !== undefined && value !== null) {
      const text = String(value).trim();
      if (text !== "") return text;
    }
  }
  throw new BrowardParseError(`parcel[${index}]: missing or empty FOLIO`);
}

/**
 * Parse Broward parcel tax roll rows (ArcGIS FeatureSet or attribute array)
 * into raw RecordSeal records.
 *
 * @param {{features?: {attributes: object}[], parcels?: object[]}|object[]} bundle
 * @param {object} [options]
 * @param {string} [options.retrievedAt] ISO UTC retrieval time stamped on every record
 * @param {string} [options.licenceRecordId] licence record id referenced by every record
 * @param {string} [options.sourceVersion] source version label
 * @param {string} [options.sourceId] source id override
 * @param {string} [options.sourceUrl] source URL stamped on every record
 * @param {string} [options.datasetId] layer/dataset name stamped on every record
 * @param {number} [options.layerId] ArcGIS layer id stamped on every record
 */
export function parseBrowardParcels(bundle, options = {}) {
  const sourceId = options.sourceId ?? SOURCE_ID;
  const sourceVersion = options.sourceVersion ?? SOURCE_VERSION;
  const retrievedAt = options.retrievedAt ?? DEFAULT_RETRIEVED_AT;
  const licenceRecordId = options.licenceRecordId ?? LICENCE_RECORD_ID;
  const sourceUrl = options.sourceUrl ?? SOURCE_URL;
  const datasetId = options.datasetId ?? DATASET_ID;
  const layerId = options.layerId ?? LAYER_ID;

  const rows = extractRows(bundle);
  const byFolio = new Map();
  rows.forEach((row, index) => {
    requireRowObject(row, index);
    const folio = requireFolio(row, index);
    if (byFolio.has(folio)) {
      throw new BrowardParseError(`parcel: duplicate FOLIO ${folio}`);
    }
    byFolio.set(folio, row);
  });

  const records = [...byFolio.keys()].sort().map((folio) => {
    const row = byFolio.get(folio);
    const payload = { parcel: row };
    return {
      id: `${sourceId}:${folio}`,
      source_id: sourceId,
      source_class: SOURCE_CLASS,
      source_version: sourceVersion,
      native_id: folio,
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
    dataset_id: datasetId,
    layer_id: layerId,
    retrieved_at: retrievedAt,
    licence_record_id: licenceRecordId,
    records,
  };
}
