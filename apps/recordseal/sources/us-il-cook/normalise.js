/**
 * Normaliser for RecordSeal Cook County, IL parcel and recorder records.
 *
 * Pure helpers plus:
 *   - `normaliseAssessorRecord(raw)` -> canonical parcel/assessment record
 *     from one Assessor - Assessed Values raw record;
 *   - `normaliseDeedRecord(raw)` -> canonical deed record from one Cook
 *     County Recorder of Deeds bulk raw record;
 *   - `normaliseRecords(rawRecords)` -> merges Assessor - Parcel Addresses
 *     situs addresses into the matching parcel records by PIN + year, emits
 *     every parcel and every deed as a canonical record.
 *
 * Owner and mailing name/address fields are never read or emitted. No verdict
 * is computed here.
 */

import {
  COUNTY_FIPS,
  COUNTY_TIMEZONE,
  DATASETS,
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
 * Normalise a Cook County Parcel Index Number (PIN) to 14 digits. Accepts the
 * 14-digit compact form ("10362210330000") or the dashed form
 * ("10-36-221-033-0000"). Returns null when the digit count is not 14.
 */
export function normalisePin(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length !== 14) return null;
  return digits;
}

/** 14-digit PIN -> 2-2-3-3-4 formatted ("10-36-221-033-0000"). */
export function formatPin(pin) {
  const normalised = normalisePin(pin);
  if (normalised === null) return null;
  return `${normalised.slice(0, 2)}-${normalised.slice(2, 4)}-${normalised.slice(4, 7)}-${normalised.slice(7, 10)}-${normalised.slice(10, 14)}`;
}

/** First 10 digits of the PIN (pin10 in the Assessor Parcel Addresses source). */
export function pin10(pin) {
  const normalised = normalisePin(pin);
  return normalised === null ? null : normalised.slice(0, 10);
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
 * Normalise an ISO date-time or compact date to YYYY-MM-DD. Epoch-ms values
 * are rendered in America/Chicago. Returns null for blank or invalid values.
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
  if (typeof value === "boolean") return value;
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

/**
 * Normalise a Cook County situs property address from the Assessor Parcel
 * Addresses fields (`prop_address_full`, city, state, zip). Returns a
 * structured address; null fields when absent.
 */
export function normaliseAddress({
  line1,
  city,
  state,
  zip,
} = {}) {
  const street = normaliseUpper(line1);
  const cityName = normaliseUpper(city);
  const stateCode = normaliseUpper(state);
  const z = normaliseZip(zip);
  const formattedParts = [street, cityName, stateCode, z?.zip5].filter(Boolean);
  return {
    line1: street,
    city: cityName,
    state: stateCode,
    zip5: z?.zip5 ?? null,
    zip: z?.zip ?? null,
    formatted: formattedParts.length ? formattedParts.join(" ") : null,
  };
}

function normaliseLocation(rawLocation) {
  if (!rawLocation || typeof rawLocation !== "object") return null;
  const latitude = normaliseNumber(rawLocation.latitude);
  const longitude = normaliseNumber(rawLocation.longitude);
  if (latitude === null || longitude === null) return null;
  return { latitude, longitude };
}

function normaliseAssessedStage(source, prefix) {
  return {
    building: normaliseNumber(source[`${prefix}_bldg`]),
    land: normaliseNumber(source[`${prefix}_land`]),
    total: normaliseNumber(source[`${prefix}_tot`]),
    home_improvement_exemption: normaliseNumber(source[`${prefix}_hie`]),
  };
}

function fact(name, value, retrievedAt) {
  return {
    name,
    value,
    source_class: SOURCE_CLASS,
    retrieved_at: retrievedAt,
    match_confidence: 1,
  };
}

function requireRaw(raw, entityType) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`raw ${entityType} record must be an object`);
  }
  if (raw.schema !== "recordseal.record.v1") {
    throw new Error(`raw record schema must be recordseal.record.v1`);
  }
  if (raw.entity_type !== entityType) {
    throw new Error(
      `expected entity_type ${entityType}, got ${JSON.stringify(raw.entity_type)}`,
    );
  }
  if (typeof raw.retrieved_at !== "string" || !ISO_DATETIME_RE.test(raw.retrieved_at)) {
    throw new Error("raw record retrieved_at must be an ISO-8601 UTC date-time");
  }
  if (typeof raw.raw_sha256 !== "string" || !HEX64_RE.test(raw.raw_sha256)) {
    throw new Error("raw record raw_sha256 must be 64 lowercase hex");
  }
  return raw;
}

