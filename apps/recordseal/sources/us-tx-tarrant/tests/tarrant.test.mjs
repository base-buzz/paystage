import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  CATALOGUE_ENTRY,
  DATASET,
  LICENCE,
  RECORDER,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
  normaliseAccountNum,
  normaliseAddress,
  normaliseBoolean,
  normaliseDate,
  normaliseDeedReference,
  normaliseInstrumentNo,
  normaliseObjectId,
  normaliseParcelRecord,
  normaliseParcelRecords,
  normalisePidn,
  normaliseTaxpin,
  normaliseYear,
  parseAndNormaliseParcelRows,
  parseParcelFeature,
  parseParcelRows,
  sha256Hex,
  stableStringify,
} from "../index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "..");
const FIXTURE_PATH = join(
  MODULE_DIR,
  "fixtures",
  "tad-parcelview-2026-12-30-slice.json",
);
const fixtureText = readFileSync(FIXTURE_PATH, "utf8");
const fixture = JSON.parse(fixtureText);
const fixtureSha = createHash("sha256").update(readFileSync(FIXTURE_PATH)).digest("hex");
const rawRecords = parseParcelRows(fixture);
const records = rawRecords.map(normaliseParcelRecord);
const byTaxpin = Object.fromEntries(records.map((record) => [record.parcel.taxpin, record]));

