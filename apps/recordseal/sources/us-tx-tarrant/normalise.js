/**
 * Normaliser for RecordSeal Tarrant County, TX (Tarrant Appraisal District)
 * OD_ParcelView parcel records.
 *
 * Pure helpers plus `normaliseParcelRecord(raw)`, which turns one parsed raw
 * record into a canonical parcel/assessment record with:
 *   - parcel identifiers (TAXPIN, PIDN, TAD account number, ArcGIS OBJECTID),
 *   - normalised situs address and legal description,
 *   - appraisal roll facts (appraisal year/date, notice date, property class,
 *     state use code, TAD map, MAPSCO, county/city/school/special-district
 *     codes),
 *   - improvement characteristics (year built, living area, bedrooms,
 *     bathrooms, garage capacity, pool, central heat/air, structure count,
 *     land/agricultural acreage and value),
 *   - assessed values (land, improvement, total, appraised),
 *   - the TAD last-recorded deed reference (Deed_Date, DEED_BOOK, DEED_PAGE,
 *     Instrument_No) as `deed`,
 *   - answer-contract `facts` (`name`, `value`, `source_class`,
 *     `retrieved_at`, `match_confidence`),
 *   - provenance copied from the raw record, plus `coverage_limitation`.
 *
 * Owner name and mailing-address fields (Owner_* and OWNER_*) are never read or
 * emitted; the parser strips them before hashing/storing. No verdict is
 * computed here.
 */

import {
  COUNTY_FIPS,
  COUNTY_TIMEZONE,
  DATASET,
  JURISDICTION,
  JURISDICTION_LABEL,
  RECORDER,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
} from "./source.js";

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const HEX64_RE = /^[0-9a-f]{64}$/;

export function normaliseText(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}

export function normaliseUpper(value) {
  const text = normaliseText(value);
  return text === null ? null : text.toUpperCase();
}

/** Positive integer ArcGIS OBJECTID, the raw record key. */
export function normaliseObjectId(value) {
  const num = normaliseInteger(value);
  if (num === null || num <= 0) return null;
  return num;
}

/**
 * Normalise a TAD TAXPIN ("25425-1-16", or letter-suffixed "7515C") to the
 * trimmed uppercase form used as the parcel identifier. Returns null for
 * blank values.
 */
export function normaliseTaxpin(value) {
  const text = normaliseUpper(value);
  if (text === null) return null;
  const compact = text.replace(/\s+/g, "");
  if (!/^[A-Z0-9][A-Z0-9-]*$/.test(compact)) return null;
  return compact;
}

/**
 * Normalise a TAD PIDN ("25425----1---16") to its compact form by collapsing
 * dash runs ("25425-1-16"). The source pads each TAXPIN segment with dashes;
 * the compact form is deterministic and comparable with TAXPIN.
 */
export function normalisePidn(value) {
  const text = normaliseUpper(value);
  if (text === null) return null;
  const compact = text.replace(/\s+/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return compact === "" ? null : compact;
}

/** TAD account number (Account_Num), a positive integer. */
export function normaliseAccountNum(value) {
  const num = normaliseInteger(value);
  if (num === null || num <= 0) return null;
  return num;
}

function validCalendarDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return false;
  }
  return true;
}

/**
 * Normalise an ISO/compact date or epoch-ms value to YYYY-MM-DD. Epoch-ms
 * values are rendered in America/Chicago (Tarrant County). Returns null for
 * blank or invalid values.
 */
export function normaliseDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const isNumericMs =
    typeof value === "number" ||
    (typeof value === "string" && /^\d{12,13}$/.test(value.trim()));
  if (isNumericMs) {
    const ms = Number(value);
    if (!Number.isFinite(ms)) return null;
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return null;
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: COUNTY_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const pick = (type) => parts.find((part) => part.type === type)?.value;
    return `${pick("year")}-${pick("month")}-${pick("day")}`;
  }
  const text = String(value).trim();
  if (/^\d{8}$/.test(text)) {
    const year = text.slice(0, 4);
    const month = text.slice(4, 6);
    const day = text.slice(6, 8);
    return validCalendarDate(year, month, day)
      ? `${year}-${month}-${day}`
      : null;
  }
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/);
  if (match) {
    const [, year, month, day] = match;
    return validCalendarDate(year, month, day)
      ? `${year}-${month}-${day}`
      : null;
  }
  return null;
}

