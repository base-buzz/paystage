// Parser for the Richmond County (Staten Island) RecordSeal source module.
//
// Inputs are NYC Open Data Socrata resources:
//   * ACRIS - Real Property Master  (bnx9-e6tj)  deed / document header
//   * ACRIS - Real Property Legals  (8h5j-fqxa)  parcel links per document
//   * ACRIS - Real Property Parties (636b-3b5g)  grantor/grantee names + addresses
//   * PLUTO                         (64uk-42ks)  parcel attributes
//
// Each input may be a JSON array (as returned by the Socrata resource API) or a
// CSV string (as returned by the resource `.csv` endpoint). The parser returns
// RecordSeal records in the raw_records-compatible shape plus a `normalised`
// object produced by normaliser.mjs. No network or database access happens here.
//
// Richmond County is ACRIS borough code 5 (PLUTO borough "SI", county FIPS
// 36085). ACRIS Real Property Master rows do not carry recorded_borough=5
// (0 rows citywide on 2026-12-30); Staten Island legal rows attach to documents
// recorded under boroughs 1-3, so the module selects on Legals.borough="5".

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BOROUGH_CODES,
  normaliseAddress,
  normaliseAmount,
  normaliseBbl,
  normaliseBblParts,
  normaliseBoroughCode,
  normaliseDate,
  normaliseDocType,
  normaliseDocumentId,
  normaliseNumber,
  normalisePartyName,
  normalisePartyType,
  normalisePercent,
  normaliseTextOrNull,
  normaliseZip,
  upperText,
} from "./normaliser.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const RECORD_SCHEMA = "recordseal.record.v1";
export const RICHMOND_BOROUGH_CODE = "5";
export const RICHMOND_FIPS = "36085";

export function loadSourceConfig() {
  return JSON.parse(readFileSync(join(HERE, "source.json"), "utf8"));
}

/** Stable JSON serialisation (sorted object keys) used for raw_sha256. */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

export function sha256Hex(value) {
  const bytes = typeof value === "string" ? Buffer.from(value, "utf8") : value;
  return createHash("sha256").update(bytes).digest("hex");
}

export function hashRaw(value) {
  return sha256Hex(canonicalJson(value));
}

/** RFC-4180-style CSV parser (quoted fields, doubled quotes, CRLF, BOM). */
export function parseCsv(text) {
  const input = String(text).replace(/^\ufeff/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const nonEmpty = rows.filter((r) => r.some((v) => v !== ""));
  if (nonEmpty.length === 0) return [];
  const header = nonEmpty[0].map((h) => h.trim());
  if (header.some((h) => h === "")) throw new Error("CSV header has an empty column name");
  if (new Set(header).size !== header.length) throw new Error("CSV header has duplicate column names");
  return nonEmpty.slice(1).map((values, idx) => {
    if (values.length !== header.length) {
      throw new Error(`CSV row ${idx + 2} has ${values.length} columns, header has ${header.length}`);
    }
    return Object.fromEntries(header.map((key, i) => [key, values[i]]));
  });
}

/** Accept a JSON array, a parsed array, or CSV text. */
export function toRows(input, label = "input") {
  if (Array.isArray(input)) return input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed === "") return [];
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.data)) return parsed.data;
      throw new Error(`${label}: JSON input is not an array`);
    }
    return parseCsv(input);
  }
  throw new Error(`${label}: expected an array, JSON text or CSV text`);
}

function normaliseParcelFields({ borough, block, lot, bbl, address, zipcode, ownerName }) {
  const parts = bbl
    ? (() => {
        const clean = normaliseBbl(bbl);
        if (!clean) return { bbl: null, borough: normaliseBoroughCode(borough), block: null, lot: null };
        return {
          bbl: clean,
          borough: clean[0],
          block: clean.slice(1, 6),
          lot: clean.slice(6, 10),
        };
      })()
    : normaliseBblParts(borough, block, lot);
  const addr = normaliseAddress({
    line1: address,
    city: parts.borough ? BOROUGH_CODES[parts.borough] : undefined,
    state: "NY",
    zip: zipcode,
  });
  const owner = ownerName ? normalisePartyName(ownerName) : null;
  return {
    bbl: parts.bbl,
    bbl_parts: { borough: parts.borough, block: parts.block, lot: parts.lot },
    borough_code: parts.borough,
    borough_name: parts.borough ? BOROUGH_CODES[parts.borough] ?? null : null,
    county_fips: parts.borough === RICHMOND_BOROUGH_CODE ? RICHMOND_FIPS : null,
    block: parts.block,
    lot: parts.lot,
    address: addr.formatted || null,
    address_normalised: addr.normalised || null,
    postal_code: addr.postal_code,
    owner,
  };
}

