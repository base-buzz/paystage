/**
 * Normaliser for RecordSeal Dallas County (DCAD certified appraisal roll)
 * records.
 *
 * Pure helpers plus `normaliseAccountRecord(raw)`, which turns one parsed raw
 * record into a canonical parcel/ownership/improvements/land/valuation/deed
 * record with:
 *   - DCAD account identifiers (17-character ACCOUNT_NUM) and legal/parcel ids,
 *   - structured situs address and legal description,
 *   - ownership (DCAD publishes owner names and mailing addresses as public
 *     appraisal-roll data),
 *   - residential/commercial improvements and land components,
 *   - certified appraisal values, jurisdictions and exemptions,
 *   - deed transfer date (`DEED_TXFR_DATE`) and the recorded-document reference
 *     carried in `LEGAL4` (instrument prefix/number, DD/EX date token, county
 *     suffix), parsed conservatively,
 *   - answer-contract `facts` (`name`, `value`, `source_class`,
 *     `retrieved_at`, `match_confidence`),
 *   - provenance copied from the raw record, plus `coverage_limitation`.
 *
 * No verdict is computed here. Facts state what the roll says; they do not say
 * whether a parcel is clear, lien-free, safe, or suitable for any purpose.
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
const ACCOUNT_RE = /^[0-9A-Z+]{17}$/;
const DEED_PREFIX_RE = /^(PROBPR|PROB|INT|VOL|INST|DIV|PR|D)(.*)$/i;
const DATE_TOKEN_RE = /^(DD|EX)(\d{6}|\d{8})$/i;

const DIVISION_LABELS = {
  RES: "Residential",
  COM: "Commercial",
  BPP: "Business Personal Property",
};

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
 * Normalise a DCAD ACCOUNT_NUM to its canonical 17-character uppercase form.
 * DCAD accounts are 17 characters (digits with occasional letters, e.g.
 * 18017500000R00010); anything else returns null.
 */
export function normaliseAccountNumber(value) {
  const text = normaliseUpper(value);
  if (text === null) return null;
  return ACCOUNT_RE.test(text) ? text : null;
}

function validCalendarDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

/**
 * Normalise a date to YYYY-MM-DD.
 * Accepts DCAD's MM/DD/YYYY (e.g. DEED_TXFR_DATE "10/27/2000"), YYYY-MM-DD
 * (with optional ISO time), and YYYYMMDD.
 */
export function normaliseDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim();

  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) {
    const [, month, day, year] = us;
    const mm = month.padStart(2, "0");
    const dd = day.padStart(2, "0");
    return validCalendarDate(year, mm, dd) ? `${year}-${mm}-${dd}` : null;
  }

  if (/^\d{8}$/.test(text)) {
    const year = text.slice(0, 4);
    const month = text.slice(4, 6);
    const day = text.slice(6, 8);
    return validCalendarDate(year, month, day)
      ? `${year}-${month}-${day}`
      : null;
  }

  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/);
  if (iso) {
    const [, year, month, day] = iso;
    return validCalendarDate(year, month, day)
      ? `${year}-${month}-${day}`
      : null;
  }
  return null;
}

/** DCAD uses 01/01/1900 as its "no date" placeholder on exemption fields. */
export function normaliseDeedDate(value) {
  const date = normaliseDate(value);
  if (date === null || date === "1900-01-01") return null;
  return date;
}

function compactMdyDate(token) {
  if (!/^\d+$/.test(token)) return null;
  let month;
  let day;
  let year;
  if (token.length === 8) {
    month = token.slice(0, 2);
    day = token.slice(2, 4);
    year = token.slice(4, 8);
  } else if (token.length === 6) {
    month = token.slice(0, 2);
    day = token.slice(2, 4);
    const yy = Number(token.slice(4, 6));
    year = String(yy <= 30 ? 2000 + yy : 1900 + yy);
  } else {
    return null;
  }
  return validCalendarDate(year, month, day)
    ? `${year}-${month}-${day}`
    : null;
}

