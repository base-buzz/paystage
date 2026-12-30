// Normaliser for the Queens County ACRIS RecordSeal source.
//
// Turns a raw ACRIS record (master + legals + parties + remarks rows joined by
// document_id) into the canonical RecordSeal record shape: normalised deed
// facts, parcel BBLs, party names/addresses, exact identifiers for entity
// resolution and the provenance block copied from the raw record.

import {
  BOROUGH_NAME,
  DATASET_IDS,
  FIPS,
  JURISDICTION,
  JURISDICTION_NAME,
  canonicalJson,
  parseAcrisBundle,
  sha256Hex,
} from "./parser.mjs";

export const BOROUGH_NAMES = Object.freeze({
  1: "Manhattan",
  2: "Bronx",
  3: "Brooklyn",
  4: "Queens",
  5: "Staten Island",
});

/** Case/diacritic/punctuation normalised name used for exact alias keys. */
export function normaliseName(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function trimOrNull(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function normaliseDate(value) {
  const raw = trimOrNull(value);
  if (raw === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return null;
  const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > daysInMonth[month - 1]) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function normaliseNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = trimOrNull(value);
  if (raw === null) return null;
  const clean = raw.replace(/,/g, "");
  const number = Number(clean);
  return Number.isFinite(number) ? number : null;
}

export function normaliseInteger(value) {
  const number = normaliseNumber(value);
  if (number === null || !Number.isInteger(number)) return null;
  return number;
}

/**
 * Build the NYC BBL identifier from ACRIS borough/block/lot.
 * BBL = 1-digit borough + 5-digit block + 4-digit lot.
 */
export function normaliseBbl(boroughValue, blockValue, lotValue) {
  const borough = normaliseInteger(boroughValue);
  const block = normaliseInteger(blockValue);
  const lot = normaliseInteger(lotValue);
  if (borough === null || borough < 1 || borough > 5) return null;
  if (block === null || block < 0 || lot === null || lot < 0) return null;
  const blockText = String(block).padStart(5, "0");
  const lotText = String(lot).padStart(4, "0");
  const compact = `${borough}${blockText}${lotText}`;
  return { compact, hyphenated: `${borough}-${blockText}-${lotText}` };
}

export function classifyDocType(docType) {
  const code = String(docType ?? "").trim().toUpperCase();
  if (code === "") return "unknown";
  if (code.startsWith("DEED")) return "deed";
  if (code.startsWith("MTGE") || code === "M&CON") return "mortgage";
  if (["SAT", "SAGE", "REL", "PREL"].includes(code)) return "release";
  if (code.startsWith("ASST")) return "assignment";
  return "other";
}

export function normaliseParty(row) {
  const name = trimOrNull(row?.name);
  const address = {
    line1: trimOrNull(row?.address_1),
    line2: trimOrNull(row?.address_2),
    city: trimOrNull(row?.city),
    state: trimOrNull(row?.state),
    postal_code: trimOrNull(row?.zip),
    country: trimOrNull(row?.country),
  };
  const addressParts = [
    address.line1,
    address.line2,
    address.city,
    address.state,
    address.postal_code,
    address.country,
  ].filter(Boolean);
  return {
    name,
    normalised_name: normaliseName(name),
    party_type: trimOrNull(row?.party_type),
    address,
    normalised_address: normaliseName(addressParts.join(" ")) || null,
  };
}

export function normaliseParcel(row) {
  const borough = normaliseInteger(row?.borough);
  const block = normaliseInteger(row?.block);
  const lot = normaliseInteger(row?.lot);
  const bbl = normaliseBbl(borough, block, lot);
  return {
    record_type: trimOrNull(row?.record_type) ?? "L",
    borough,
    borough_name: BOROUGH_NAMES[borough] ?? null,
    block,
    lot,
    bbl: bbl?.hyphenated ?? null,
    bbl_compact: bbl?.compact ?? null,
    unit: trimOrNull(row?.unit),
    street_number: trimOrNull(row?.street_number),
    street_name: trimOrNull(row?.street_name),
    property_type: trimOrNull(row?.property_type),
    partial_lot: trimOrNull(row?.partial_lot),
    easement: trimOrNull(row?.easement),
    air_rights: trimOrNull(row?.air_rights),
    subterranean_rights: trimOrNull(row?.subterranean_rights),
  };
}

export function normaliseRemark(row) {
  return {
    record_type: trimOrNull(row?.record_type) ?? "R",
    sequence_number: normaliseInteger(row?.sequence_number),
    text: trimOrNull(row?.remark_text),
  };
}

function rowSha(row) {
  return row === null || row === undefined ? null : sha256Hex(canonicalJson(row));
}

function identifiersFor(raw, master, parcels) {
  const identifiers = [{ scheme: "acris_document_id", value: raw.native_id }];
  const crfn = trimOrNull(master?.crfn);
  if (crfn !== null) identifiers.push({ scheme: "crfn", value: crfn });
  const seenBbl = new Set();
  for (const parcel of parcels) {
    if (parcel.bbl_compact && !seenBbl.has(parcel.bbl_compact)) {
      seenBbl.add(parcel.bbl_compact);
      identifiers.push({ scheme: "bbl", value: parcel.bbl_compact });
    }
  }
  return identifiers;
}

/** Normalise one raw ACRIS record into the canonical RecordSeal record shape. */
export function normaliseRecord(raw) {
  if (raw === null || typeof raw !== "object") {
    throw new TypeError("raw ACRIS record must be an object");
  }
  if (!raw.payload || typeof raw.payload !== "object") {
    throw new TypeError(`raw ACRIS record ${raw.id ?? "?"} has no payload`);
  }
  const master = raw.payload.master ?? null;
  const legals = Array.isArray(raw.payload.legals) ? raw.payload.legals : [];
  const parties = Array.isArray(raw.payload.parties) ? raw.payload.parties : [];
  const remarks = Array.isArray(raw.payload.remarks) ? raw.payload.remarks : [];

  const parcels = legals.map(normaliseParcel);
  const docType = trimOrNull(master?.doc_type);
  const recordedBorough = normaliseInteger(master?.recorded_borough);

  return {
    record_id: raw.id,
    native_id: raw.native_id,
    source_id: raw.source_id,
    source_class: raw.source_class ?? "property",
    source_version: raw.source_version,
    jurisdiction: JURISDICTION,
    jurisdiction_name: JURISDICTION_NAME,
    fips: FIPS,
    record_type: classifyDocType(docType),
    doc_type: docType,
    document_id: raw.native_id,
    crfn: trimOrNull(master?.crfn),
    document_date: normaliseDate(master?.document_date),
    recorded_date: normaliseDate(master?.recorded_datetime),
    modified_date: normaliseDate(master?.modified_date),
    good_through_date: normaliseDate(
      master?.good_through_date ?? legals[0]?.good_through_date ?? null,
    ),
    document_amount: normaliseNumber(master?.document_amt),
    percent_transferred: normaliseNumber(master?.percent_trans),
    recorded_borough: recordedBorough,
    recorded_borough_name: BOROUGH_NAMES[recordedBorough] ?? null,
    parcels,
    parties: parties.map(normaliseParty),
    remarks: remarks.map(normaliseRemark),
    identifiers: identifiersFor(raw, master, parcels),
    provenance: {
      source_id: raw.source_id,
      source_version: raw.source_version,
      source_url: raw.source_url,
      retrieved_at: raw.retrieved_at,
      raw_sha256: raw.raw_sha256,
      licence_record_id: raw.licence_record_id,
      dataset_ids: DATASET_IDS,
      source_row_sha256: {
        master: rowSha(master),
        legals: legals.map(rowSha),
        parties: parties.map(rowSha),
        remarks: remarks.map(rowSha),
      },
    },
  };
}

export function normaliseRecords(rawRecords) {
  if (!Array.isArray(rawRecords)) throw new TypeError("rawRecords must be an array");
  return rawRecords.map(normaliseRecord);
}

/** Convenience: parse an ACRIS bundle and return the normalised records. */
export function normaliseAcrisBundle(bundle, options = {}) {
  return normaliseRecords(parseAcrisBundle(bundle, options).records);
}

export { BOROUGH_NAME };