function provenanceFrom(raw, extra = {}) {
  return {
    source_id: raw.source_id,
    source_version: raw.source_version,
    native_id: raw.native_id,
    source_url: raw.source_url,
    source_dataset_id: raw.source_dataset_id,
    retrieved_at: raw.retrieved_at,
    raw_sha256: raw.raw_sha256,
    licence_record_id: raw.licence_record_id,
    content_type: raw.content_type,
    storage_location: raw.storage_location,
    promoted_at: raw.promoted_at,
    ...extra,
  };
}

function parcelSitus(addressRaw) {
  if (!addressRaw) return null;
  const payload = addressRaw.payload;
  return normaliseAddress({
    line1: payload.prop_address_full,
    city: payload.prop_address_city_name,
    state: payload.prop_address_state,
    zip: payload.prop_address_zipcode_1,
  });
}

/**
 * Turn one parsed Assessor - Assessed Values raw record into a canonical
 * parcel/assessment record. An optional `addressRaw` (a parsed Parcel
 * Addresses raw record for the same PIN and year) adds the situs address.
 */
export function normaliseAssessorRecord(raw, addressRaw = null) {
  const record = requireRaw(raw, "parcel");
  if (record.source_dataset_id !== DATASETS.assessed_values.id) {
    throw new Error(
      `assessor raw record source_dataset_id must be ${DATASETS.assessed_values.id}`,
    );
  }
  const payload = record.payload ?? {};
  const pin = normalisePin(payload.pin);
  if (pin === null) {
    throw new Error(
      `assessor payload has invalid PIN ${JSON.stringify(payload.pin)}`,
    );
  }
  const year = normaliseText(payload.year);
  if (year === null || !/^\d{4}$/.test(year)) {
    throw new Error(`assessor payload has invalid year ${JSON.stringify(payload.year)}`);
  }
  let situs = null;
  let addressProvenance = null;
  if (addressRaw !== null) {
    const address = requireRaw(addressRaw, "parcel_address");
    const addressPayload = address.payload ?? {};
    if (
      normalisePin(addressPayload.pin) === pin &&
      normaliseText(addressPayload.year) === year
    ) {
      situs = parcelSitus(address);
      addressProvenance = {
        native_id: address.native_id,
        source_url: address.source_url,
        raw_sha256: address.raw_sha256,
      };
    }
  }

  const mailed = normaliseAssessedStage(payload, "mailed");
  const certified = normaliseAssessedStage(payload, "certified");
  const board = normaliseAssessedStage(payload, "board");
  const propertyClass = normaliseText(payload.class);
  const townshipName = normaliseText(payload.township_name);
  const townshipCode = normaliseText(payload.township_code);
  const nbhd = normaliseText(payload.nbhd);

  const facts = [
    fact("parcel.pin", pin, record.retrieved_at),
    fact("parcel.pin_formatted", formatPin(pin), record.retrieved_at),
    fact("parcel.pin10", pin10(pin), record.retrieved_at),
    fact("parcel.year", Number(year), record.retrieved_at),
    fact("parcel.property_class", propertyClass, record.retrieved_at),
    fact("parcel.township_name", townshipName, record.retrieved_at),
    fact("parcel.township_code", townshipCode, record.retrieved_at),
    fact("parcel.nbhd", nbhd, record.retrieved_at),
    fact("assessment.mailed.total", mailed.total, record.retrieved_at),
    fact("assessment.mailed.land", mailed.land, record.retrieved_at),
    fact("assessment.mailed.building", mailed.building, record.retrieved_at),
    fact("assessment.certified.total", certified.total, record.retrieved_at),
    fact("assessment.certified.land", certified.land, record.retrieved_at),
    fact("assessment.certified.building", certified.building, record.retrieved_at),
    fact("assessment.board.total", board.total, record.retrieved_at),
    fact("assessment.board.land", board.land, record.retrieved_at),
    fact("assessment.board.building", board.building, record.retrieved_at),
  ];
  if (situs?.formatted) {
    facts.push(fact("parcel.property_location", situs.formatted, record.retrieved_at));
  }

  const identifiers = [
    { scheme: "pin", value: pin },
    { scheme: "pin10", value: pin10(pin) },
  ];

  return {
    schema: "recordseal.record.v1",
    record_id: `${SOURCE_ID}:parcel:${pin}:${year}`,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: record.source_version,
    jurisdiction: record.jurisdiction,
    jurisdiction_name: JURISDICTION_LABEL,
    fips: COUNTY_FIPS,
    entity_type: "parcel",
    record_type: "parcel",
    native_id: record.native_id,
    parcel: {
      pin,
      pin_formatted: formatPin(pin),
      pin10: pin10(pin),
      year: Number(year),
      tax_year: Number(year),
      property_class: propertyClass,
      township_code: townshipCode,
      township_name: townshipName,
      nbhd,
      row_id: normaliseText(payload.row_id),
      property_location: situs?.formatted ?? null,
      situs,
      assessed: { mailed, certified, board },
    },
    identifiers,
    facts,
    provenance: provenanceFrom(record, {
      address_provenance: addressProvenance,
      coverage_limitation: RECORDER.coverage_limitation,
    }),
    coverage_limitation: RECORDER.coverage_limitation,
  };
}