/**
 * TAD deed book/page numbers are zero-padded strings ("0007762", "0001865").
 * All-zero placeholders ("0000000") mean no book/page recorded -> null.
 */
export function normaliseDeedReference(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const digits = text.replace(/\D/g, "");
  if (digits === "") return text;
  if (/^0+$/.test(digits)) return null;
  return digits.replace(/^0+/, "");
}

export function normaliseInstrumentNo(value) {
  const text = normaliseUpper(value);
  if (text === null) return null;
  return text.replace(/\s+/g, "");
}

export function normaliseNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value).trim().replace(/,/g, "");
  if (text === "") return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : null;
}

export function normaliseInteger(value) {
  const num = normaliseNumber(value);
  if (num === null) return null;
  return Number.isInteger(num) ? num : null;
}

export function normaliseBoolean(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const upper = text.toUpperCase();
  if (["Y", "YES", "TRUE", "1"].includes(upper)) return true;
  if (["N", "NO", "FALSE", "0"].includes(upper)) return false;
  return null;
}

/** Year-built value: 4-digit plausible year, else null ("0"/blank -> null). */
export function normaliseYear(value) {
  const num = normaliseInteger(value);
  if (num === null || num < 1700 || num > 2200) return null;
  return num;
}

/**
 * Parse TAD Situs_Address ("5028  LAKE VIEW CIR") into a structured line.
 * The source carries no city/state/ZIP on the parcel row (the only ZIP and
 * city-state fields are the owner's mailing address, which is excluded).
 */
export function normaliseAddress(raw) {
  const line1 = normaliseUpper(raw?.Situs_Address);
  if (line1 === null) {
    return { line1: null, house_number: null, street: null, formatted: null };
  }
  const match = line1.match(/^(\d+[A-Z]?)\s+(.*)$/);
  const houseNumber = match ? match[1] : null;
  const street = match ? match[2] || null : line1;
  return {
    line1,
    house_number: houseNumber,
    street,
    formatted: line1,
  };
}

function requireRawRecord(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("raw record must be an object");
  }
  if (!raw.payload || typeof raw.payload !== "object" || Array.isArray(raw.payload)) {
    throw new Error("raw record is missing payload");
  }
  if (raw.source_id !== SOURCE_ID) {
    throw new Error(`raw record source_id must be ${SOURCE_ID}`);
  }
  if (
    typeof raw.native_id !== "string" ||
    !/^\d+$/.test(raw.native_id) ||
    Number(raw.native_id) <= 0
  ) {
    throw new Error("raw record native_id must be a positive ArcGIS OBJECTID");
  }
  if (
    typeof raw.retrieved_at !== "string" ||
    !ISO_DATETIME_RE.test(raw.retrieved_at) ||
    Number.isNaN(Date.parse(raw.retrieved_at))
  ) {
    throw new Error("raw record retrieved_at must be an ISO-8601 UTC date-time");
  }
  if (typeof raw.raw_sha256 !== "string" || !HEX64_RE.test(raw.raw_sha256)) {
    throw new Error(
      "raw record raw_sha256 must be a 64-character lowercase sha256 hex",
    );
  }
  return raw;
}

function buildFacts({ parcel, appraisal, improvements, valuation, deed, provenance }) {
  const retrievedAt = provenance.retrieved_at;
  const fact = (name, value) => ({
    name,
    value,
    source_class: SOURCE_CLASS,
    retrieved_at: retrievedAt,
    match_confidence: 1,
  });

  return [
    fact("parcel.objectid", parcel.objectid),
    fact("parcel.taxpin", parcel.taxpin),
    fact("parcel.pidn", parcel.pidn),
    fact("parcel.account_num", parcel.account_num),
    fact("parcel.property_location", parcel.property_location),
    fact("parcel.legal_description", parcel.legal_description),
    fact("parcel.property_class", parcel.property_class),
    fact("parcel.state_use_code", parcel.state_use_code),
    fact("parcel.tad_map", parcel.tad_map),
    fact("parcel.mapsco", parcel.mapsco),
    fact("parcel.record_type", parcel.record_type),
    fact("parcel.rp", parcel.rp),
    fact("parcel.sequence_no", parcel.sequence_no),
    fact("parcel.acres", parcel.acres),
    fact("parcel.calculated_acreage", parcel.calculated_acreage),
    fact("appraisal.year", appraisal.year),
    fact("appraisal.date", appraisal.date),
    fact("appraisal.notice_date", appraisal.notice_date),
    fact("appraisal.county_code", appraisal.county_code),
    fact("appraisal.city_code", appraisal.city_code),
    fact("appraisal.school_code", appraisal.school_code),
    fact("parcel.year_built", improvements.year_built),
    fact("parcel.living_area", improvements.living_area),
    fact("parcel.bedrooms", improvements.bedrooms),
    fact("parcel.bathrooms", improvements.bathrooms),
    fact("parcel.garage_capacity", improvements.garage_capacity),
    fact("parcel.pool", improvements.pool),
    fact("parcel.land_acres", improvements.land_acres),
    fact("parcel.land_sqft", improvements.land_sqft),
    fact("parcel.land_value", valuation.land_value),
    fact("parcel.improvement_value", valuation.improvement_value),
    fact("parcel.total_value", valuation.total_value),
    fact("parcel.appraised_value", valuation.appraised_value),
    fact("deed.recording_date", deed.recording_date),
    fact("deed.deed_book", deed.deed_book),
    fact("deed.deed_page", deed.deed_page),
    fact("deed.instrument_number", deed.instrument_number),
  ];
}

