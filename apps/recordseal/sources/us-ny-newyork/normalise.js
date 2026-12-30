/**
 * Normaliser for RecordSeal ACRIS raw records: turns an ACRIS document bundle
 * (master + legals + parties + remarks) into a canonical parcel/deed record
 * with normalised values, answer-contract `facts`, exact `identifiers` and
 * the provenance fields copied from the raw record.
 *
 * No verdict is computed here. Facts are statements of what the source says,
 * not whether the parcel is clear, lien-free or safe.
 */

import { canonicalBorough } from "./parse.js";
import {
  BOROUGHS,
  JURISDICTION,
  PARTY_ROLES,
  SOURCE_CLASS,
  SOURCE_ID,
} from "./source.js";

const HEX64_RE = /^[0-9a-f]{64}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

function normaliseText(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

function normaliseDigits(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  return /^\d+$/.test(text) ? text : null;
}

/** Case/punctuation/diacritic-normalised name (same rules as RecordSeal resolve). */
export function normaliseName(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normaliseStreet(value) {
  const text = normaliseText(value);
  return text === null ? null : text.replace(/\s+/g, " ").toUpperCase();
}

/** ACRIS calendar dates ("2026-11-12T00:00:00.000") -> "YYYY-MM-DD". */
export function normaliseDate(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const match = text.match(DATE_RE);
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(m) - 1 ||
    date.getUTCDate() !== Number(d)
  ) {
    return null;
  }
  return `${y}-${m}-${d}`;
}

/** ACRIS datetimes lack a zone; they are calendar dates treated as UTC midnight. */
export function normaliseDateTime(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const dateOnly = normaliseDate(text);
  if (dateOnly === null) return null;
  let iso = text;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) iso = `${text}T00:00:00.000Z`;
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)) iso = `${text}Z`;
  else if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(text)) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function normaliseNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value).trim();
  if (text === "") return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : null;
}

/**
 * NYC Borough-Block-Lot (BBL): 1-digit borough + 5-digit zero-padded block +
 * 4-digit zero-padded lot. Returns null when any part is missing or out of range.
 */
export function formatBbl(borough, block, lot) {
  const boroughCode = canonicalBorough(borough);
  const blockText = normaliseDigits(block);
  const lotText = normaliseDigits(lot);
  if (!boroughCode || blockText === null || lotText === null) return null;
  if (blockText.length > 5 || lotText.length > 4) return null;
  return `${boroughCode}${blockText.padStart(5, "0")}${lotText.padStart(4, "0")}`;
}

export function normaliseParcel(legal, master = {}) {
  const boroughCode = canonicalBorough(legal?.borough ?? master.recorded_borough);
  const borough = boroughCode ? BOROUGHS[boroughCode] ?? null : null;
  const block = normaliseDigits(legal?.block);
  const lot = normaliseDigits(legal?.lot);
  const streetNumber = normaliseText(legal?.street_number);
  const streetName = normaliseStreet(legal?.street_name);
  const unit = normaliseText(legal?.unit);
  const address = [streetNumber, streetName, unit].filter((part) => part !== null).join(" ") || null;
  return {
    borough_code: boroughCode,
    borough: borough?.name ?? null,
    county: borough?.county ?? null,
    county_fips: borough?.fips ?? null,
    block,
    lot,
    bbl: formatBbl(boroughCode, block, lot),
    easement: normaliseText(legal?.easement),
    partial_lot: normaliseText(legal?.partial_lot),
    air_rights: normaliseText(legal?.air_rights),
    subterranean_rights: normaliseText(legal?.subterranean_rights),
    property_type: normaliseText(legal?.property_type),
    street_number: streetNumber,
    street_name: streetName,
    unit,
    address,
  };
}

export function normaliseParty(party) {
  const partyType = normaliseText(party?.party_type);
  const name = normaliseText(party?.name);
  return {
    party_type: partyType,
    role: partyType && PARTY_ROLES[partyType] ? PARTY_ROLES[partyType] : partyType ? `party_type_${partyType}` : null,
    name,
    normalised_name: name ? normaliseName(name) : null,
    address: {
      address_1: normaliseText(party?.address_1),
      address_2: normaliseText(party?.address_2),
      city: normaliseText(party?.city),
      state: normaliseText(party?.state),
      zip: normaliseText(party?.zip),
      country: normaliseText(party?.country),
    },
  };
}

function requireProvenance(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("raw record must be an object");
  if (typeof raw.id !== "string" || raw.id === "") throw new Error("raw record is missing id");
  if (raw.source_id !== SOURCE_ID) throw new Error(`raw record ${raw.id}: unexpected source_id ${JSON.stringify(raw.source_id)}`);
  if (typeof raw.source_version !== "string" || raw.source_version === "") throw new Error(`raw record ${raw.id}: missing source_version`);
  if (typeof raw.native_id !== "string" || raw.native_id === "") throw new Error(`raw record ${raw.id}: missing native_id`);
  if (typeof raw.retrieved_at !== "string" || Number.isNaN(Date.parse(raw.retrieved_at))) {
    throw new Error(`raw record ${raw.id}: missing or invalid retrieved_at`);
  }
  if (typeof raw.raw_sha256 !== "string" || !HEX64_RE.test(raw.raw_sha256)) {
    throw new Error(`raw record ${raw.id}: missing or invalid raw_sha256`);
  }
  if (!raw.payload || typeof raw.payload !== "object" || Array.isArray(raw.payload)) {
    throw new Error(`raw record ${raw.id}: missing payload`);
  }
  if (!raw.payload.master || typeof raw.payload.master !== "object") {
    throw new Error(`raw record ${raw.id}: payload.master is missing`);
  }
}