/**
 * Parse the recorded-document reference DCAD carries in ACCOUNT_INFO.LEGAL4.
 * Examples:
 *   "INT202100314647 DD10132021 CO-DC"
 *   "VOL95025/1620 DD020195 CO-DALLAS"
 *   "VOL88193/3007 EX092388 CO-DALLAS"
 * Returns null for an empty value. The DD/EX date token is MMDDYYYY or MMDDYY;
 * "EX" is an examination date token, "DD" a deed date token. No date is
 * inferred when the token is not a valid calendar date.
 */
export function parseDeedReference(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const tokens = text.split(" ");
  const dateIndex = tokens.findIndex((token) => DATE_TOKEN_RE.test(token));
  const headTokens = dateIndex >= 0 ? tokens.slice(0, dateIndex) : tokens;
  const dateToken = dateIndex >= 0 ? tokens[dateIndex] : null;
  const countyTokens = dateIndex >= 0 ? tokens.slice(dateIndex + 1) : [];

  const head = normaliseText(headTokens.join(" "));
  let instrumentType = null;
  let documentNumber = null;
  if (head !== null) {
    const prefixed = head.match(DEED_PREFIX_RE);
    if (prefixed) {
      instrumentType = prefixed[1].toUpperCase();
      documentNumber = normaliseText(prefixed[2]);
    } else {
      documentNumber = head;
    }
  }

  let dateType = null;
  let recordingDate = null;
  let recordingDateRaw = null;
  if (dateToken !== null) {
    const match = dateToken.match(DATE_TOKEN_RE);
    dateType = match[1].toUpperCase();
    recordingDateRaw = match[2];
    recordingDate = compactMdyDate(match[2]);
  }

  const countyRaw = normaliseText(countyTokens.join(" "));
  const county =
    countyRaw === null
      ? null
      : countyRaw.toUpperCase().replace(/^CO\s+/, "CO-").replace(/\s+/g, " ");

  return {
    raw: text,
    instrument_type: instrumentType,
    document_number: documentNumber,
    date_type: dateType,
    recording_date: recordingDate,
    recording_date_raw: recordingDateRaw,
    county,
  };
}

export function normaliseNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value).trim().replace(/[$,\s]/g, "");
  if (text === "") return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : null;
}

export function normaliseInteger(value) {
  const num = normaliseNumber(value);
  if (num === null) return null;
  return Number.isInteger(num) ? num : null;
}

/** Four-digit year; DCAD uses 0/1000 as placeholders, which become null. */
export function normaliseYear(value) {
  const text = normaliseText(value);
  if (text === null || !/^\d{4}$/.test(text)) return null;
  const year = Number(text);
  return year >= 1800 && year <= 2100 ? text : null;
}

export function normaliseBoolean(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const upper = text.toUpperCase();
  if (["Y", "YES", "TRUE", "1"].includes(upper)) return true;
  if (["N", "NO", "FALSE", "0"].includes(upper)) return false;
  return null;
}

/** Normalise a 5- or 9-digit DCAD ZIP (stored without punctuation). */
export function normaliseZip(value) {
  const text = normaliseText(value);
  if (text === null) return { zip5: null, zip: null };
  if (/^\d{5}$/.test(text)) return { zip5: text, zip: text };
  if (/^\d{9}$/.test(text)) {
    return { zip5: text.slice(0, 5), zip: `${text.slice(0, 5)}-${text.slice(5)}` };
  }
  const dashed = text.match(/^(\d{5})-?(\d{4})$/);
  if (dashed && text.includes("-")) {
    return { zip5: dashed[1], zip: `${dashed[1]}-${dashed[2]}` };
  }
  return { zip5: null, zip: null };
}

