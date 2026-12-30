/**
 * Normaliser for RecordSeal Harris County, TX records.
 *
 * Pure helpers plus:
 *   - `normaliseHcadRecord(raw)`    -> canonical parcel/valuation/deed record
 *   - `normaliseHcadRecords(raws)`  -> array
 *   - `normaliseClerkRecord(raw)`   -> canonical deed/instrument record
 *   - `normaliseClerkRecords(raws)` -> array
 *
 * No verdict is computed here. Facts state what HCAD and the Clerk index say;
 * they do not say whether a parcel is clear, lien-free, safe or suitable for
 * any purpose.
 */

import {
  CLERK,
  CLERK_SOURCE_ID,
  CLERK_SOURCE_VERSION,
  COUNTY_FIPS,
  COUNTY_TIMEZONE,
  DATASET,
  JURISDICTION,
  JURISDICTION_LABEL,
  LICENCE_RECORD_ID,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
} from "./source.js";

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

export function normaliseNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value).trim();
  if (text === "") return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : null;
}

export function normaliseInteger(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isInteger(value) ? value : null;
  const text = String(value).trim();
  if (!/^-?\d+$/.test(text)) return null;
  const num = Number(text);
  return Number.isSafeInteger(num) ? num : null;
}

/** HCAD years are bare 4-digit strings or blank; null when not a valid year. */
export function normaliseYear(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  if (!/^\d{4}$/.test(text)) return null;
  const year = Number(text);
  return year >= 1800 && year <= 2100 ? year : null;
}

/** HCAD account number: 13 digits (e.g. 0010020000001); trimmed, digits only. */
export function normaliseAccount(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const digits = text.replace(/\s+/g, "");
  if (!/^\d{13}$/.test(digits)) return null;
  return digits;
}

/** HCAD account number formatted as the 3-3-3-4 situs block used on hcad.org. */
export function formatAccount(account) {
  const normalised = normaliseAccount(account);
  if (normalised === null) return null;
  return `${normalised.slice(0, 3)}-${normalised.slice(3, 6)}-${normalised.slice(6, 9)}-${normalised.slice(9, 13)}`;
}

function validCalendarDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

/**
 * Normalise a date to YYYY-MM-DD.
 * Accepts US M/D/YYYY (HCAD files and Clerk search results), YYYY-MM-DD and
 * YYYYMMDD.
 */
export function normaliseDate(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  let match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) {
    const [, m, d, y] = match;
    if (!validCalendarDate(y, m, d)) return null;
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const [, y, m, d] = match;
    return validCalendarDate(y, m, d) ? text : null;
  }
  match = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (match) {
    const [, y, m, d] = match;
    return validCalendarDate(y, m, d) ? `${y}-${m}-${d}` : null;
  }
  return null;
}

/** Clerk file number, e.g. RP-2026-477789 (or legacy reel/volume numbers). */
export function normaliseClerkFileNumber(value) {
  const text = normaliseText(value);
  if (text === null) return null;
  const upper = text.toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]*$/.test(upper) ? upper : null;
}

function requireRetrievedAt(value) {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new Error("raw record is missing or invalid retrieved_at");
  }
  return value;
}

function requireProvenance(raw, expectedSourceId) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("raw record must be an object");
  }
  if (typeof raw.id !== "string" || raw.id === "") throw new Error("raw record is missing id");
  if (raw.source_id !== expectedSourceId) {
    throw new Error(
      `raw record ${raw.id}: unexpected source_id ${JSON.stringify(raw.source_id)}`,
    );
  }
  if (typeof raw.source_version !== "string" || raw.source_version === "") {
    throw new Error(`raw record ${raw.id}: missing source_version`);
  }
  if (typeof raw.native_id !== "string" || raw.native_id === "") {
    throw new Error(`raw record ${raw.id}: missing native_id`);
  }
  requireRetrievedAt(raw.retrieved_at);
  if (typeof raw.raw_sha256 !== "string" || !HEX64_RE.test(raw.raw_sha256)) {
    throw new Error(`raw record ${raw.id}: missing or invalid raw_sha256`);
  }
  if (!raw.payload || typeof raw.payload !== "object" || Array.isArray(raw.payload)) {
    throw new Error(`raw record ${raw.id}: missing payload`);
  }
}