test("fixture parses 3 real TAD OD_ParcelView rows into raw records with provenance", () => {
  assert.equal(rawRecords.length, 3);
  assert.deepEqual(
    rawRecords.map((record) => record.native_id),
    ["1", "2", "3"],
  );
  assert.deepEqual(
    rawRecords.map((record) => record.id),
    [`${SOURCE_ID}:1`, `${SOURCE_ID}:2`, `${SOURCE_ID}:3`],
  );
  for (const [index, raw] of rawRecords.entries()) {
    assert.equal(raw.schema, "recordseal.record.v1");
    assert.equal(raw.source_id, SOURCE_ID);
    assert.equal(raw.source_class, "property");
    assert.equal(raw.source_version, SOURCE_VERSION);
    assert.equal(raw.jurisdiction, "US-TX-48439");
    assert.equal(raw.entity_type, "parcel");
    assert.equal(raw.source_dataset_id, DATASET.arcgis_item_id);
    assert.equal(raw.retrieved_at, "2026-12-30T14:17:35Z");
    assert.match(raw.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(raw.licence_record_id, null);
    assert.equal(raw.content_type, "application/json");
    assert.equal(raw.storage_location, null);
    assert.equal(raw.promoted_at, null);
    assert.equal(
      raw.source_url,
      DATASET.query_url + `?where=OBJECTID%3D${raw.native_id}&outFields=*&returnGeometry=false&f=json`,
    );
    assert.deepEqual(raw.payload, fixture.features[index].attributes);
    assert.equal(raw.raw_sha256, sha256Hex(stableStringify(raw.payload)));
  }
  assert.equal(fixture.retrieved_at, "2026-12-30T14:17:35Z");
  assert.equal(fixture.row_count, 758709);
  assert.equal(fixture.features.length, 3);
});

test("fixture omits owner name/address fields and the parser strips Owner_*/OWNER_* keys", () => {
  for (const feature of fixture.features) {
    for (const key of Object.keys(feature.attributes)) {
      assert.equal(
        /^(?:Owner_|OWNER_)/.test(key),
        false,
        `fixture contains owner field ${key}`,
      );
    }
  }
  assert.ok(fixture.fields_excluded_by_policy.includes("Owner_Name"));
  assert.ok(fixture.fields_excluded_by_policy.includes("Owner_Address"));
  assert.match(fixture.fields_excluded_note, /Owner name and mailing-address/);

  const attributesWithOwner = {
    ...fixture.features[0].attributes,
    Owner_Name: "SAMPLE OWNER",
    Owner_Address: "b'1 EXAMPLE ST'",
    Owner_CityState: "FORT WORTH, TX",
    OWNER_ZIP: "76102-0001",
    OWNER_ZIP4: "0001",
    Owner_CRRT: "",
  };
  const withOwner = parseParcelFeature(
    { attributes: attributesWithOwner },
    { retrieved_at: "2026-12-30T14:17:35Z" },
  );
  const withoutOwner = parseParcelFeature(fixture.features[0], {
    retrieved_at: "2026-12-30T14:17:35Z",
  });
  assert.equal(withOwner.raw_sha256, withoutOwner.raw_sha256);
  assert.deepEqual(withOwner.payload, withoutOwner.payload);
  for (const key of Object.keys(withOwner.payload)) {
    assert.equal(/^(?:Owner_|OWNER_)/.test(key), false);
  }
});

test("parseParcelRows accepts response, array, feature and attributes inputs and overrides context", () => {
  const context = { retrieved_at: "2026-12-30T15:00:00Z" };
  const fromArray = parseParcelRows(fixture.features, context);
  assert.equal(fromArray.length, 3);
  assert.equal(fromArray[0].retrieved_at, "2026-12-30T15:00:00Z");

  const fromFeature = parseParcelRows(fixture.features[0], context);
  assert.equal(fromFeature.length, 1);
  assert.equal(fromFeature[0].native_id, "1");

  const fromAttributes = parseParcelRows(fixture.features[1].attributes, context);
  assert.equal(fromAttributes.length, 1);
  assert.equal(fromAttributes[0].native_id, "2");

  const overridden = parseParcelRows(fixture, {
    retrieved_at: "2026-12-30T15:00:00Z",
    source_version: "test-version",
    source_url: "https://example.test/row",
    licence_record_id: "lic-1",
    storage_location: "s3://bucket/key",
    promoted_at: "2026-12-30T16:00:00Z",
  });
  assert.equal(overridden[0].source_version, "test-version");
  assert.equal(overridden[0].source_url, "https://example.test/row");
  assert.equal(overridden[0].licence_record_id, "lic-1");
  assert.equal(overridden[0].storage_location, "s3://bucket/key");
  assert.equal(overridden[0].promoted_at, "2026-12-30T16:00:00Z");

  assert.throws(() => parseParcelFeature(fixture.features[0], {}), /retrieved_at/);
  assert.throws(
    () => parseParcelFeature(fixture.features[0], { retrieved_at: "not-a-date" }),
    /retrieved_at/,
  );
  assert.throws(
    () =>
      parseParcelFeature(
        { attributes: { ...fixture.features[0].attributes, OBJECTID: 0 } },
        { retrieved_at: "2026-12-30T14:17:35Z" },
      ),
    /OBJECTID/,
  );
  assert.throws(
    () =>
      parseParcelFeature(
        { attributes: { ...fixture.features[0].attributes, TAXPIN: "" } },
        { retrieved_at: "2026-12-30T14:17:35Z" },
      ),
    /TAXPIN/,
  );
  assert.throws(
    () =>
      parseParcelFeature(
        { attributes: { ...fixture.features[0].attributes, Account_Num: 0 } },
        { retrieved_at: "2026-12-30T14:17:35Z" },
      ),
    /Account_Num/,
  );
  assert.throws(
    () =>
      parseParcelFeature(
        { attributes: { ...fixture.features[0].attributes, PIDN: "" } },
        { retrieved_at: "2026-12-30T14:17:35Z" },
      ),
    /PIDN/,
  );
  assert.throws(() => parseParcelRows({ nope: true }), /input must be/);
});

test("normalised records carry the canonical parcel, appraisal, improvements, valuation and deed shape", () => {
  assert.equal(records.length, 3);
  const first = byTaxpin["25425-1-16"];
  assert.equal(first.schema, "recordseal.record.v1");
  assert.equal(first.record_id, `${SOURCE_ID}:1`);
  assert.equal(first.native_id, "1");
  assert.equal(first.source_id, SOURCE_ID);
  assert.equal(first.source_class, "property");
  assert.equal(first.source_version, SOURCE_VERSION);
  assert.equal(first.jurisdiction, "US-TX-48439");
  assert.equal(first.jurisdiction_name, "Tarrant County, Texas");
  assert.equal(first.fips, "48439");
  assert.equal(first.entity_type, "parcel");
  assert.equal(first.record_type, "parcel");

  assert.deepEqual(first.parcel, {
    objectid: 1,
    taxpin: "25425-1-16",
    pidn: "25425-1-16",
    account_num: 1711164,
    rp: "R",
    record_type: "AAAA",
    sequence_no: 0,
    property_class: "A",
    state_use_code: "A",
    tad_map: "2072-424",
    mapsco: "051K",
    property_location: "5028 LAKE VIEW CIR",
    situs: {
      line1: "5028 LAKE VIEW CIR",
      house_number: "5028",
      street: "LAKE VIEW CIR",
      formatted: "5028 LAKE VIEW CIR",
    },
    legal_description: "MEADOW LAKES ADDITION Block 1 Lot 16",
    acres: 0.246158,
    calculated_acreage: 0.2461589,
    county_code: 220,
    city_code: 18,
    school_code: 902,
    special_district_count: null,
    special_district_codes: [224, 225],
    special_district_codes_raw: [],
    gis_link: "25425-1-16",
    from_accounts: null,
    arb_indicator: null,
    overlap_flag: null,
  });

  assert.deepEqual(first.appraisal, {
    year: 2026,
    date: "2026-01-01",
    date_raw: "2026-01-01",
    notice_date: "2026-04-15",
    notice_date_raw: 1776229200000,
  });

  assert.deepEqual(first.improvements, {
    year_built: 1983,
    year_built_raw: "1983",
    living_area: 2623,
    bedrooms: null,
    bedrooms_raw: null,
    bathrooms: null,
    bathrooms_raw: null,
    garage_capacity: null,
    garage_capacity_raw: null,
    pool: false,
    central_heat: null,
    central_air: null,
    structure_count: null,
    structure_count_raw: null,
    land_acres: 0.2461,
    land_sqft: 10722,
    ag_code: null,
    ag_acres: null,
    ag_acres_raw: null,
    ag_value: 0,
  });

  assert.deepEqual(first.valuation, {
    land_value: 76083,
    improvement_value: 364223,
    total_value: 440306,
    appraised_value: 440306,
  });

  assert.deepEqual(first.deed, {
    recording_date: "2014-03-27",
    recording_date_raw: "2014-03-27",
    deed_book: null,
    deed_book_raw: "0000000",
    deed_page: null,
    deed_page_raw: "0000000",
    instrument_number: "D214061302",
    source_fields: ["Deed_Date", "DEED_BOOK", "DEED_PAGE", "Instrument_No"],
    note: "TAD last-recorded deed reference only (Deed_Date, DEED_BOOK, DEED_PAGE, Instrument_No); no grantor/grantee, instrument type label or lien detail in this source.",
  });

  assert.deepEqual(first.identifiers, [
    { scheme: "taxpin", value: "25425-1-16" },
    { scheme: "pidn", value: "25425-1-16" },
    { scheme: "tad_account_num", value: "1711164" },
    { scheme: "arcgis_objectid", value: "1" },
  ]);

  assert.equal(first.provenance.source_id, SOURCE_ID);
  assert.equal(first.provenance.source_class, "property");
  assert.equal(first.provenance.source_version, SOURCE_VERSION);
  assert.equal(first.provenance.jurisdiction, "US-TX-48439");
  assert.equal(first.provenance.native_id, "1");
  assert.equal(first.provenance.source_dataset_id, DATASET.arcgis_item_id);
  assert.equal(first.provenance.retrieved_at, "2026-12-30T14:17:35Z");
  assert.equal(first.provenance.raw_sha256, rawRecords[0].raw_sha256);
  assert.equal(first.provenance.licence_record_id, null);
  assert.equal(first.provenance.coverage_limitation, RECORDER.coverage_limitation);
  assert.equal(first.coverage_limitation, RECORDER.coverage_limitation);
  assert.match(first.coverage_limitation, /tarrant\.tx\.publicsearch\.us/);
  assert.match(first.coverage_limitation, /paid Central Library process/);

  assert.equal(first.facts.length, 37);
  for (const fact of first.facts) {
    assert.equal(fact.source_class, "property");
    assert.equal(fact.retrieved_at, "2026-12-30T14:17:35Z");
    assert.equal(fact.match_confidence, 1);
  }
  const facts = Object.fromEntries(first.facts.map((fact) => [fact.name, fact.value]));
  assert.equal(facts["parcel.taxpin"], "25425-1-16");
  assert.equal(facts["parcel.account_num"], 1711164);
  assert.equal(facts["parcel.property_location"], "5028 LAKE VIEW CIR");
  assert.equal(facts["parcel.legal_description"], "MEADOW LAKES ADDITION Block 1 Lot 16");
  assert.equal(facts["parcel.year_built"], 1983);
  assert.equal(facts["parcel.pool"], false);
  assert.equal(facts["parcel.total_value"], 440306);
  assert.equal(facts["deed.recording_date"], "2014-03-27");
  assert.equal(facts["deed.deed_book"], null);
  assert.equal(facts["deed.instrument_number"], "D214061302");
});

test("fixture covers two deed book/page rows and a zero-padded electronic instrument", () => {
  const second = byTaxpin["25425-1-18"];
  assert.equal(second.parcel.account_num, 1711180);
  assert.equal(second.appraisal.year, 2026);
  assert.equal(second.improvements.year_built, 1983);
  assert.equal(second.improvements.pool, true);
  assert.equal(second.valuation.total_value, 452671);
  assert.deepEqual(second.deed, {
    recording_date: "1983-02-25",
    recording_date_raw: "1983-02-25",
    deed_book: "7762",
    deed_book_raw: "0007762",
    deed_page: "1865",
    deed_page_raw: "0001865",
    instrument_number: "00077620001865",
    source_fields: ["Deed_Date", "DEED_BOOK", "DEED_PAGE", "Instrument_No"],
    note: "TAD last-recorded deed reference only (Deed_Date, DEED_BOOK, DEED_PAGE, Instrument_No); no grantor/grantee, instrument type label or lien detail in this source.",
  });

  const third = byTaxpin["25425-1-20"];
  assert.equal(third.parcel.account_num, 1711202);
  assert.equal(third.improvements.year_built, 1982);
  assert.equal(third.improvements.living_area, 2277);
  assert.equal(third.valuation.land_value, 76148);
  assert.equal(third.valuation.improvement_value, 366274);
  assert.equal(third.valuation.total_value, 442422);
  assert.equal(third.deed.recording_date, "1996-12-01");
  assert.equal(third.deed.deed_book, "12600");
  assert.equal(third.deed.deed_book_raw, "0012600");
  assert.equal(third.deed.deed_page, "2000");
  assert.equal(third.deed.deed_page_raw, "0002000");
  assert.equal(third.deed.instrument_number, "00126000002000");
});

test("normalised records never carry owner fields, owner names or owner mailing addresses", () => {
  const serialised = JSON.stringify(records);
  assert.equal(/Owner_Name|Owner_Address|Owner_CityState|OWNER_ZIP|OWNER_ZIP4|Owner_CRRT/.test(serialised), false);
  assert.equal(/GERALD|DENISE JAMES|JOHN W|JANET P WOOD|STAFFORD DENISE/.test(serialised), false);
  assert.equal(/NORTH RICHLAND HILLS|b\\?'/.test(serialised), false);
  for (const record of records) {
    for (const fact of record.facts) {
      assert.equal(/owner/i.test(fact.name), false);
    }
  }
});

test("normaliseParcelRecord rejects malformed raw records", () => {
  assert.throws(() => normaliseParcelRecord(null), /raw record must be an object/);
  assert.throws(() => normaliseParcelRecord({}), /missing payload/);
  assert.throws(
    () => normaliseParcelRecord({ ...rawRecords[0], source_id: "other" }),
    /source_id/,
  );
  assert.throws(
    () => normaliseParcelRecord({ ...rawRecords[0], native_id: "abc" }),
    /native_id/,
  );
  assert.throws(
    () => normaliseParcelRecord({ ...rawRecords[0], retrieved_at: "nope" }),
    /retrieved_at/,
  );
  assert.throws(
    () => normaliseParcelRecord({ ...rawRecords[0], raw_sha256: "xx" }),
    /raw_sha256/,
  );
  assert.throws(
    () =>
      normaliseParcelRecord({
        ...rawRecords[0],
        payload: { ...rawRecords[0].payload, TAXPIN: "" },
      }),
    /TAXPin|TAXPIN/,
  );
  assert.throws(
    () =>
      normaliseParcelRecord({
        ...rawRecords[0],
        payload: { ...rawRecords[0].payload, Account_Num: 0 },
      }),
    /Account_Num/,
  );
  assert.throws(() => normaliseParcelRecords("nope"), /array/);
});

test("normaliser helpers cover identifiers, dates (Central time), codes, numbers, booleans and addresses", () => {
  assert.equal(normaliseTaxpin(" 25425-1-16 "), "25425-1-16");
  assert.equal(normaliseTaxpin("7515c"), "7515C");
  assert.equal(normaliseTaxpin("$bad"), null);
  assert.equal(normaliseTaxpin(" "), null);

  assert.equal(normalisePidn("25425----1---16"), "25425-1-16");
  assert.equal(normalisePidn(" -7515C---S--1212 "), "7515C-S-1212");
  assert.equal(normalisePidn("    "), null);

  assert.equal(normaliseAccountNum(1711164), 1711164);
  assert.equal(normaliseAccountNum("1711164"), 1711164);
  assert.equal(normaliseAccountNum(0), null);
  assert.equal(normaliseAccountNum(null), null);
  assert.equal(normaliseObjectId(1), 1);
  assert.equal(normaliseObjectId(-1), null);
  assert.equal(normaliseObjectId(1.5), null);

  assert.equal(normaliseDeedReference("0000000"), null);
  assert.equal(normaliseDeedReference("0007762"), "7762");
  assert.equal(normaliseDeedReference("0123456"), "123456");
  assert.equal(normaliseDeedReference(""), null);
  assert.equal(normaliseInstrumentNo(" d214061302 "), "D214061302");
  assert.equal(normaliseInstrumentNo("  "), null);

  // 2026-01-01T00:00Z is still 31 Dec 2025 in Chicago (CST).
  assert.equal(normaliseDate(Date.UTC(2026, 0, 1)), "2025-12-31");
  assert.equal(normaliseDate(1776229200000), "2026-04-15");
  assert.equal(normaliseDate("2014-03-27"), "2014-03-27");
  assert.equal(normaliseDate("2026-01-01T05:00:00Z"), "2026-01-01");
  assert.equal(normaliseDate("20261230"), "2026-12-30");
  assert.equal(normaliseDate("2026-02-30"), null);
  assert.equal(normaliseDate("not-a-date"), null);
  assert.equal(normaliseDate(null), null);

  assert.equal(normaliseYear(1983), 1983);
  assert.equal(normaliseYear("0"), null);
  assert.equal(normaliseYear(900), null);
  assert.equal(normaliseBoolean("Y"), true);
  assert.equal(normaliseBoolean("N"), false);
  assert.equal(normaliseBoolean(" "), null);

  assert.deepEqual(normaliseAddress({ Situs_Address: "5028  LAKE VIEW CIR" }), {
    line1: "5028 LAKE VIEW CIR",
    house_number: "5028",
    street: "LAKE VIEW CIR",
    formatted: "5028 LAKE VIEW CIR",
  });
  assert.deepEqual(normaliseAddress({ Situs_Address: "TRACT 12" }), {
    line1: "TRACT 12",
    house_number: null,
    street: "TRACT 12",
    formatted: "TRACT 12",
  });
  assert.equal(normaliseAddress({}).formatted, null);
});

test("parseAndNormaliseParcelRows matches parse + normalise", () => {
  const combined = parseAndNormaliseParcelRows(fixture);
  assert.deepEqual(combined, records);
});

test("catalogue entry matches catalogue.v1 fields and the fixture on disk", () => {
  const requiredKeys = [
    "source_id",
    "jurisdiction",
    "jurisdiction_level",
    "fips",
    "fips_level",
    "fips_note",
    "category",
    "source_name",
    "url",
    "access_method",
    "format",
    "update_frequency",
    "terms_url",
    "licence_summary",
    "licence_status",
    "crawlable_without_login",
    "staged_status",
    "row_count",
    "row_count_note",
    "last_fetched",
    "snapshot_sha256",
    "snapshot_path",
    "snapshot_bytes",
    "slice_path",
    "slice_sha256",
    "slice_rows",
    "snapshot_note",
    "provenance",
    "notes",
  ];
  assert.deepEqual(Object.keys(CATALOGUE_ENTRY), requiredKeys);
  assert.match(CATALOGUE_ENTRY.source_id, /^[a-z0-9][a-z0-9._-]*$/);
  assert.equal(CATALOGUE_ENTRY.source_id, SOURCE_ID);
  assert.equal(CATALOGUE_ENTRY.jurisdiction, "Tarrant County, Texas");
  assert.equal(CATALOGUE_ENTRY.jurisdiction_level, "county");
  assert.equal(CATALOGUE_ENTRY.fips, "48439");
  assert.equal(CATALOGUE_ENTRY.fips_level, "county");
  assert.equal(CATALOGUE_ENTRY.category, "property");
  assert.equal(CATALOGUE_ENTRY.access_method, "api");
  assert.equal(CATALOGUE_ENTRY.format, "json");
  assert.equal(CATALOGUE_ENTRY.update_frequency, "unknown");
  assert.equal(CATALOGUE_ENTRY.licence_status, "terms_not_read");
  assert.equal(CATALOGUE_ENTRY.staged_status, "slice_staged");
  assert.equal(CATALOGUE_ENTRY.crawlable_without_login, true);
  assert.match(CATALOGUE_ENTRY.url, /^https:\/\//);
  assert.match(CATALOGUE_ENTRY.terms_url, /^https:\/\//);
  assert.equal(CATALOGUE_ENTRY.terms_url, LICENCE.terms_url);
  assert.equal(CATALOGUE_ENTRY.row_count, DATASET.row_count);
  assert.equal(CATALOGUE_ENTRY.row_count, 758709);
  assert.equal(CATALOGUE_ENTRY.last_fetched, fixture.retrieved_at);
  assert.equal(
    CATALOGUE_ENTRY.slice_path,
    "apps/recordseal/sources/us-tx-tarrant/fixtures/tad-parcelview-2026-12-30-slice.json",
  );
  assert.equal(CATALOGUE_ENTRY.slice_rows, fixture.features.length);
  assert.equal(CATALOGUE_ENTRY.slice_sha256, fixtureSha);
  assert.equal(CATALOGUE_ENTRY.snapshot_sha256, null);
  assert.equal(CATALOGUE_ENTRY.snapshot_path, null);
  assert.equal(CATALOGUE_ENTRY.snapshot_bytes, null);
  assert.match(CATALOGUE_ENTRY.snapshot_note, /no full snapshot staged/);
  assert.match(CATALOGUE_ENTRY.notes, /tarrant\.tx\.publicsearch\.us/);
  assert.match(CATALOGUE_ENTRY.notes, /paid Central Library process/);
  assert.match(CATALOGUE_ENTRY.notes, /TAXPIN is not unique/);
  assert.match(CATALOGUE_ENTRY.licence_summary, /informational-purposes disclaimer/i);

  assert.equal(RECORDER.online_index_available, false);
  assert.equal(RECORDER.online_index_blocked, true);
  assert.equal(RECORDER.countyfusion_requires_login, true);
  assert.equal(RECORDER.bulk_available, false);
  assert.equal(RECORDER.bulk_paid_process, true);
  assert.match(RECORDER.quotes.bulk_data_paid, /817-884-1069/);
  assert.match(RECORDER.quotes.online_search_blocked, /HTTP 403/);
  assert.match(RECORDER.coverage_limitation, /no grantor\/grantee/i);

  assert.equal(LICENCE.flags.length, 4);
  assert.match(LICENCE.quotes.item_license_info, /informational purposes only/);
  assert.match(LICENCE.licence_summary, /terms_not_read/);
});