/** PROPERTY_CITY sometimes carries the county suffix ("COPPELL (DALLAS CO)"). */
export function normalisePropertyCity(value) {
  const raw = normaliseText(value);
  if (raw === null) return { city: null, note: null, raw: null };
  const match = raw.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (match) {
    return {
      city: normaliseUpper(match[1]) || null,
      note: normaliseText(match[2]),
      raw,
    };
  }
  return { city: normaliseUpper(raw), note: null, raw };
}

export function normaliseAddress(info) {
  const houseNumber = normaliseText(info?.STREET_NUM);
  const fraction = normaliseText(info?.STREET_HALF_NUM);
  const street = normaliseUpper(info?.FULL_STREET_NAME);
  const buildingId = normaliseUpper(info?.BLDG_ID);
  const unitId = normaliseUpper(info?.UNIT_ID);
  const cityParts = normalisePropertyCity(info?.PROPERTY_CITY);
  const zip = normaliseZip(info?.PROPERTY_ZIPCODE);
  const state = cityParts.city || street || zip.zip5 ? "TX" : null;

  const line1 =
    [houseNumber, fraction, street]
      .filter((part) => part !== null && part !== "")
      .join(" ") || null;
  const unitParts = [
    buildingId ? `BLDG ${buildingId}` : null,
    unitId ? `UNIT ${unitId}` : null,
  ].filter(Boolean);
  const cityState =
    [cityParts.city, state]
      .filter((part) => part !== null && part !== "")
      .join(" ") || null;
  const formatted =
    [
      line1,
      unitParts.length > 0 ? unitParts.join(" ") : null,
      cityState,
      zip.zip5,
    ]
      .filter((part) => part !== null && part !== "")
      .join(" ") || null;

  return {
    line1,
    house_number: houseNumber,
    fraction,
    street,
    building_id: buildingId,
    unit_id: unitId,
    city: cityParts.city,
    city_note: cityParts.note,
    city_raw: cityParts.raw,
    state,
    zip5: zip.zip5,
    zip: zip.zip,
    formatted,
  };
}

function normaliseMailingAddress(info) {
  const lines = [
    info?.OWNER_ADDRESS_LINE1,
    info?.OWNER_ADDRESS_LINE2,
    info?.OWNER_ADDRESS_LINE3,
    info?.OWNER_ADDRESS_LINE4,
  ]
    .map((line) => normaliseText(line))
    .filter((line) => line !== null);
  const city = normaliseUpper(info?.OWNER_CITY);
  const stateRaw = normaliseUpper(info?.OWNER_STATE);
  const state =
    stateRaw === "TEXAS"
      ? "TX"
      : stateRaw !== null && /^[A-Z]{2}$/.test(stateRaw)
        ? stateRaw
        : stateRaw;
  const zip = normaliseZip(info?.OWNER_ZIPCODE);
  const cityState =
    [city, state]
      .filter((part) => part !== null && part !== "")
      .join(" ") || null;
  const formatted =
    [...lines, cityState, zip.zip5]
      .filter((part) => part !== null && part !== "")
      .join(" ") || null;
  return {
    lines,
    line1: lines[0] ?? null,
    city,
    state,
    city_state: cityState,
    zip5: zip.zip5,
    zip: zip.zip,
    formatted,
  };
}

function normaliseExemptions(rows) {
  return rows.map((row) => ({
    code: normaliseText(row.EXEMPTION_CD),
    name: normaliseText(row.EXEMPTION),
    sort_order: normaliseInteger(row.SORTORDER),
    applied_values: {
      city: normaliseInteger(row.CITY_APPLD_VAL),
      county: normaliseInteger(row.CNTY_APPLD_VAL),
      isd: normaliseInteger(row.ISD_APPLD_VAL),
      hospital: normaliseInteger(row.HOSPITAL_APPLD_VAL),
      college: normaliseInteger(row.COLLEGE_APPLD_VAL),
      special_district: normaliseInteger(row.SPCL_APPLIED_VAL),
    },
  }));
}