function normaliseLegalRow(row) {
  const parts = normaliseBblParts(row.borough, row.block, row.lot);
  const rawNumber = normaliseTextOrNull(row.street_number);
  const streetNumber =
    rawNumber && /^(N\/A|NA|NONE|UNKNOWN)$/i.test(rawNumber) ? null : rawNumber;
  const streetName = normaliseTextOrNull(row.street_name);
  const street = normaliseAddress({
    line1: [streetNumber, streetName].filter(Boolean).join(" "),
  });
  return {
    document_id: normaliseDocumentId(row.document_id),
    record_type: normaliseTextOrNull(row.record_type),
    borough_code: parts.borough,
    borough_name: parts.borough ? BOROUGH_CODES[parts.borough] ?? null : null,
    block: parts.block,
    lot: parts.lot,
    bbl: parts.bbl,
    property_type: normaliseTextOrNull(row.property_type),
    street_number: streetNumber,
    street_name: streetName,
    unit: normaliseTextOrNull(row.unit),
    address: street.formatted || null,
    address_normalised: street.normalised || null,
    easement: normaliseTextOrNull(row.easement),
    partial_lot: normaliseTextOrNull(row.partial_lot),
    air_rights: normaliseTextOrNull(row.air_rights),
    subterranean_rights: normaliseTextOrNull(row.subterranean_rights),
    good_through_date: normaliseDate(row.good_through_date),
  };
}

function normalisePartyRow(row) {
  const name = normalisePartyName(row.name);
  const type = normalisePartyType(row.party_type);
  const address = normaliseAddress({
    line1: row.address_1,
    line2: row.address_2,
    city: row.city,
    state: row.state,
    zip: row.zip,
    country: row.country,
  });
  return {
    document_id: normaliseDocumentId(row.document_id),
    party_type_code: type.code,
    party_role: type.role,
    name: name.canonical_name,
    normalised_name: name.normalised_name,
    is_organisation: name.is_organisation,
    address,
    good_through_date: normaliseDate(row.good_through_date),
  };
}

function normalisePlutoRow(row) {
  const parcel = normaliseParcelFields({
    borough: row.borough ?? row.borocode,
    block: row.block,
    lot: row.lot,
    bbl: row.bbl,
    address: row.address,
    zipcode: row.zipcode,
    ownerName: row.ownername,
  });
  return {
    ...parcel,
    pluto_version: normaliseTextOrNull(row.version),
    land_use: normaliseTextOrNull(row.landuse),
    building_class: normaliseTextOrNull(row.bldgclass),
    zoning_district_1: normaliseTextOrNull(row.zonedist1),
    year_built: normaliseNumber(row.yearbuilt),
    lot_area_sqft: normaliseNumber(row.lotarea),
    building_area_sqft: normaliseNumber(row.bldgarea),
    units_residential: normaliseNumber(row.unitsres),
    units_total: normaliseNumber(row.unitstotal),
    assessed_land_usd: normaliseAmount(row.assessland),
    assessed_total_usd: normaliseAmount(row.assesstot),
    tax_exempt_total_usd: normaliseAmount(row.exempttot),
    latitude: normaliseNumber(row.latitude),
    longitude: normaliseNumber(row.longitude),
  };
}

