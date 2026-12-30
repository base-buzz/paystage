/**
 * Normaliser for RecordSeal San Diego County Assessor parcel records.
 *
 * Pure helpers plus `normaliseParcelRecord(raw)`, which turns one parsed raw
 * record into a canonical parcel/assessment record with:
 *   - parcel identifiers (10-digit APN, 3-3-2-2 formatted APN, APN_8,
 *     PARCELID, transfer number),
 *   - normalised situs address, legal description, acreage and land-use codes,
 *   - improvement characteristics (year effective, living area, bedrooms,
 *     bathrooms code, pool, garage/carport, view),
 *   - assessed values (land, improvements, total),
 *   - the Assessor's last-recorded document reference (DOCTYPE, DOCNMBR,
 *     DOCDATE) as `deed` (the only deed fields this source carries; see
 *     source.js RECORDER),
 *   - answer-contract `facts` (`name`, `value`, `source_class`,
 *     `retrieved_at`, `match_confidence`),
 *   - provenance copied from the raw record, plus `coverage_limitation`.
 *
 * Owner name / mailing-address fields are never read or emitted (AB 1785 /
 * SanGIS notice). No verdict is computed here.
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

/**
 * Normalise a San Diego APN to 10 digits. Accepts compact 10 digits or the
 * 3-3-2-2 dashed form ("498-260-39-00").
 */
export function normaliseApn(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length !== 10) return null;
  return digits;
}

/** 10-digit APN -> 3-3-2-2 formatted ("498-260-39-00"). */
export function formatApn(apn) {
  const normalised = normaliseApn(apn);
  if (normalised === null) return null;
  return `${normalised.slice(0, 3)}-${normalised.slice(3, 6)}-${normalised.slice(6, 8)}-${normalised.slice(8, 10)}`;
}

/** First 8 digits of the APN (APN_8 in the source). */
export function apn8(apn) {
  const normalised = normaliseApn(apn);
  return normalised === null ? null : normalised.slice(0, 8);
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
 * Normalise an ISO/compact date to YYYY-MM-DD. Epoch-ms values are rendered in
 * America/Los_Angeles. Returns null for blank or invalid values.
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
 * San Diego Assessor DOCDATE is a 6-digit MMDDYY string ("081713" =
 * 2013-08-17, "013196" = 1996-01-31). Two-digit years 00-29 -> 2000s,
 * 30-99 -> 1900s. Returns null for blank or invalid dates.
 */
export function normaliseAssessorDate(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length !== 6) return null;
  const month = digits.slice(0, 2);
  const day = digits.slice(2, 4);
  const yy = Number(digits.slice(4, 6));
  const year = yy <= 29 ? 2000 + yy : 1900 + yy;
  const yearText = String(year).padStart(4, "0");
  return validCalendarDate(yearText, month, day)
    ? `${yearText}-${month}-${day}`
    : null;
}