function normaliseLand(rows) {
  return rows.map((row) => ({
    section_number: normaliseInteger(row.SECTION_NUM),
    sptd_code: normaliseText(row.SPTD_CD),
    sptd_description: normaliseText(row.SPTD_DESC),
    zoning: normaliseText(row.ZONING),
    front_dim: normaliseNumber(row.FRONT_DIM),
    depth_dim: normaliseNumber(row.DEPTH_DIM),
    area_size: normaliseNumber(row.AREA_SIZE),
    area_uom: normaliseText(row.AREA_UOM_DESC),
    pricing_method: normaliseText(row.PRICING_METH_DESC),
    cost_per_uom: normaliseNumber(row.COST_PER_UOM),
    market_adjustment_pct: normaliseNumber(row.MARKET_ADJ_PCT),
    value_amount: normaliseInteger(row.VAL_AMT),
    ag_use_indicator: normaliseBoolean(row.AG_USE_IND),
    ag_value_amount: normaliseInteger(row.ACCT_AG_VAL_AMT),
  }));
}

function normaliseResidential(row) {
  if (row === null) return null;
  return {
    building_class: normaliseText(row.BLDG_CLASS_DESC),
    year_built: normaliseYear(row.YR_BUILT),
    effective_year_built: normaliseYear(row.EFF_YR_BUILT),
    actual_age: normaliseInteger(row.ACT_AGE),
    condition_rating: normaliseText(row.CDU_RATING_DESC),
    total_main_sf: normaliseInteger(row.TOT_MAIN_SF),
    living_area_sf: normaliseInteger(row.TOT_LIVING_AREA_SF),
    percent_complete: normaliseNumber(row.PCT_COMPLETE),
    stories: normaliseText(row.NUM_STORIES_DESC),
    construction_frame: normaliseText(row.CONSTR_FRAM_TYP_DESC),
    foundation: normaliseText(row.FOUNDATION_TYP_DESC),
    heating: normaliseText(row.HEATING_TYP_DESC),
    air_conditioning: normaliseText(row.AC_TYP_DESC),
    fence: normaliseText(row.FENCE_TYP_DESC),
    exterior_wall: normaliseText(row.EXT_WALL_DESC),
    basement: normaliseText(row.BASEMENT_DESC),
    roof_type: normaliseText(row.ROOF_TYP_DESC),
    roof_material: normaliseText(row.ROOF_MAT_DESC),
    fireplaces: normaliseInteger(row.NUM_FIREPLACES),
    kitchens: normaliseInteger(row.NUM_KITCHENS),
    full_baths: normaliseInteger(row.NUM_FULL_BATHS),
    half_baths: normaliseInteger(row.NUM_HALF_BATHS),
    wet_bars: normaliseInteger(row.NUM_WET_BARS),
    bedrooms: normaliseInteger(row.NUM_BEDROOMS),
    sprinkler: normaliseBoolean(row.SPRINKLER_SYS_IND),
    deck: normaliseBoolean(row.DECK_IND),
    spa: normaliseBoolean(row.SPA_IND),
    pool: normaliseBoolean(row.POOL_IND),
    sauna: normaliseBoolean(row.SAUNA_IND),
    depreciation_pct: normaliseNumber(row.DEPRECIATION_PCT),
    units: normaliseInteger(row.NUM_UNITS),
    mobile_home: {
      serial_number: normaliseText(row.MBL_HOME_SER_NUM),
      manufacturer: normaliseText(row.MBL_HOME_MANUFCTR),
      length: normaliseNumber(row.MBL_HOME_LENGTH),
      width: normaliseNumber(row.MBL_HOME_WIDTH),
      space: normaliseText(row.MBL_HOME_SPACE),
    },
  };
}