function normaliseMasterRow(row, richmondLegals, allLegals, partyRows) {
  const docType = normaliseDocType(row.doc_type);
  const recordedBorough = normaliseBoroughCode(row.recorded_borough);
  const parcels = richmondLegals.map(normaliseLegalRow);
  const allParcels = allLegals.map(normaliseLegalRow);
  const parties = partyRows.map(normalisePartyRow);
  const grantors = parties.filter((p) => p.party_role === "grantor");
  const grantees = parties.filter((p) => p.party_role === "grantee");
  const propertyAddresses = [...new Set(parcels.map((p) => p.address).filter(Boolean))];
  return {
    document_id: normaliseDocumentId(row.document_id),
    crfn: normaliseTextOrNull(row.crfn),
    record_type: normaliseTextOrNull(row.record_type),
    doc_type_code: docType.code,
    doc_type: docType.label,
    recorded_borough_code: recordedBorough,
    recorded_borough_name: recordedBorough ? BOROUGH_CODES[recordedBorough] ?? null : null,
    property_borough_codes: [...new Set(allParcels.map((p) => p.borough_code).filter(Boolean))],
    property_borough_names: [...new Set(allParcels.map((p) => p.borough_name).filter(Boolean))],
    document_date: normaliseDate(row.document_date),
    recorded_date: normaliseDate(row.recorded_datetime),
    modified_date: normaliseDate(row.modified_date),
    good_through_date: normaliseDate(row.good_through_date),
    document_amount_usd: normaliseAmount(row.document_amt),
    percent_transferred: normalisePercent(row.percent_trans),
    reel: {
      year: normaliseTextOrNull(row.reel_yr),
      number: normaliseTextOrNull(row.reel_nbr),
      page: normaliseTextOrNull(row.reel_pg),
    },
    parcels,
    all_parcels: allParcels,
    property_addresses: propertyAddresses,
    parties,
    grantors: grantors.map((p) => p.name),
    grantees: grantees.map((p) => p.name),
    owners: [...new Set([...grantors, ...grantees].map((p) => p.name).filter(Boolean))],
    all_legal_rows: allLegals.length,
    richmond_legal_rows: richmondLegals.length,
  };
}

/**
 * Parse the Richmond County bundle into RecordSeal records.
 *
 * @param {object} input
 * @param {Array|string} input.master  ACRIS Real Property Master rows (JSON/CSV)
 * @param {Array|string} input.legals  ACRIS Real Property Legals rows
 * @param {Array|string} input.parties ACRIS Real Property Parties rows
 * @param {Array|string} input.pluto   PLUTO parcel rows
 * @param {object} [options]
 * @param {string} [options.retrievedAt] ISO-8601 UTC retrieval time
 * @param {string} [options.sourceVersion]
 * @param {string|null} [options.licenceRecordId]
 * @param {string} [options.storageLocation]
 */
