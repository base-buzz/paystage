// Normaliser for the Broward County, FL parcel/deed RecordSeal source.
//
// Turns a raw BCPA parcel tax roll record (one ArcGIS feature's attributes)
// into the canonical RecordSeal record shape: parcel identifiers, owner and
// mailing address, situs address, legal description, valuations, building
// characteristics, recorded sale/deed history with Clerk Official Records
// book/page references, exact identifiers for entity resolution and the
// provenance block copied from the raw record.

import {
  DATASET_ID,
  FIPS,
  JURISDICTION,
  JURISDICTION_NAME,
  LAYER_ID,
  MAX_SALES,
  canonicalJson,
  parseBrowardParcels,
  sha256Hex,
} from "./parser.mjs";

const LEGAL_LINE_COUNT = 14;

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

function formatYmd(year, month, day) {
  if (month < 1 || month > 12) return null;
  const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > daysInMonth[month - 1]) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Normalise an ArcGIS date field (epoch milliseconds) or an ISO date string to
 * YYYY-MM-DD, or null when absent/invalid. Epoch values are read in UTC.
 */
export function normaliseDate(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return formatYmd(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate());
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return formatYmd(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  const raw = trimOrNull(value);
  if (raw === null) return null;
  if (/^\d{13}$/.test(raw)) return normaliseDate(Number(raw));
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) return null;
  return formatYmd(Number(match[1]), Number(match[2]), Number(match[3]));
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

/** BCPA deed-type code trimmed and upper-cased; codes are kept, not expanded. */
export function normaliseDeedType(value) {
  const raw = trimOrNull(value);
  return raw === null ? null : raw.toUpperCase().replace(/\s+/g, " ");
}

const DEED_CODES = new Set(["WD", "SWD", "QCD", "TD"]);

/**
 * Map a BCPA deed-type code to a RecordSeal record type. Only the common
 * warranty/special-warranty/quitclaim/tax deed codes are mapped to "deed";
 * every other BCPA code is kept raw and classified "other".
 */
export function classifyDeedType(deedType) {
  const code = normaliseDeedType(deedType);
  if (code === null) return "unknown";
  if (DEED_CODES.has(code)) return "deed";
  return "other";
}

function normaliseOwner(row) {
  const nameLines = [trimOrNull(row?.NAME_LINE_1), trimOrNull(row?.NAME_LINE_2)].filter(
    (line) => line !== null,
  );
  const combined = nameLines.length ? nameLines.join(" / ") : null;
  const address = {
    line1: trimOrNull(row?.ADDRESS_LINE_1),
    line2: trimOrNull(row?.ADDRESS_LINE_2),
    city: trimOrNull(row?.CITY),
    state: trimOrNull(row?.STATE),
    zip: trimOrNull(row?.ZIP),
    zip4: trimOrNull(row?.ZIP4),
  };
  const addressParts = [address.line1, address.city, address.state, address.zip, address.zip4].filter(
    Boolean,
  );
  return {
    name_lines: nameLines,
    name: combined,
    normalised_name: normaliseName(combined) || null,
    mailing_address: address,
    normalised_address: normaliseName(addressParts.join(" ")) || null,
  };
}

function normaliseSitus(row) {
  const situs = {
    street_number: trimOrNull(row?.SITUS_STREET_NUMBER),
    street_number_end: trimOrNull(row?.SITUS_STREET_NUMBER_END),
    direction: trimOrNull(row?.SITUS_STREET_DIRECTION),
    post_direction: trimOrNull(row?.SITUS_STREET_POST_DIR),
    street_name: trimOrNull(row?.SITUS_STREET_NAME),
    street_type: trimOrNull(row?.SITUS_STREET_TYPE),
    unit: trimOrNull(row?.SITUS_UNIT_NUMBER),
    city_code: trimOrNull(row?.SITUS_CITY),
    zip: trimOrNull(row?.SITUS_ZIP_CODE),
  };
  const parts = [
    situs.street_number,
    situs.street_number_end,
    situs.direction,
    situs.street_name,
    situs.street_type,
    situs.post_direction,
    situs.unit,
    situs.city_code,
    situs.zip,
  ].filter(Boolean);
  return {
    ...situs,
    normalised: normaliseName(parts.join(" ")) || null,
  };
}

function normaliseLegal(row) {
  const lines = [];
  for (let n = 1; n <= LEGAL_LINE_COUNT; n += 1) {
    const line = trimOrNull(row?.[`LEGAL_LINE_${n}`]);
    if (line !== null) lines.push(line);
  }
  return { lines, text: lines.length ? lines.join(" ") : null };
}

function normaliseValuations(row) {
  const land = normaliseNumber(row?.JUST_LAND_VALUE);
  const building = normaliseNumber(row?.JUST_BUILDING_VALUE);
  const other = normaliseNumber(row?.JUST_OTHER_VALUE);
  const present = [land, building, other].filter((value) => value !== null);
  return {
    just_land_value: land,
    just_building_value: building,
    just_other_value: other,
    just_value: present.length ? present.reduce((sum, value) => sum + value, 0) : null,
  };
}

function normaliseBuilding(row) {
  return {
    year_built: normaliseInteger(row?.BLDG_YEAR_BUILT),
    total_sq_footage: normaliseNumber(row?.BLDG_TOT_SQ_FOOTAGE),
    adjusted_sq_footage: normaliseNumber(row?.BLDG_ADJ_SQ_FOOTAGE),
    units: normaliseInteger(row?.BLDG_UNITS),
    use_code: trimOrNull(row?.BLDG_USE_CODE),
    class: trimOrNull(row?.BLDG_CCLASS),
    quality: trimOrNull(row?.BLDG_IMPROVE_QUAL),
  };
}

/**
 * Extract the up-to-five recorded sale/deed entries from the BCPA tax roll
 * columns. A sale exists when any of date, deed type or positive book/page is
 * present; zero BOOK/PAGE values are BCPA sentinels for "no Clerk book/page
 * recorded" and normalise to null. Sequence 1 is the most recent sale in the
 * BCPA ordering.
 */
export function normaliseSales(row) {
  const sales = [];
  for (let sequence = 1; sequence <= MAX_SALES; sequence += 1) {
    const saleDate = normaliseDate(row?.[`SALE_DATE_${sequence}`]);
    const deedType = normaliseDeedType(row?.[`DEED_TYPE_${sequence}`]);
    const stampAmount = normaliseNumber(row?.[`STAMP_AMOUNT_${sequence}`]);
    const rawBook = normaliseInteger(row?.[`BOOK_${sequence}`]);
    const rawPage = normaliseInteger(row?.[`PAGE_${sequence}`]);
    const book = rawBook !== null && rawBook > 0 ? rawBook : null;
    const page = rawPage !== null && rawPage > 0 ? rawPage : null;
    if (saleDate === null && deedType === null && book === null && page === null) continue;
    sales.push({
      sequence,
      sale_date: saleDate,
      deed_type: deedType,
      record_type: classifyDeedType(deedType),
      stamp_amount: stampAmount,
      book,
      page,
      clerk_reference: book !== null && page !== null ? `${book}/${page}` : null,
      verification: trimOrNull(row?.[`SALE_VER${sequence}`]),
      qualification_code: trimOrNull(row?.[`SALE${sequence}_QUAL_CODE`]),
      cin: normaliseInteger(row?.[`SALE${sequence}_CIN`]),
    });
  }
  return sales;
}

function identifiersFor(raw, row, sales) {
  const identifiers = [{ scheme: "bcpa_folio", value: raw.native_id }];
  const parcelNo = trimOrNull(row?.PARCELNO);
  if (parcelNo !== null && parcelNo !== raw.native_id) {
    identifiers.push({ scheme: "bcpa_parcel_no", value: parcelNo });
  }
  const globalId = trimOrNull(row?.GLOBALID);
  if (globalId !== null) identifiers.push({ scheme: "bcpa_global_id", value: globalId });
  const seenReference = new Set();
  for (const sale of sales) {
    if (sale.clerk_reference && !seenReference.has(sale.clerk_reference)) {
      seenReference.add(sale.clerk_reference);
      identifiers.push({ scheme: "clerk_book_page", value: sale.clerk_reference });
    }
  }
  return identifiers;
}

/** Normalise one raw Broward parcel record into the canonical RecordSeal record shape. */
export function normaliseRecord(raw) {
  if (raw === null || typeof raw !== "object") {
    throw new TypeError("raw Broward record must be an object");
  }
  const row = raw.payload?.parcel;
  if (row === null || typeof row !== "object" || Array.isArray(row)) {
    throw new TypeError(`raw Broward record ${raw.id ?? "?"} has no payload.parcel`);
  }

  const sales = normaliseSales(row);
  const latestSale = sales.length ? sales[0] : null;

  return {
    record_id: raw.id,
    native_id: raw.native_id,
    source_id: raw.source_id,
    source_class: raw.source_class ?? "property",
    source_version: raw.source_version,
    jurisdiction: JURISDICTION,
    jurisdiction_name: JURISDICTION_NAME,
    fips: FIPS,
    record_type: latestSale ? latestSale.record_type : "unknown",
    folio: raw.native_id,
    parcel_no: trimOrNull(row.PARCELNO),
    folio_number: trimOrNull(row.FOLIO_NUMBER),
    global_id: trimOrNull(row.GLOBALID),
    parcel_type: normaliseInteger(row.PARCEL_TYP),
    use: {
      code: trimOrNull(row.USE_CODE),
      type: trimOrNull(row.USE_TYPE),
      market_area: trimOrNull(row.MARKET_AREA),
      millage_code: trimOrNull(row.MILLAGE_CODE),
      comb_split: trimOrNull(row.COMB_SPLIT),
    },
    owner: normaliseOwner(row),
    situs_address: normaliseSitus(row),
    legal_description: normaliseLegal(row),
    valuations: normaliseValuations(row),
    building: normaliseBuilding(row),
    sales,
    latest_sale: latestSale,
    clerk_references: sales
      .filter((sale) => sale.clerk_reference !== null)
      .map((sale) => ({
        sequence: sale.sequence,
        sale_date: sale.sale_date,
        deed_type: sale.deed_type,
        book: sale.book,
        page: sale.page,
        reference: sale.clerk_reference,
      })),
    bcpa_record_url: trimOrNull(row.HYPERLINK),
    identifiers: identifiersFor(raw, row, sales),
    provenance: {
      source_id: raw.source_id,
      source_version: raw.source_version,
      source_url: raw.source_url,
      retrieved_at: raw.retrieved_at,
      raw_sha256: raw.raw_sha256,
      licence_record_id: raw.licence_record_id,
      dataset_id: DATASET_ID,
      layer_id: LAYER_ID,
      source_row_sha256: sha256Hex(canonicalJson(row)),
    },
  };
}

export function normaliseRecords(rawRecords) {
  if (!Array.isArray(rawRecords)) throw new TypeError("rawRecords must be an array");
  return rawRecords.map(normaliseRecord);
}

/** Convenience: parse a Broward parcel bundle and return the normalised records. */
export function normaliseBrowardBundle(bundle, options = {}) {
  return normaliseRecords(parseBrowardParcels(bundle, options).records);
}