function normaliseAdditionalImprovements(rows) {
  return rows.map((row) => ({
    sequence: normaliseInteger(row.SEQ_NUM),
    improvement_type: normaliseText(row.IMPR_TYP_DESC),
    description: normaliseText(row.IMPR_DESC),
    year_built: normaliseYear(row.YR_BUILT),
    construction_type: normaliseText(row.CONSTR_TYP_DESC),
    floor_type: normaliseText(row.FLOOR_TYP_DESC),
    exterior_wall: normaliseText(row.EXT_WALL_DESC),
    stories: normaliseNumber(row.NUM_STORIES),
    area_size: normaliseNumber(row.AREA_SIZE),
    value_amount: normaliseInteger(row.VAL_AMT),
    depreciation_pct: normaliseNumber(row.DEPRECIATION_PCT),
  }));
}

function normaliseCommercial(rows) {
  return rows.map((row) => ({
    building_class: normaliseText(row.BLDG_CLASS_DESC),
    year_built: normaliseYear(row.YEAR_BUILT),
    remodel_year: normaliseYear(row.REMODEL_YR),
    gross_building_area: normaliseInteger(row.GROSS_BLDG_AREA),
    foundation: normaliseText(row.FOUNDATION_TYP_DESC),
    foundation_area: normaliseInteger(row.FOUNDATION_AREA),
    basement: normaliseText(row.BASEMENT_DESC),
    basement_area: normaliseInteger(row.BASEMENT_AREA),
    stories: normaliseNumber(row.NUM_STORIES),
    construction_type: normaliseText(row.CONSTR_TYP_DESC),
    heating: normaliseText(row.HEATING_TYP_DESC),
    air_conditioning: normaliseText(row.AC_TYP_DESC),
    units: normaliseInteger(row.NUM_UNITS),
    net_lease_area: normaliseInteger(row.NET_LEASE_AREA),
    property_name: normaliseText(row.PROPERTY_NAME),
    quality: normaliseText(row.PROPERTY_QUAL_DESC),
    condition: normaliseText(row.PROPERTY_COND_DESC),
    physical_depreciation_pct: normaliseNumber(row.PHYS_DEPR_PCT),
    functional_depreciation_pct: normaliseNumber(row.FUNCT_DEPR_PCT),
    external_depreciation_pct: normaliseNumber(row.EXTRNL_DEPR_PCT),
    total_depreciation_pct: normaliseNumber(row.TOT_DEPR_PCT),
    improvement_value: normaliseInteger(row.IMP_VAL),
    land_value: normaliseInteger(row.LAND_VAL),
    market_value: normaliseInteger(row.MKT_VAL),
    appraisal_method: normaliseText(row.APPR_METHOD_DESC),
    comparability: normaliseText(row.COMPARABILITY_CD),
    percent_complete: normaliseNumber(row.PCT_COMPLETE),
  }));
}