/**
 * Normalise one parsed raw record into the canonical parcel/assessment shape.
 */
export function normaliseParcelRecord(raw) {
  const record = requireRawRecord(raw);
  const attributes = record.payload;

  const objectid = normaliseObjectId(attributes.OBJECTID ?? record.native_id);
  if (objectid === null) {
    throw new Error("parcel row has no valid OBJECTID");
  }
  const taxpin = normaliseTaxpin(attributes.TAXPIN);
  if (taxpin === null) {
    throw new Error(`parcel row OBJECTID ${objectid} has no valid TAXPIN`);
  }
  const accountNum = normaliseAccountNum(attributes.Account_Num);
  if (accountNum === null) {
    throw new Error(`parcel row OBJECTID ${objectid} has no valid Account_Num`);
  }
  const pidn = normalisePidn(attributes.PIDN);
  if (pidn === null) {
    throw new Error(`parcel row OBJECTID ${objectid} has no valid PIDN`);
  }

  const situs = normaliseAddress(attributes);

  const parcel = {
    objectid,
    taxpin,
    pidn,
    account_num: accountNum,
    rp: normaliseUpper(attributes.RP),
    record_type: normaliseUpper(attributes.Record_Type),
    sequence_no: normaliseInteger(attributes.Sequence_No),
    property_class: normaliseUpper(attributes.Property_Class),
    state_use_code: normaliseUpper(attributes.State_Use_Code),
    tad_map: normaliseText(attributes.TAD_MAP),
    mapsco: normaliseText(attributes.MAPSCO),
    property_location: situs.formatted,
    situs,
    legal_description: normaliseText(attributes.LegalDescription),
    acres: normaliseNumber(attributes.ACRES),
    calculated_acreage: normaliseNumber(attributes.CALCULATED_ACREAGE),
    county_code: normaliseInteger(attributes.County),
    city_code: normaliseInteger(attributes.City),
    school_code: normaliseInteger(attributes.School),
    special_district_count: normaliseInteger(attributes.Num_Special_Dist),
    special_district_codes: [
      normaliseInteger(attributes.Spec1),
      normaliseInteger(attributes.Spec2),
      normaliseInteger(attributes.Spec3),
    ].filter((code) => code !== null),
    special_district_codes_raw: [
      normaliseText(attributes.Spec4),
      normaliseText(attributes.Spec5),
    ].filter((code) => code !== null),
    gis_link: normaliseText(attributes.GIS_Link),
    from_accounts: normaliseText(attributes.From_Accts),
    arb_indicator: normaliseUpper(attributes.ARB_Indicator),
    overlap_flag: normaliseUpper(attributes.Overlap_Flag),
  };

  const appraisal = {
    year: normaliseInteger(attributes.Appraisal_Year),
    date: normaliseDate(attributes.Appraisal_Date),
    date_raw: normaliseText(attributes.Appraisal_Date),
    notice_date: normaliseDate(attributes.Notice_Date),
    notice_date_raw:
      attributes.Notice_Date === null || attributes.Notice_Date === undefined
        ? null
        : attributes.Notice_Date,
  };

  const improvements = {
    year_built: normaliseYear(attributes.Year_Built),
    year_built_raw: normaliseText(attributes.Year_Built),
    living_area: normaliseNumber(attributes.Living_Area),
    bedrooms: normaliseInteger(attributes.Num_Bedrooms),
    bedrooms_raw: normaliseText(attributes.Num_Bedrooms),
    bathrooms: normaliseNumber(attributes.Num_Bathrooms),
    bathrooms_raw: normaliseText(attributes.Num_Bathrooms),
    garage_capacity: normaliseNumber(attributes.Garage_Capacity),
    garage_capacity_raw: normaliseText(attributes.Garage_Capacity),
    pool: normaliseBoolean(attributes.Swimming_Pool_Ind),
    central_heat: normaliseBoolean(attributes.Central_Heat_Ind),
    central_air: normaliseBoolean(attributes.Central_Air_Ind),
    structure_count: normaliseInteger(attributes.Structure_Count),
    structure_count_raw: normaliseText(attributes.Structure_Count),
    land_acres: normaliseNumber(attributes.Land_Acres),
    land_sqft: normaliseNumber(attributes.Land_SqFt),
    ag_code: normaliseUpper(attributes.Ag_Code),
    ag_acres: normaliseNumber(attributes.Ag_Acres),
    ag_acres_raw: normaliseText(attributes.Ag_Acres),
    ag_value: normaliseInteger(attributes.Ag_Value),
  };

  const valuation = {
    land_value: normaliseInteger(attributes.Land_Value),
    improvement_value: normaliseInteger(attributes.Improvement_Value),
    total_value: normaliseInteger(attributes.Total_Value),
    appraised_value: normaliseInteger(attributes.Appraised_Value),
  };

  const deed = {
    recording_date: normaliseDate(attributes.Deed_Date),
    recording_date_raw: normaliseText(attributes.Deed_Date),
    deed_book: normaliseDeedReference(attributes.DEED_BOOK),
    deed_book_raw: normaliseText(attributes.DEED_BOOK),
    deed_page: normaliseDeedReference(attributes.DEED_PAGE),
    deed_page_raw: normaliseText(attributes.DEED_PAGE),
    instrument_number: normaliseInstrumentNo(attributes.Instrument_No),
    source_fields: ["Deed_Date", "DEED_BOOK", "DEED_PAGE", "Instrument_No"],
    note: "TAD last-recorded deed reference only (Deed_Date, DEED_BOOK, DEED_PAGE, Instrument_No); no grantor/grantee, instrument type label or lien detail in this source.",
  };

  const identifiers = [
    { scheme: "taxpin", value: taxpin },
    { scheme: "pidn", value: pidn },
    { scheme: "tad_account_num", value: String(accountNum) },
    { scheme: "arcgis_objectid", value: String(objectid) },
  ];

  const provenance = {
    source_id: record.source_id,
    source_class: record.source_class ?? SOURCE_CLASS,
    source_version: record.source_version ?? SOURCE_VERSION,
    jurisdiction: record.jurisdiction ?? JURISDICTION,
    native_id: record.native_id,
    source_url: record.source_url,
    source_dataset_id: record.source_dataset_id ?? DATASET.arcgis_item_id,
    retrieved_at: record.retrieved_at,
    raw_sha256: record.raw_sha256,
    licence_record_id: record.licence_record_id ?? null,
    content_type: record.content_type ?? "application/json",
    storage_location: record.storage_location ?? null,
    promoted_at: record.promoted_at ?? null,
    coverage_limitation: RECORDER.coverage_limitation,
  };

  const facts = buildFacts({
    parcel,
    appraisal,
    improvements,
    valuation,
    deed,
    provenance,
  });

  return {
    schema: "recordseal.record.v1",
    record_id: record.id ?? `${SOURCE_ID}:${objectid}`,
    native_id: record.native_id,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: provenance.source_version,
    jurisdiction: JURISDICTION,
    jurisdiction_name: JURISDICTION_LABEL,
    fips: COUNTY_FIPS,
    entity_type: "parcel",
    record_type: "parcel",
    parcel,
    appraisal,
    improvements,
    valuation,
    deed,
    identifiers,
    facts,
    provenance,
    coverage_limitation: RECORDER.coverage_limitation,
  };
}

export function normaliseParcelRecords(rawRecords) {
  if (!Array.isArray(rawRecords)) {
    throw new Error("rawRecords must be an array");
  }
  return rawRecords.map(normaliseParcelRecord);
}