function buildFacts(sourceClass, retrievedAt, entries) {
  const facts = [];
  const add = (name, value) => {
    if (value === null || value === undefined || value === "") return;
    if (Array.isArray(value) && value.length === 0) return;
    facts.push({
      name,
      value,
      source_class: sourceClass,
      retrieved_at: retrievedAt,
      match_confidence: 1,
    });
  };
  for (const [name, value] of entries) add(name, value);
  return facts;
}

function baseProvenance(raw, sourceId, sourceVersion, sourceDatasetId, coverageLimitation) {
  return {
    source_id: raw.source_id ?? sourceId,
    source_class: raw.source_class ?? SOURCE_CLASS,
    source_version: raw.source_version ?? sourceVersion,
    jurisdiction: raw.jurisdiction ?? JURISDICTION,
    native_id: raw.native_id,
    source_url: raw.source_url ?? null,
    source_dataset_id: raw.source_dataset_id ?? sourceDatasetId,
    retrieved_at: raw.retrieved_at,
    raw_sha256: raw.raw_sha256,
    licence_record_id: raw.licence_record_id ?? LICENCE_RECORD_ID,
    content_type: raw.content_type ?? "application/json",
    storage_location: raw.storage_location ?? null,
    promoted_at: raw.promoted_at ?? null,
    coverage_limitation: coverageLimitation,
  };
}

// ---------------------------------------------------------------------------
// HCAD parcel records
// ---------------------------------------------------------------------------

function normaliseOwner(owner) {
  const name = normaliseText(owner?.name);
  return {
    line_number: normaliseInteger(owner?.ln_num),
    name,
    normalised_name: name ? normaliseName(name) : null,
    aka: normaliseText(owner?.aka),
    percent_owned: normaliseNumber(owner?.pct_own),
  };
}

function normaliseHcadDeed(deed) {
  return {
    deed_id: normaliseInteger(deed?.deed_id),
    date_of_sale: normaliseDate(deed?.dos),
    date_of_sale_raw: normaliseText(deed?.dos),
    clerk_year: normaliseInteger(deed?.clerk_yr),
    clerk_file_number: normaliseClerkFileNumber(deed?.clerk_id),
    clerk_file_number_raw: normaliseText(deed?.clerk_id),
  };
}

/**
 * Normalise one HCAD raw record (payload: real_acct + owners + deeds) into a
 * canonical parcel record.
 */