/** 2-digit Assessor year-effective ("48" -> "1948", "05" -> "2005"); blank -> null. */
export function normaliseAssessorYear(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  if (/^0+$/.test(text)) return null;
  if (/^\d{4}$/.test(text)) return text;
  if (/^\d{2}$/.test(text)) {
    const yy = Number(text);
    return String(yy <= 29 ? 2000 + yy : 1900 + yy);
  }
  return null;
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

function normaliseZip(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const match = text.match(/^(\d{5})(?:-(\d{4}))?$/);
  if (!match) return null;
  return { zip5: match[1], zip: match[2] ? `${match[1]}-${match[2]}` : match[1] };
}

function normaliseHouseNumber(value) {
  const num = normaliseInteger(value);
  if (num === null || num <= 0) return null;
  return String(num);
}

/** Parse 3-digit Assessor BEDROOMS code ("003" -> 3). */
export function normaliseBedrooms(value) {
  const num = normaliseInteger(value);
  if (num === null || num < 0) return null;
  return num;
}

/**
 * Parse 3-digit Assessor BATHS code as tenths ("020" -> 2.0, "011" -> 1.1,
 * "005" -> 0.5). The raw code is kept alongside in `bathrooms_code`.
 */
export function normaliseBaths(value) {
  const num = normaliseInteger(value);
  if (num === null || num < 0) return null;
  return num / 10;
}

export function normaliseAddress(raw) {
  const houseNumber = normaliseHouseNumber(raw?.SITUS_ADDRESS);
  const fraction = normaliseUpper(raw?.SITUS_FRACTION);
  const preDirection = normaliseUpper(raw?.SITUS_PRE_DIR);
  const street = normaliseUpper(raw?.SITUS_STREET);
  const suffix = normaliseUpper(raw?.SITUS_SUFFIX);
  const postDirection = normaliseUpper(raw?.SITUS_POST_DIR);
  const building = normaliseUpper(raw?.SITUS_BUILDING);
  const suite = normaliseUpper(raw?.SITUS_SUITE);
  const community = normaliseUpper(raw?.SITUS_COMMUNITY);
  const jurisCode = normaliseUpper(raw?.SITUS_JURIS);
  const zipParts = normaliseZip(raw?.SITUS_ZIP);
  const unit = suite ? `UNIT ${suite}` : building ? `BLDG ${building}` : null;

  const line1 =
    [
      houseNumber,
      fraction,
      preDirection,
      street,
      suffix,
      postDirection,
      unit,
    ]
      .filter((part) => part !== null && part !== "")
      .join(" ") || null;

  const formatted =
    [line1, community, line1 || community ? "CA" : null, zipParts?.zip5]
      .filter((part) => part !== null && part !== "")
      .join(" ") || null;

  return {
    line1,
    house_number: houseNumber,
    fraction,
    pre_direction: preDirection,
    street,
    suffix,
    post_direction: postDirection,
    building,
    suite,
    unit,
    city: community,
    state: community || line1 ? "CA" : null,
    juris_code: jurisCode,
    zip5: zipParts?.zip5 ?? null,
    zip: zipParts?.zip ?? null,
    formatted,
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
  if (typeof raw.native_id !== "string" || normaliseApn(raw.native_id) === null) {
    throw new Error("raw record native_id must be a 10-digit APN");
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

function buildFacts({ parcel, improvements, valuation, deed, provenance }) {
  const retrievedAt = provenance.retrieved_at;
  const fact = (name, value) => ({
    name,
    value,
    source_class: SOURCE_CLASS,
    retrieved_at: retrievedAt,
    match_confidence: 1,
  });

  return [
    fact("parcel.apn", parcel.apn),
    fact("parcel.apn_formatted", parcel.apn_formatted),
    fact("parcel.apn_8", parcel.apn_8),
    fact("parcel.parcel_id", parcel.parcel_id),
    fact("parcel.property_location", parcel.property_location),
    fact("parcel.legal_description", parcel.legal_description),
    fact("parcel.acreage", parcel.acreage),
    fact("parcel.tax_status", parcel.tax_status),
    fact("parcel.is_taxable", parcel.is_taxable),
    fact("parcel.land_use_code", parcel.land_use_code),
    fact("parcel.units", parcel.units),
    fact("parcel.year_effective", improvements.year_effective),
    fact("parcel.total_living_area", improvements.total_living_area),
    fact("parcel.bedrooms", improvements.bedrooms),
    fact("parcel.bathrooms", improvements.bathrooms),
    fact("parcel.pool", improvements.pool),
    fact("parcel.land_value", valuation.land_value),
    fact("parcel.improvement_value", valuation.improvement_value),
    fact("parcel.total_value", valuation.total_value),
    fact("deed.recording_date", deed.recording_date),
    fact("deed.document_number", deed.document_number),
    fact("deed.document_type_code", deed.document_type_code),
  ];
}

/**
 * Normalise one parsed raw record into the canonical parcel/assessment shape.
 */
export function normaliseParcelRecord(raw) {
  const record = requireRawRecord(raw);
  const attributes = record.payload;
  const apn = normaliseApn(attributes.APN ?? record.native_id);
  if (apn === null) {
    throw new Error("parcel row has no valid APN");
  }

  const parcel = {
    apn,
    apn_formatted: formatApn(apn),
    apn_8: apn8(apn),
    parcel_id: normaliseInteger(attributes.PARCELID),
    property_location: normaliseAddress(attributes).formatted,
    situs: normaliseAddress(attributes),
    legal_description: normaliseText(attributes.LEGLDESC),
    acreage: normaliseNumber(attributes.ACREAGE),
    tax_status: normaliseUpper(attributes.TAXSTAT),
    is_taxable:
      normaliseUpper(attributes.TAXSTAT) === null
        ? null
        : normaliseUpper(attributes.TAXSTAT) === "T",
    owner_occupied: normaliseBoolean(attributes.OWNEROCC),
    transfer_number: normaliseText(attributes.TRANUM),
    assessment_zone: normaliseInteger(attributes.ASR_ZONE),
    land_use_code: normaliseInteger(attributes.ASR_LANDUSE),
    units: normaliseInteger(attributes.UNITQTY),
    submap: normaliseText(attributes.SUBMAP),
    subname: normaliseText(attributes.SUBNAME),
    nucleus_zone_code: normaliseText(attributes.NUCLEUS_ZONE_CD),
    nucleus_use_code: normaliseText(attributes.NUCLEUS_USE_CD),
    overlay_juris: normaliseText(attributes.OVERLAY_JURIS),
    sub_type: normaliseInteger(attributes.SUB_TYPE),
    multi: normaliseBoolean(attributes.MULTI),
    location: {
      x_coord: normaliseNumber(attributes.X_COORD),
      y_coord: normaliseNumber(attributes.Y_COORD),
      spatial_reference_wkid: 2230,
      note: "State Plane California Zone 6 (NAD83, EPSG:2230) feet; not lat/lon.",
    },
  };

  const improvements = {
    year_effective: normaliseAssessorYear(attributes.YEAR_EFFECTIVE),
    year_effective_raw: normaliseText(attributes.YEAR_EFFECTIVE),
    total_living_area: normaliseInteger(attributes.TOTAL_LVG_AREA),
    bedrooms: normaliseBedrooms(attributes.BEDROOMS),
    bedrooms_code: normaliseText(attributes.BEDROOMS),
    bathrooms: normaliseBaths(attributes.BATHS),
    bathrooms_code: normaliseText(attributes.BATHS),
    addition_area: normaliseInteger(attributes.ADDITION_AREA),
    garage_conversion: normaliseBoolean(attributes.GARAGE_CONVERSION),
    garage_stalls: normaliseInteger(attributes.GARAGE_STALLS),
    carport_stalls: normaliseInteger(attributes.CARPORT_STALLS),
    pool: normaliseBoolean(attributes.POOL),
    par_view: normaliseBoolean(attributes.PAR_VIEW),
    usable_sq_feet: normaliseInteger(attributes.USABLE_SQ_FEET),
    quality_class_shape: normaliseText(attributes.QUAL_CLASS_SHAPE),
    nucleus_situs_from_nbr: normaliseInteger(attributes.NUCLEUS_SITUS_FROM_NBR),
    nucleus_situs_thru_nbr: normaliseInteger(attributes.NUCLEUS_SITUS_THRU_NBR),
    nucleus_situs_thru_fraction: normaliseText(
      attributes.NUCLEUS_SITUS_THRU_FRACTN,
    ),
  };

  const valuation = {
    land_value: normaliseInteger(attributes.ASR_LAND),
    improvement_value: normaliseInteger(attributes.ASR_IMPR),
    total_value: normaliseInteger(attributes.ASR_TOTAL),
  };

  const deed = {
    recording_date: normaliseAssessorDate(attributes.DOCDATE),
    recording_date_raw: normaliseText(attributes.DOCDATE),
    document_number: normaliseText(attributes.DOCNMBR),
    document_type_code: normaliseText(attributes.DOCTYPE),
    source_fields: ["DOCTYPE", "DOCNMBR", "DOCDATE"],
    note: "Assessor last-recorded document reference only (DOCTYPE code, document number, MMDDYY date); no grantor/grantee, instrument label or lien detail in this source, and DOCTYPE is not mapped to a label.",
  };

  const identifiers = [
    { scheme: "apn", value: apn },
    ...(parcel.apn_8 ? [{ scheme: "apn_8", value: parcel.apn_8 }] : []),
    ...(parcel.parcel_id !== null
      ? [{ scheme: "parcel_id", value: String(parcel.parcel_id) }]
      : []),
  ];

  const provenance = {
    source_id: record.source_id,
    source_class: record.source_class ?? SOURCE_CLASS,
    source_version: record.source_version ?? SOURCE_VERSION,
    jurisdiction: record.jurisdiction ?? JURISDICTION,
    native_id: record.native_id,
    source_url: record.source_url,
    source_dataset_id: record.source_dataset_id ?? `${DATASET.service_name}#${DATASET.layer_id}`,
    retrieved_at: record.retrieved_at,
    raw_sha256: record.raw_sha256,
    licence_record_id: record.licence_record_id ?? null,
    content_type: record.content_type ?? "application/json",
    storage_location: record.storage_location ?? null,
    promoted_at: record.promoted_at ?? null,
    coverage_limitation: RECORDER.coverage_limitation,
  };

  const facts = buildFacts({ parcel, improvements, valuation, deed, provenance });

  return {
    schema: "recordseal.record.v1",
    record_id: record.id ?? `${SOURCE_ID}:${apn}`,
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