/**
 * Normalise one RecordSeal ACRIS raw record into the canonical parcel/deed
 * record with provenance and answer-contract facts.
 */
export function normaliseAcrisRecord(raw) {
  requireProvenance(raw);
  const { master, legals = [], parties = [], remarks = [] } = raw.payload;
  if (!Array.isArray(legals) || !Array.isArray(parties) || !Array.isArray(remarks)) {
    throw new Error(`raw record ${raw.id}: payload legals/parties/remarks must be arrays`);
  }

  const recordedBoroughCode = canonicalBorough(master.recorded_borough);
  const recordedBorough = recordedBoroughCode ? BOROUGHS[recordedBoroughCode] ?? null : null;
  const document = {
    document_id: raw.native_id,
    crfn: normaliseText(master.crfn),
    doc_type: normaliseText(master.doc_type),
    document_date: normaliseDate(master.document_date),
    recorded_datetime: normaliseDateTime(master.recorded_datetime),
    modified_date: normaliseDateTime(master.modified_date),
    document_amount: normaliseNumber(master.document_amt),
    percent_transferred: normaliseNumber(master.percent_trans),
    recorded_borough_code: recordedBoroughCode,
    recorded_borough: recordedBorough?.name ?? null,
    reel_yr: normaliseNumber(master.reel_yr),
    reel_nbr: normaliseNumber(master.reel_nbr),
    reel_pg: normaliseNumber(master.reel_pg),
    good_through_date: normaliseDate(master.good_through_date),
  };

  const parcels = legals.map((legal) => normaliseParcel(legal, master));
  const normalisedParties = parties
    .filter((party) => normaliseText(party?.name) !== null)
    .map((party) => normaliseParty(party));
  const grantors = normalisedParties.filter((party) => party.role === "grantor").map((party) => party.name);
  const grantees = normalisedParties.filter((party) => party.role === "grantee").map((party) => party.name);

  const primaryCountyFips = parcels.find((parcel) => parcel.county_fips)?.county_fips ?? null;
  const jurisdiction = primaryCountyFips ? `US-NY-${primaryCountyFips}` : JURISDICTION;

  const sourceClass = raw.source_class ?? SOURCE_CLASS;
  const facts = [];
  const addFact = (name, value) => {
    if (value === null || value === undefined || value === "") return;
    facts.push({
      name,
      value,
      source_class: sourceClass,
      retrieved_at: raw.retrieved_at,
      match_confidence: 1,
    });
  };
  addFact("document.doc_type", document.doc_type);
  addFact("document.document_date", document.document_date);
  addFact("document.recorded_datetime", document.recorded_datetime);
  addFact("document.document_amount", document.document_amount);
  addFact("document.percent_transferred", document.percent_transferred);
  addFact("document.crfn", document.crfn);
  for (const [index, parcel] of parcels.entries()) {
    addFact(`parcel[${index}].bbl`, parcel.bbl);
    addFact(`parcel[${index}].address`, parcel.address);
    addFact(`parcel[${index}].block`, parcel.block);
    addFact(`parcel[${index}].lot`, parcel.lot);
    addFact(`parcel[${index}].property_type`, parcel.property_type);
  }
  addFact("parties.grantors", grantors.length > 0 ? grantors : null);
  addFact("parties.grantees", grantees.length > 0 ? grantees : null);

  const identifiers = [{ scheme: "acris_document_id", value: raw.native_id, jurisdiction }];
  if (document.crfn) identifiers.push({ scheme: "acris_crfn", value: document.crfn, jurisdiction });
  for (const parcel of parcels) {
    if (parcel.bbl) identifiers.push({ scheme: "bbl", value: parcel.bbl, jurisdiction });
  }

  return {
    record_id: raw.id,
    id: raw.id,
    source_id: raw.source_id,
    source_class: sourceClass,
    source_version: raw.source_version,
    native_id: raw.native_id,
    jurisdiction,
    entity_type: "parcel",
    document,
    parcels,
    parcel: parcels[0] ?? null,
    parties: normalisedParties,
    facts,
    identifiers,
    provenance: {
      source_id: raw.source_id,
      source_version: raw.source_version,
      native_id: raw.native_id,
      source_url: raw.source_url ?? null,
      retrieved_at: raw.retrieved_at,
      raw_sha256: raw.raw_sha256,
      licence_record_id: raw.licence_record_id ?? null,
      content_type: raw.content_type ?? "application/json",
      storage_location: raw.storage_location ?? null,
    },
  };
}

/** Convenience wrapper for a parsed bundle's records array. */
export function normaliseAcrisRecords(records) {
  if (!Array.isArray(records)) throw new Error("records must be an array");
  return records.map((raw) => normaliseAcrisRecord(raw));
}