export function normaliseHcadRecord(raw) {
  requireProvenance(raw, SOURCE_ID);
  const payload = raw.payload;
  const acctRow = payload.real_acct;
  if (!acctRow || typeof acctRow !== "object" || Array.isArray(acctRow)) {
    throw new Error(`raw record ${raw.id}: payload.real_acct is missing`);
  }
  const owners = Array.isArray(payload.owners) ? payload.owners : [];
  const deeds = Array.isArray(payload.deeds) ? payload.deeds : [];

  const account = normaliseAccount(acctRow.acct ?? raw.native_id);
  if (account === null) {
    throw new Error(`raw record ${raw.id}: missing or invalid HCAD account`);
  }
  if (normaliseAccount(raw.native_id) !== account) {
    throw new Error(`raw record ${raw.id}: native_id does not match payload account ${account}`);
  }

  const legalParts = [
    normaliseText(acctRow.lgl_1),
    normaliseText(acctRow.lgl_2),
    normaliseText(acctRow.lgl_3),
    normaliseText(acctRow.lgl_4),
  ].filter((part) => part !== null);
  const legalDescription = legalParts.length > 0 ? legalParts.join(" ") : null;

  const parcel = {
    account,
    account_formatted: formatAccount(account),
    tax_year: normaliseInteger(acctRow.yr),
    situs_address: normaliseText(acctRow.site_addr_1),
    situs_city: normaliseText(acctRow.site_addr_2),
    situs_state: "TX",
    situs_zip: normaliseText(acctRow.site_addr_3),
    legal_description: legalDescription,
    legal_lines: legalParts,
    state_class: normaliseText(acctRow.state_class),
    school_district: normaliseText(acctRow.school_dist),
    map_facet: normaliseText(acctRow.map_facet),
    key_map: normaliseText(acctRow.key_map),
    neighborhood_code: normaliseText(acctRow.Neighborhood_Code),
    neighborhood_group: normaliseText(acctRow.Neighborhood_Grp),
    market_area_1: normaliseText(acctRow.Market_Area_1),
    market_area_1_description: normaliseText(acctRow.Market_Area_1_Dscr),
    market_area_2: normaliseText(acctRow.Market_Area_2),
    market_area_2_description: normaliseText(acctRow.Market_Area_2_Dscr),
    economic_area: normaliseText(acctRow.econ_area),
    economic_building_class: normaliseText(acctRow.econ_bld_class),
    center_code: normaliseText(acctRow.center_code),
    acreage: normaliseNumber(acctRow.acreage),
    land_area_sqft: normaliseInteger(acctRow.land_ar),
    building_area_sqft: normaliseInteger(acctRow.bld_ar),
    year_improved: normaliseYear(acctRow.yr_impr),
    jurisdictions: (normaliseText(acctRow.jurs) ?? "")
      .split(/\s+/)
      .filter((token) => token !== ""),
  };

  const valuation = {
    tax_year: normaliseInteger(acctRow.yr),
    land_value: normaliseInteger(acctRow.land_val),
    improvement_value: normaliseInteger(acctRow.bld_val),
    extra_features_value: normaliseInteger(acctRow.x_features_val),
    agricultural_value: normaliseInteger(acctRow.ag_val),
    assessed_value: normaliseInteger(acctRow.assessed_val),
    total_appraised_value: normaliseInteger(acctRow.tot_appr_val),
    total_market_value: normaliseInteger(acctRow.tot_mkt_val),
    prior_land_value: normaliseInteger(acctRow.prior_land_val),
    prior_improvement_value: normaliseInteger(acctRow.prior_bld_val),
    prior_total_appraised_value: normaliseInteger(acctRow.prior_tot_appr_val),
    prior_total_market_value: normaliseInteger(acctRow.prior_tot_mkt_val),
    new_construction_value: normaliseInteger(acctRow.new_construction_val),
    total_rcn_value: normaliseInteger(acctRow.tot_rcn_val),
    value_status: normaliseText(acctRow.value_status),
    noticed: normaliseText(acctRow.noticed),
    notice_date: normaliseDate(acctRow.notice_dt),
    protested: normaliseText(acctRow.protested),
    certified_date: normaliseDate(acctRow.certified_date),
  };

  const dates = {
    notice_date: normaliseDate(acctRow.notice_dt),
    certified_date: normaliseDate(acctRow.certified_date),
    revision_date: normaliseDate(acctRow.rev_dt),
    revision_by: normaliseText(acctRow.rev_by),
    new_owner_date: normaliseDate(acctRow.new_own_dt),
    split_date: normaliseDate(acctRow.splt_dt),
  };

  const normalisedOwners = owners
    .filter((owner) => normaliseText(owner?.name) !== null)
    .map(normaliseOwner);

  const normalisedDeeds = deeds.map(normaliseHcadDeed);
  const latestDeed =
    normalisedDeeds
      .slice()
      .sort((a, b) => (b.date_of_sale ?? "").localeCompare(a.date_of_sale ?? ""))[0] ?? null;

  const deed = {
    latest: latestDeed,
    history: normalisedDeeds,
    source_fields: "deeds.txt: dos (date of sale), clerk_yr, clerk_id (county clerk file number), deed_id",
    note: "HCAD deed linkage only: date of sale, Clerk file number and deed_id; no grantor/grantee, instrument type or lien detail. Follow clerk_file_number in the Clerk index for the instrument.",
  };

  const identifiers = [
    { scheme: "hcad_account", value: account, jurisdiction: JURISDICTION },
    ...(parcel.account_formatted
      ? [{ scheme: "hcad_account_formatted", value: parcel.account_formatted, jurisdiction: JURISDICTION }]
      : []),
    ...normalisedDeeds
      .filter((entry) => entry.clerk_file_number)
      .map((entry) => ({
        scheme: "harris_clerk_file_number",
        value: entry.clerk_file_number,
        jurisdiction: JURISDICTION,
      })),
  ];

  const provenance = baseProvenance(
    raw,
    SOURCE_ID,
    SOURCE_VERSION,
    "hcad-cama-real_acct_owner",
    CLERK.coverage_limitation,
  );

  const facts = buildFacts(provenance.source_class, raw.retrieved_at, [
    ["parcel.hcad_account", parcel.account],
    ["parcel.hcad_account_formatted", parcel.account_formatted],
    ["parcel.tax_year", parcel.tax_year],
    ["parcel.situs_address", parcel.situs_address],
    ["parcel.situs_city", parcel.situs_city],
    ["parcel.situs_state", parcel.situs_state],
    ["parcel.situs_zip", parcel.situs_zip],
    ["parcel.legal_description", parcel.legal_description],
    ["parcel.state_class", parcel.state_class],
    ["parcel.acreage", parcel.acreage],
    ["parcel.land_area_sqft", parcel.land_area_sqft],
    ["parcel.building_area_sqft", parcel.building_area_sqft],
    ["parcel.year_improved", parcel.year_improved],
    ["parcel.owners", normalisedOwners.map((owner) => owner.name)],
    ["valuation.land_value", valuation.land_value],
    ["valuation.improvement_value", valuation.improvement_value],
    ["valuation.assessed_value", valuation.assessed_value],
    ["valuation.total_appraised_value", valuation.total_appraised_value],
    ["valuation.total_market_value", valuation.total_market_value],
    ["valuation.certified_date", valuation.certified_date],
    ["deed.latest.date_of_sale", latestDeed?.date_of_sale ?? null],
    ["deed.latest.clerk_file_number", latestDeed?.clerk_file_number ?? null],
    ["deed.count", normalisedDeeds.length],
  ]);

  return {
    schema: "recordseal.record.v1",
    record_id: raw.id,
    id: raw.id,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: provenance.source_version,
    jurisdiction: JURISDICTION,
    jurisdiction_name: JURISDICTION_LABEL,
    fips: COUNTY_FIPS,
    entity_type: "parcel",
    record_type: "parcel",
    native_id: raw.native_id,
    parcel,
    owners: normalisedOwners,
    valuation,
    dates,
    deed,
    identifiers,
    facts,
    provenance,
    coverage_limitation: CLERK.coverage_limitation,
  };
}