function normaliseStandardExemptions(rows) {
  return rows.map((row) => ({
    owner_sequence: normaliseInteger(row.OWNER_SEQ_NUM),
    ownership_pct: normaliseNumber(row.OWNERSHIP_PCT),
    applicant_name: normaliseText(row.APPLICANT_NAME),
    homestead_effective_date: normaliseDeedDate(row.HOMESTEAD_EFF_DT),
    over65: normaliseText(row.OVER65_DESC),
    disabled: normaliseText(row.DISABLED_DESC),
    tax_deferred: normaliseText(row.TAX_DEFERRED_DESC),
    homestead_pct: normaliseNumber(row.HS_PCT),
    over65_pct: normaliseNumber(row.OVER65_PCT),
    disabled_pct: normaliseNumber(row.DISABLEDPCT),
    total_value: normaliseInteger(row.TOT_VAL),
  }));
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
  if (typeof raw.native_id !== "string" || normaliseAccountNumber(raw.native_id) === null) {
    throw new Error("raw record native_id must be a 17-character DCAD ACCOUNT_NUM");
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

function buildFacts({ parcel, ownership, improvements, valuation, exemptions, deed, provenance }) {
  const retrievedAt = provenance.retrieved_at;
  const fact = (name, value) => ({
    name,
    value,
    source_class: SOURCE_CLASS,
    retrieved_at: retrievedAt,
    match_confidence: 1,
  });
  const residential = improvements.residential;

  return [
    fact("parcel.account_number", parcel.account_number),
    fact("parcel.appraisal_year", parcel.appraisal_year),
    fact("parcel.division_code", parcel.division_code),
    fact("parcel.division_description", parcel.division_description),
    fact("parcel.gis_parcel_id", parcel.gis_parcel_id),
    fact("parcel.mapsco", parcel.mapsco),
    fact("parcel.neighborhood_code", parcel.neighborhood_code),
    fact("parcel.situs_address", parcel.situs.formatted),
    fact("parcel.situs_line1", parcel.situs.line1),
    fact("parcel.situs_city", parcel.situs.city),
    fact("parcel.situs_state", parcel.situs.state),
    fact("parcel.situs_zip5", parcel.situs.zip5),
    fact("parcel.legal_description", parcel.legal_description),
    fact("parcel.legal_uid", parcel.legal_uid),
    fact("parcel.land_area_sqft", parcel.land_area_sqft),
    fact("parcel.land_use_code", parcel.land_use_code),
    fact("parcel.land_use_description", parcel.land_use_description),
    fact("owner.name", ownership.owner_names.join(" & ") || null),
    fact("owner.business_name", ownership.business_name),
    fact("owner.mailing_address", ownership.mailing_address.formatted),
    fact("improvement.year_built", residential?.year_built ?? null),
    fact("improvement.effective_year_built", residential?.effective_year_built ?? null),
    fact("improvement.living_area_sf", residential?.living_area_sf ?? null),
    fact("improvement.total_main_sf", residential?.total_main_sf ?? null),
    fact("improvement.bedrooms", residential?.bedrooms ?? null),
    fact("improvement.full_baths", residential?.full_baths ?? null),
    fact("improvement.half_baths", residential?.half_baths ?? null),
    fact("improvement.units", residential?.units ?? null),
    fact("valuation.improvement_value", valuation.improvement_value),
    fact("valuation.land_value", valuation.land_value),
    fact("valuation.total_value", valuation.total_value),
    fact("valuation.hmstd_cap_value", valuation.hmstd_cap_value),
    fact("valuation.previous_market_value", valuation.previous_market_value),
    fact("valuation.city_taxable_value", valuation.taxable_values.city),
    fact("valuation.county_taxable_value", valuation.taxable_values.county),
    fact("valuation.isd_taxable_value", valuation.taxable_values.isd),
    fact("valuation.jurisdiction_city", valuation.jurisdictions.city),
    fact("valuation.jurisdiction_isd", valuation.jurisdictions.isd),
    fact(
      "exemption.names",
      exemptions.line_items
        .map((item) => item.name)
        .filter((name) => name !== null)
        .join(", ") || null,
    ),
    fact("exemption.total_reason", exemptions.total_reason),
    fact("deed.transfer_date", deed.transfer_date),
    fact("deed.reference", deed.reference?.raw ?? null),
    fact("deed.instrument_type", deed.reference?.instrument_type ?? null),
    fact("deed.document_number", deed.reference?.document_number ?? null),
    fact("deed.recording_date", deed.reference?.recording_date ?? null),
  ];
}

/**
 * Normalise one parsed raw record into the canonical parcel/ownership/
 * improvements/land/valuation/deed shape.
 */
export function normaliseAccountRecord(raw) {
  const record = requireRawRecord(raw);
  const payload = record.payload;
  const info = payload.account_info ?? {};
  const appraisal = payload.account_appraisal_year ?? {};
  const resDetailRow = payload.res_detail ?? null;
  const resAddlRows = Array.isArray(payload.res_addl) ? payload.res_addl : [];
  const comDetailRows = Array.isArray(payload.com_detail) ? payload.com_detail : [];
  const landRows = Array.isArray(payload.land) ? payload.land : [];
  const exemptRows = Array.isArray(payload.acct_exempt_value)
    ? payload.acct_exempt_value
    : [];
  const stdExemptRows = Array.isArray(payload.applied_std_exempt)
    ? payload.applied_std_exempt
    : [];
  const totalExemptionRows = Array.isArray(payload.total_exemption)
    ? payload.total_exemption
    : [];

  const accountNumber = normaliseAccountNumber(
    info.ACCOUNT_NUM ?? appraisal.ACCOUNT_NUM ?? record.native_id,
  );
  if (accountNumber === null) {
    throw new Error("account row has no valid DCAD ACCOUNT_NUM");
  }

  const divisionCode = normaliseText(info.DIVISION_CD ?? appraisal.DIVISION_CD);
  const legalLines = [info.LEGAL1, info.LEGAL2, info.LEGAL3, info.LEGAL4, info.LEGAL5].map(
    (line) => normaliseText(line),
  );
  const legalDescription =
    [legalLines[0], legalLines[1], legalLines[2]]
      .filter((line) => line !== null)
      .join(" ") || null;
  const land = normaliseLand(landRows);
  const landAreaSqft = land
    .filter((row) => (row.area_uom ?? "").toUpperCase().includes("SQUARE FEET"))
    .reduce((total, row) => total + (row.area_size ?? 0), 0);
  const primaryLand = land[0] ?? null;

  const parcel = {
    account_number: accountNumber,
    appraisal_year: normaliseText(info.APPRAISAL_YR ?? appraisal.APPRAISAL_YR),
    division_code: divisionCode,
    division_description: divisionCode ? DIVISION_LABELS[divisionCode] ?? null : null,
    gis_parcel_id: normaliseText(info.GIS_PARCEL_ID ?? appraisal.GIS_PARCEL_ID),
    mapsco: normaliseText(info.MAPSCO),
    neighborhood_code: normaliseText(info.NBHD_CD),
    situs: normaliseAddress(info),
    legal_description: legalDescription,
    legal_uid: legalLines[4],
    legal_lines: legalLines,
    land_use_code: primaryLand?.sptd_code ?? null,
    land_use_description: primaryLand?.sptd_description ?? null,
    land_area_sqft: landAreaSqft > 0 ? landAreaSqft : null,
    land,
    external_county_account: normaliseText(appraisal.EXTRNL_CNTY_ACCT),
    external_city_account: normaliseText(appraisal.EXTRNL_CITY_ACCT),
  };

  const ownerNames = [info.OWNER_NAME1, info.OWNER_NAME2]
    .map((name) => normaliseText(name))
    .filter((name) => name !== null);
  const ownership = {
    owner_names: ownerNames,
    business_name: normaliseText(info.BIZ_NAME),
    exclude_owner: normaliseBoolean(info.EXCLUDE_OWNER === "Y" ? "Y" : info.EXCLUDE_OWNER === "N" ? "N" : null),
    mailing_address: normaliseMailingAddress(info),
    source_field: "ACCOUNT_INFO OWNER_*",
  };

  const improvements = {
    residential: normaliseResidential(resDetailRow),
    additional: normaliseAdditionalImprovements(resAddlRows),
    commercial: normaliseCommercial(comDetailRows),
  };

  const valuation = {
    appraisal_year: normaliseText(appraisal.APPRAISAL_YR),
    improvement_value: normaliseInteger(appraisal.IMPR_VAL),
    land_value: normaliseInteger(appraisal.LAND_VAL),
    total_value: normaliseInteger(appraisal.TOT_VAL),
    hmstd_cap_value: normaliseInteger(appraisal.HMSTD_CAP_VAL),
    ag_use_value: normaliseInteger(appraisal.AG_USE_VAL),
    land_ag_exempt_value: normaliseInteger(appraisal.LAND_AG_EXEMPT),
    previous_market_value: normaliseInteger(appraisal.PREV_MKT_VAL),
    total_contribution_amount: normaliseInteger(appraisal.TOT_CONTRIB_AMT),
    revaluation_year: normaliseYear(appraisal.REVAL_YR),
    previous_revaluation_year: normaliseYear(appraisal.PREV_REVAL_YR),
    jurisdictions: {
      city: normaliseText(appraisal.CITY_JURIS_DESC),
      county: normaliseText(appraisal.COUNTY_JURIS_DESC),
      isd: normaliseText(appraisal.ISD_JURIS_DESC),
      hospital: normaliseText(appraisal.HOSPITAL_JURIS_DESC),
      college: normaliseText(appraisal.COLLEGE_JURIS_DESC),
      special_district: normaliseText(appraisal.SPECIAL_DIST_JURIS_DESC),
    },
    taxable_values: {
      city: normaliseInteger(appraisal.CITY_TAXABLE_VAL),
      county: normaliseInteger(appraisal.COUNTY_TAXABLE_VAL),
      isd: normaliseInteger(appraisal.ISD_TAXABLE_VAL),
      hospital: normaliseInteger(appraisal.HOSPITAL_TAXABLE_VAL),
      college: normaliseInteger(appraisal.COLLEGE_TAXABLE_VAL),
      special_district: normaliseInteger(appraisal.SPECIAL_DIST_TAXABLE_VAL),
    },
  };

  const exemptions = {
    line_items: normaliseExemptions(exemptRows),
    standard: normaliseStandardExemptions(stdExemptRows),
    total_reason:
      totalExemptionRows
        .map((row) => normaliseText(row.TE_REASON))
        .filter((reason) => reason !== null)
        .join(", ") || null,
  };

  const reference = parseDeedReference(info.LEGAL4);
  const deed = {
    transfer_date: normaliseDeedDate(info.DEED_TXFR_DATE),
    transfer_date_raw: info.DEED_TXFR_DATE ?? null,
    reference,
    source_fields: {
      transfer_date: "ACCOUNT_INFO.DEED_TXFR_DATE",
      reference: "ACCOUNT_INFO.LEGAL4",
    },
    note: "Assessor DEED_TXFR_DATE and LEGAL4 recorded-document reference string only; no grantor/grantee, instrument type label, lien detail or document image in this source.",
  };

  const identifiers = [
    { scheme: "dcad_account", value: accountNumber },
    ...(parcel.gis_parcel_id
      ? [{ scheme: "gis_parcel_id", value: parcel.gis_parcel_id }]
      : []),
    ...(parcel.mapsco ? [{ scheme: "mapsco", value: parcel.mapsco }] : []),
  ];

  const provenance = {
    source_id: record.source_id,
    source_class: record.source_class ?? SOURCE_CLASS,
    source_version: record.source_version ?? SOURCE_VERSION,
    jurisdiction: record.jurisdiction ?? JURISDICTION,
    native_id: record.native_id,
    source_url: record.source_url,
    source_dataset_id: record.source_dataset_id ?? DATASET.id,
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
    ownership,
    improvements,
    valuation,
    exemptions,
    deed,
    provenance,
  });

  return {
    schema: "recordseal.record.v1",
    record_id: record.id ?? `${SOURCE_ID}:${accountNumber}`,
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
    ownership,
    improvements,
    valuation,
    exemptions,
    deed,
    identifiers,
    facts,
    provenance,
    coverage_limitation: RECORDER.coverage_limitation,
  };
}

export function normaliseAccountRecords(rawRecords) {
  if (!Array.isArray(rawRecords)) {
    throw new Error("rawRecords must be an array");
  }
  return rawRecords.map(normaliseAccountRecord);
}