/** Normalise a parsed Assessor - Parcel Addresses raw record on its own. */
export function normaliseAddressRecord(raw) {
  const record = requireRaw(raw, "parcel_address");
  const payload = record.payload ?? {};
  const pin = normalisePin(payload.pin);
  if (pin === null) {
    throw new Error(`parcel address payload has invalid PIN ${JSON.stringify(payload.pin)}`);
  }
  const year = normaliseText(payload.year);
  const situs = parcelSitus(record);
  const facts = [
    fact("parcel.pin", pin, record.retrieved_at),
    fact("parcel.pin_formatted", formatPin(pin), record.retrieved_at),
    fact("parcel.year", year === null ? null : Number(year), record.retrieved_at),
  ];
  if (situs?.formatted) {
    facts.push(fact("parcel.property_location", situs.formatted, record.retrieved_at));
  }
  return {
    schema: "recordseal.record.v1",
    record_id: `${SOURCE_ID}:parcel_address:${pin}:${year}`,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: record.source_version,
    jurisdiction: record.jurisdiction,
    jurisdiction_name: JURISDICTION_LABEL,
    fips: COUNTY_FIPS,
    entity_type: "parcel_address",
    record_type: "parcel_address",
    native_id: record.native_id,
    parcel: {
      pin,
      pin_formatted: formatPin(pin),
      pin10: pin10(pin),
      year: year === null ? null : Number(year),
      property_location: situs?.formatted ?? null,
      situs,
    },
    identifiers: [
      { scheme: "pin", value: pin },
      { scheme: "pin10", value: pin10(pin) },
    ],
    facts,
    provenance: provenanceFrom(record, {
      coverage_limitation: RECORDER.coverage_limitation,
    }),
    coverage_limitation: RECORDER.coverage_limitation,
  };
}

/**
 * Turn one parsed Cook County Recorder of Deeds bulk raw record into a
 * canonical deed record. The recorder extracts carry no grantor/grantee names
 * or instrument text; `coverage_limitation` states that.
 */