export function normaliseHcadRecords(rawRecords) {
  if (!Array.isArray(rawRecords)) throw new Error("rawRecords must be an array");
  return rawRecords.map(normaliseHcadRecord);
}

// ---------------------------------------------------------------------------
// Harris County Clerk deed / instrument records
// ---------------------------------------------------------------------------

/**
 * Normalise one Clerk search-result row into a canonical deed/instrument
 * record. `payload` is the parsed result row:
 *   { file_number, file_date, instrument_type, volume, page, pages,
 *     film_code, parties: [{ role, name }], legal: {...} }
 */
export function normaliseClerkRecord(raw) {
  requireProvenance(raw, CLERK_SOURCE_ID);
  const payload = raw.payload;
  const fileNumber = normaliseClerkFileNumber(payload.file_number ?? raw.native_id);
  if (fileNumber === null) {
    throw new Error(`raw record ${raw.id}: missing or invalid Clerk file number`);
  }
  if (normaliseClerkFileNumber(raw.native_id) !== fileNumber) {
    throw new Error(`raw record ${raw.id}: native_id does not match payload file_number ${fileNumber}`);
  }

  const parties = (Array.isArray(payload.parties) ? payload.parties : [])
    .map((party) => {
      const role = normaliseText(party?.role);
      const name = normaliseText(party?.name);
      return {
        role: role ? role.toLowerCase() : null,
        name,
        normalised_name: name ? normaliseName(name) : null,
      };
    })
    .filter((party) => party.name !== null);
  const grantors = parties.filter((p) => p.role === "grantor").map((p) => p.name);
  const grantees = parties.filter((p) => p.role === "grantee").map((p) => p.name);
  const trustees = parties.filter((p) => p.role === "trustee").map((p) => p.name);

  const legal = payload.legal && typeof payload.legal === "object" ? payload.legal : {};
  const legalDescription = {
    subdivision: normaliseText(legal.subdivision),
    section: normaliseText(legal.section),
    lot: normaliseText(legal.lot),
    block: normaliseText(legal.block),
    unit: normaliseText(legal.unit),
    abstract: normaliseText(legal.abstract),
    outlot: normaliseText(legal.outlot),
    tract: normaliseText(legal.tract),
    reserve: normaliseText(legal.reserve),
    comment: normaliseText(legal.comment),
  };
  const legalParts = [
    legalDescription.subdivision,
    legalDescription.section ? `Sec: ${legalDescription.section}` : null,
    legalDescription.lot ? `Lot: ${legalDescription.lot}` : null,
    legalDescription.block ? `Block: ${legalDescription.block}` : null,
    legalDescription.unit ? `Unit: ${legalDescription.unit}` : null,
    legalDescription.abstract ? `Abstract: ${legalDescription.abstract}` : null,
    legalDescription.outlot ? `Outlot: ${legalDescription.outlot}` : null,
    legalDescription.tract ? `Tract: ${legalDescription.tract}` : null,
    legalDescription.reserve ? `Reserve: ${legalDescription.reserve}` : null,
    legalDescription.comment,
  ].filter((part) => part !== null);
  const legalDescriptionText = legalParts.length > 0 ? legalParts.join(" ") : null;

  const document = {
    file_number: fileNumber,
    file_date: normaliseDate(payload.file_date),
    file_date_raw: normaliseText(payload.file_date),
    instrument_type: normaliseText(payload.instrument_type),
    volume: normaliseText(payload.volume),
    page: normaliseText(payload.page),
    pages: normaliseInteger(payload.pages),
    film_code: normaliseText(payload.film_code),
  };

  const identifiers = [
    { scheme: "harris_clerk_file_number", value: fileNumber, jurisdiction: JURISDICTION },
  ];
  if (document.film_code && document.film_code !== fileNumber) {
    identifiers.push({
      scheme: "harris_clerk_film_code",
      value: document.film_code,
      jurisdiction: JURISDICTION,
    });
  }

  const provenance = baseProvenance(
    raw,
    CLERK_SOURCE_ID,
    CLERK_SOURCE_VERSION,
    "harris-clerk-rp-search",
    CLERK.coverage_limitation,
  );

  const facts = buildFacts(provenance.source_class, raw.retrieved_at, [
    ["deed.clerk_file_number", document.file_number],
    ["deed.file_date", document.file_date],
    ["deed.instrument_type", document.instrument_type],
    ["deed.volume", document.volume],
    ["deed.page", document.page],
    ["deed.pages", document.pages],
    ["deed.film_code", document.film_code],
    ["deed.grantors", grantors],
    ["deed.grantees", grantees],
    ["deed.trustees", trustees],
    ["deed.legal_description", legalDescriptionText],
    ["deed.legal.subdivision", legalDescription.subdivision],
    ["deed.legal.lot", legalDescription.lot],
    ["deed.legal.block", legalDescription.block],
    ["deed.legal.section", legalDescription.section],
    ["deed.legal.unit", legalDescription.unit],
    ["deed.legal.abstract", legalDescription.abstract],
  ]);

  return {
    schema: "recordseal.record.v1",
    record_id: raw.id,
    id: raw.id,
    source_id: CLERK_SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: provenance.source_version,
    jurisdiction: JURISDICTION,
    jurisdiction_name: JURISDICTION_LABEL,
    fips: COUNTY_FIPS,
    entity_type: "deed",
    record_type: "deed",
    native_id: raw.native_id,
    document,
    parties,
    grantors,
    grantees,
    trustees,
    legal_description: legalDescription,
    legal_description_text: legalDescriptionText,
    identifiers,
    facts,
    provenance,
    coverage_limitation: CLERK.coverage_limitation,
  };
}

export function normaliseClerkRecords(rawRecords) {
  if (!Array.isArray(rawRecords)) throw new Error("rawRecords must be an array");
  return rawRecords.map(normaliseClerkRecord);
}

/** Expose the dataset constant for consumers that need the year/timezone. */
export const HCAD_DATASET = DATASET;
export const HCAD_TIMEZONE = COUNTY_TIMEZONE;