export function parseRichmondCounty(input, options = {}) {
  const config = options.config ?? loadSourceConfig();
  const retrievedAt = options.retrievedAt ?? config.retrieved_at;
  const sourceVersion = options.sourceVersion ?? config.source_version;
  const licenceRecordId = "licenceRecordId" in options ? options.licenceRecordId : config.licence_record_id;
  const storageLocation = options.storageLocation ?? null;
  const sourceUrl = options.sourceUrl ?? config.datasets.master.url;

  const bundle = input && typeof input === "object" && !Array.isArray(input) && input.rows ? input.rows : input;
  const masterRows = toRows(bundle.master, "master");
  const legalRows = toRows(bundle.legals, "legals");
  const partyRows = toRows(bundle.parties, "parties");
  const plutoRows = toRows(bundle.pluto, "pluto");

  const legalsByDoc = new Map();
  for (const row of legalRows) {
    const id = normaliseDocumentId(row.document_id);
    if (!id) continue;
    if (!legalsByDoc.has(id)) legalsByDoc.set(id, []);
    legalsByDoc.get(id).push(row);
  }
  const partiesByDoc = new Map();
  for (const row of partyRows) {
    const id = normaliseDocumentId(row.document_id);
    if (!id) continue;
    if (!partiesByDoc.has(id)) partiesByDoc.set(id, []);
    partiesByDoc.get(id).push(row);
  }

  const records = [];
  const skipped = [];
  const seenNativeIds = new Set();

  // --- parcel records from PLUTO -------------------------------------------
  for (const row of plutoRows) {
    const borough = normaliseBoroughCode(row.borough ?? row.borocode);
    if (borough !== RICHMOND_BOROUGH_CODE) {
      skipped.push({ entity_type: "parcel", native_id: row.bbl ?? null, reason: "outside-richmond" });
      continue;
    }
    const normalised = normalisePlutoRow(row);
    const nativeId = normalised.bbl;
    if (!nativeId) {
      skipped.push({ entity_type: "parcel", native_id: null, reason: "missing-bbl" });
      continue;
    }
    if (seenNativeIds.has(`parcel:${nativeId}`)) {
      skipped.push({ entity_type: "parcel", native_id: nativeId, reason: "duplicate-native-id" });
      continue;
    }
    seenNativeIds.add(`parcel:${nativeId}`);
    records.push({
      schema: RECORD_SCHEMA,
      source_id: config.source_id,
      source_class: config.source_class,
      jurisdiction: config.jurisdiction,
      source_version: sourceVersion,
      entity_type: "parcel",
      native_id: nativeId,
      source_url: config.datasets.pluto.url,
      source_dataset_id: config.datasets.pluto.dataset_id,
      retrieved_at: retrievedAt,
      raw_sha256: hashRaw(row),
      licence_record_id: licenceRecordId,
      content_type: "application/json",
      storage_location: storageLocation,
      payload: row,
      normalised,
    });
  }

  // --- deed/document records from ACRIS Master + Legals + Parties ----------
  for (const masterRow of masterRows) {
    const documentId = normaliseDocumentId(masterRow.document_id);
    if (!documentId) {
      skipped.push({ entity_type: "deed", native_id: null, reason: "missing-document-id" });
      continue;
    }
    const allLegals = legalsByDoc.get(documentId) ?? [];
    const richmondLegals = allLegals.filter(
      (row) => normaliseBoroughCode(row.borough) === RICHMOND_BOROUGH_CODE,
    );
    if (richmondLegals.length === 0) {
      skipped.push({
        entity_type: "deed",
        native_id: documentId,
        reason: allLegals.length === 0 ? "no-legal-rows" : "no-richmond-legal-row",
      });
      continue;
    }
    if (seenNativeIds.has(`deed:${documentId}`)) {
      skipped.push({ entity_type: "deed", native_id: documentId, reason: "duplicate-native-id" });
      continue;
    }
    seenNativeIds.add(`deed:${documentId}`);
    const docParties = partiesByDoc.get(documentId) ?? [];
    const payload = {
      master: masterRow,
      legals: allLegals,
      parties: docParties,
    };
    const normalised = normaliseMasterRow(masterRow, richmondLegals, allLegals, docParties);
    records.push({
      schema: RECORD_SCHEMA,
      source_id: config.source_id,
      source_class: config.source_class,
      jurisdiction: config.jurisdiction,
      source_version: sourceVersion,
      entity_type: "deed",
      native_id: documentId,
      source_url: config.datasets.master.url,
      source_dataset_id: config.datasets.master.dataset_id,
      retrieved_at: retrievedAt,
      raw_sha256: hashRaw(payload),
      licence_record_id: licenceRecordId,
      content_type: "application/json",
      storage_location: storageLocation,
      payload,
      normalised,
    });
  }

  records.sort((a, b) =>
    a.entity_type === b.entity_type
      ? a.native_id < b.native_id
        ? -1
        : a.native_id > b.native_id
          ? 1
          : 0
      : a.entity_type < b.entity_type
        ? -1
        : 1,
  );

  return {
    source: {
      source_id: config.source_id,
      source_version: sourceVersion,
      jurisdiction: config.jurisdiction,
      county_fips: config.county_fips,
      borough_code: config.borough_code,
      retrieved_at: retrievedAt,
      licence_record_id: licenceRecordId,
      source_url: sourceUrl,
    },
    records,
    skipped,
    summary: {
      parcels: records.filter((r) => r.entity_type === "parcel").length,
      deeds: records.filter((r) => r.entity_type === "deed").length,
      skipped: skipped.length,
    },
  };
}

/** Read the committed fixture bundle and parse it. */
export function parseFixtures(fixturesDir = join(HERE, "fixtures"), options = {}) {
  const manifest = JSON.parse(readFileSync(join(fixturesDir, "manifest.json"), "utf8"));
  const read = (file) => JSON.parse(readFileSync(join(fixturesDir, file), "utf8"));
  return parseRichmondCounty(
    {
      master: read("acris-master.json"),
      legals: read("acris-legals.json"),
      parties: read("acris-parties.json"),
      pluto: read("pluto-parcels.json"),
    },
    {
      ...options,
      retrievedAt: options.retrievedAt ?? manifest.retrieved_at,
      storageLocation: options.storageLocation ?? fixturesDir,
    },
  );
}