export function normaliseDeedRecord(raw) {
  const record = requireRaw(raw, "deed");
  const payload = record.payload ?? {};
  const pin = normalisePin(payload.pin);
  if (pin === null) {
    throw new Error(`recorder payload has invalid PIN ${JSON.stringify(payload.pin)}`);
  }
  const documentNumber = normaliseText(payload.document_number);
  if (documentNumber === null) {
    throw new Error("recorder payload has missing document_number");
  }
  const documentType = normaliseUpper(payload.document_type);
  const recordedDate = normaliseDate(payload.recorded_date);
  const executionDate = normaliseDate(payload.execution_date);
  const considerationAmount = normaliseNumber(payload.consideration_amount);
  const location = normaliseLocation(payload.location);
  const situs = normaliseAddress({
    line1: payload.street,
    city: payload.city,
    state: payload.state,
    zip: payload.zip_code,
  });
  const propertyAddress = situs.formatted ? situs : null;

  const facts = [
    fact("deed.document_number", documentNumber, record.retrieved_at),
    fact("deed.document_type", documentType, record.retrieved_at),
    fact("deed.recorded_date", recordedDate, record.retrieved_at),
    fact("deed.execution_date", executionDate, record.retrieved_at),
    fact("deed.consideration_amount", considerationAmount, record.retrieved_at),
    fact("parcel.pin", pin, record.retrieved_at),
    fact("parcel.pin_formatted", formatPin(pin), record.retrieved_at),
  ];
  if (propertyAddress) {
    facts.push(fact("deed.property_location", propertyAddress.formatted, record.retrieved_at));
  }

  const identifiers = [
    { scheme: "document_number", value: documentNumber },
    { scheme: "pin", value: pin },
  ];

  return {
    schema: "recordseal.record.v1",
    record_id: `${SOURCE_ID}:deed:${documentNumber}`,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: record.source_version,
    jurisdiction: record.jurisdiction,
    jurisdiction_name: JURISDICTION_LABEL,
    fips: COUNTY_FIPS,
    entity_type: "deed",
    record_type: "deed",
    native_id: documentNumber,
    deed: {
      document_number: documentNumber,
      document_type: documentType,
      recorded_date: recordedDate,
      recorded_date_raw: normaliseText(payload.recorded_date),
      execution_date: executionDate,
      execution_date_raw: normaliseText(payload.execution_date),
      consideration_amount: considerationAmount,
      pin,
      pin_formatted: formatPin(pin),
      property_address: propertyAddress,
      location,
      source_fields: [
        "pin",
        "document_number",
        "document_type",
        "recorded_date",
        "execution_date",
        "consideration_amount",
        "street",
        "city",
        "state",
        "zip_code",
        "location",
      ],
      note: "Cook County Recorder of Deeds bulk extract (4f2q-h3b7, 2013-01-01 through 2015-03-27): document number, type, recording/execution dates, consideration amount, street address and coordinates only; no grantor/grantee names or instrument text.",
    },
    parcel: {
      pin,
      pin_formatted: formatPin(pin),
      pin10: pin10(pin),
    },
    identifiers,
    facts,
    provenance: provenanceFrom(record, {
      coverage_limitation: RECORDER.coverage_limitation,
    }),
    coverage_limitation: RECORDER.coverage_limitation,
  };
}

/**
 * Normalise a list of parsed raw records (any mix of parcel,
 * parcel_address and deed). Address records are merged into the parcel
 * record with the same PIN + year (and are not emitted separately when a
 * matching parcel exists); recorder records become deed records.
 */
export function normaliseRecords(rawRecords) {
  if (!Array.isArray(rawRecords)) {
    throw new Error("rawRecords must be an array");
  }
  const addressByKey = new Map();
  for (const raw of rawRecords) {
    if (raw?.entity_type === "parcel_address") {
      const pin = normalisePin(raw.payload?.pin);
      const year = normaliseText(raw.payload?.year);
      if (pin && year) addressByKey.set(`${pin}:${year}`, raw);
    }
  }
  const records = [];
  const emittedAddressKeys = new Set();
  for (const raw of rawRecords) {
    if (raw?.entity_type === "parcel") {
      const pin = normalisePin(raw.payload?.pin);
      const year = normaliseText(raw.payload?.year);
      const key = `${pin}:${year}`;
      records.push(normaliseAssessorRecord(raw, addressByKey.get(key) ?? null));
      if (addressByKey.has(key)) emittedAddressKeys.add(key);
    } else if (raw?.entity_type === "deed") {
      records.push(normaliseDeedRecord(raw));
    }
  }
  for (const [key, raw] of addressByKey) {
    if (!emittedAddressKeys.has(key)) records.push(normaliseAddressRecord(raw));
  }
  return records;
}
