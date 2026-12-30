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
  apn8,
  formatApn,
  normaliseAddress,
  normaliseApn,
  normaliseAssessorDate,
  normaliseAssessorYear,
  normaliseBaths,
  normaliseBedrooms,
  normaliseBoolean,
  normaliseDate,
  normaliseParcelRecord,
  normaliseParcelRecords,
  parseAndNormaliseParcelLines,
  parseParcelFeature,
  parseParcelLines,
  sha256Hex,
  stableStringify,
} from "../index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "..");
const REPO_ROOT = resolve(HERE, "../../../../..");
const FIXTURE_PATH = join(
  MODULE_DIR,
  "fixtures",
  "sd-arcc-parcel-lines-2026-12-30-slice.json",
);
const fixtureText = readFileSync(FIXTURE_PATH, "utf8");
const fixture = JSON.parse(fixtureText);
const fixtureSha = createHash("sha256").update(readFileSync(FIXTURE_PATH)).digest("hex");
const rawRecords = parseParcelLines(fixture);
const records = rawRecords.map(normaliseParcelRecord);
const byApn = Object.fromEntries(records.map((record) => [record.parcel.apn, record]));

test("fixture parses 3 real San Diego ARCC parcel rows into raw records with provenance", () => {
  assert.equal(rawRecords.length, 3);
  assert.deepEqual(
    rawRecords.map((record) => record.native_id),
    ["4982603900", "4982604500", "6782511200"],
  );
  for (const [index, raw] of rawRecords.entries()) {
    assert.equal(raw.schema, "recordseal.record.v1");
    assert.equal(raw.id, `${SOURCE_ID}:${raw.native_id}`);
    assert.equal(raw.source_id, SOURCE_ID);
    assert.equal(raw.source_class, "property");
    assert.equal(raw.source_version, SOURCE_VERSION);
    assert.equal(raw.jurisdiction, "US-CA-06073");
    assert.equal(raw.entity_type, "parcel");
    assert.equal(raw.source_dataset_id, `${DATASET.service_name}#${DATASET.layer_id}`);
    assert.equal(raw.retrieved_at, "2026-12-30T10:21:54Z");
    assert.match(raw.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(raw.licence_record_id, null);
    assert.equal(raw.content_type, "application/json");
    assert.equal(raw.storage_location, null);
    assert.equal(raw.promoted_at, null);
    assert.equal(
      raw.source_url,
      DATASET.query_url + `?where=APN%3D'${raw.native_id}'&outFields=*&returnGeometry=false&f=json`,
    );
    assert.deepEqual(raw.payload, fixture.features[index].attributes);
    assert.equal(raw.raw_sha256, sha256Hex(stableStringify(raw.payload)));
    for (const key of Object.keys(raw.payload)) {
      assert.equal(/^OWN_/.test(key), false, `owner field ${key} must not be stored`);
    }
  }
});

test("fixture omits owner name/address fields per AB 1785 and fixtures carry no OWN_ keys", () => {
  for (const feature of fixture.features) {
    for (const key of Object.keys(feature.attributes)) {
      assert.equal(/^OWN_/.test(key), false, `fixture contains owner field ${key}`);
    }
  }
  assert.ok(fixture.fields_excluded_by_policy.includes("OWN_NAME1"));
  assert.ok(fixture.fields_excluded_by_policy.includes("OWN_ADDR1"));
  assert.match(fixture.fields_excluded_note, /AB 1785/);
});

test("raw_sha256 is deterministic under payload key order, owner fields are stripped, and parsing accepts arrays/context", () => {
  const attributes = fixture.features[0].attributes;
  const reversed = Object.fromEntries(Object.entries(attributes).reverse());
  const fromFixture = parseParcelFeature(fixture.features[0], {
    retrieved_at: "2026-12-30T10:21:54Z",
  });
  const fromReversed = parseParcelFeature(reversed, {
    retrieved_at: "2026-12-30T10:21:54Z",
    source_version: "test-version",
  });
  assert.equal(fromReversed.raw_sha256, fromFixture.raw_sha256);
  assert.equal(fromReversed.source_version, "test-version");
  assert.equal(
    stableStringify({ b: 1, a: [2, { d: 4, c: 3 }] }),
    '{"a":[2,{"c":3,"d":4}],"b":1}',
  );

  const withOwner = parseParcelFeature(
    { ...attributes, OWN_NAME1: "SHOULD NOT BE STORED", OWN_ADDR1: "1 PRIVATE WAY" },
    { retrieved_at: "2026-12-30T10:21:54Z" },
  );
  assert.equal(withOwner.raw_sha256, fromFixture.raw_sha256);
  assert.equal("OWN_NAME1" in withOwner.payload, false);
  assert.equal("OWN_ADDR1" in withOwner.payload, false);

  const arrayParsed = parseParcelLines([fixture.features[0]], {
    retrieved_at: "2026-12-30T10:21:54Z",
  });
  assert.equal(arrayParsed.length, 1);
  assert.equal(arrayParsed[0].native_id, "4982603900");

  const attrsParsed = parseParcelLines(fixture.features[0].attributes, {
    retrieved_at: "2026-12-30T10:21:54Z",
  });
  assert.equal(attrsParsed[0].raw_sha256, fromFixture.raw_sha256);

  const overridden = parseParcelLines(fixture, {
    retrieved_at: "2026-12-31T00:00:00Z",
  });
  assert.equal(overridden[0].retrieved_at, "2026-12-31T00:00:00Z");
});

test("parser rejects rows without a valid APN or without retrieved_at", () => {
  assert.throws(
    () => parseParcelFeature({ attributes: { APN: "" } }, { retrieved_at: "2026-12-30T10:21:54Z" }),
    /missing or invalid APN/,
  );
  assert.throws(
    () => parseParcelFeature({ attributes: { APN: "49826039" } }, { retrieved_at: "2026-12-30T10:21:54Z" }),
    /missing or invalid APN/,
  );
  assert.throws(
    () => parseParcelFeature({ attributes: { APN: "1234567890123" } }, { retrieved_at: "2026-12-30T10:21:54Z" }),
    /missing or invalid APN/,
  );
  assert.throws(() => parseParcelFeature(fixture.features[0], {}), /retrieved_at/);
  assert.throws(() => parseParcelLines({}), /features array/);
});

test("normaliser produces parcel, improvements, valuation and deed fields for OBJECTID 1", () => {
  const record = byApn["4982603900"];
  assert.equal(record.schema, "recordseal.record.v1");
  assert.equal(record.record_id, `${SOURCE_ID}:4982603900`);
  assert.equal(record.source_id, SOURCE_ID);
  assert.equal(record.source_class, SOURCE_CLASS);
  assert.equal(record.jurisdiction, "US-CA-06073");
  assert.equal(record.jurisdiction_name, "San Diego County, California");
  assert.equal(record.fips, "06073");
  assert.equal(record.entity_type, "parcel");
  assert.equal(record.record_type, "parcel");

  assert.equal(record.parcel.apn, "4982603900");
  assert.equal(record.parcel.apn_formatted, "498-260-39-00");
  assert.equal(record.parcel.apn_8, "49826039");
  assert.equal(record.parcel.parcel_id, 13235);
  assert.equal(record.parcel.property_location, "1640 CHASE LN UNIT B EL CAJON CA 92020");
  assert.deepEqual(record.parcel.situs, {
    line1: "1640 CHASE LN UNIT B",
    house_number: "1640",
    fraction: null,
    pre_direction: null,
    street: "CHASE",
    suffix: "LN",
    post_direction: null,
    building: null,
    suite: "B",
    unit: "UNIT B",
    city: "EL CAJON",
    state: "CA",
    juris_code: "CN",
    zip5: "92020",
    zip: "92020-8306",
    formatted: "1640 CHASE LN UNIT B EL CAJON CA 92020",
  });
  assert.equal(record.parcel.legal_description, "PAR 2\\");
  assert.equal(record.parcel.acreage, 1.27);
  assert.equal(record.parcel.tax_status, "T");
  assert.equal(record.parcel.is_taxable, true);
  assert.equal(record.parcel.owner_occupied, true);
  assert.equal(record.parcel.transfer_number, "59093");
  assert.equal(record.parcel.assessment_zone, 1);
  assert.equal(record.parcel.land_use_code, 10);
  assert.equal(record.parcel.units, 2);
  assert.equal(record.parcel.submap, "PM03248");
  assert.equal(record.parcel.subname, "PARCEL MAP NO 03248");
  assert.equal(record.parcel.nucleus_zone_code, "10");
  assert.equal(record.parcel.nucleus_use_code, "109");
  assert.equal(record.parcel.overlay_juris, "CN");
  assert.equal(record.parcel.multi, false);
  assert.equal(record.parcel.location.x_coord, 6350492.6689);
  assert.equal(record.parcel.location.spatial_reference_wkid, 2230);

  assert.deepEqual(record.improvements, {
    year_effective: "1948",
    year_effective_raw: "48",
    total_living_area: 1467,
    bedrooms: 3,
    bedrooms_code: "003",
    bathrooms: 2,
    bathrooms_code: "020",
    addition_area: 63,
    garage_conversion: false,
    garage_stalls: 0,
    carport_stalls: 3,
    pool: false,
    par_view: true,
    usable_sq_feet: null,
    quality_class_shape: "D050D",
    nucleus_situs_from_nbr: 1640,
    nucleus_situs_thru_nbr: 0,
    nucleus_situs_thru_fraction: null,
  });

  assert.deepEqual(record.valuation, {
    land_value: 49921,
    improvement_value: 103755,
    total_value: 153676,
  });

  assert.deepEqual(record.deed, {
    recording_date: "2013-08-17",
    recording_date_raw: "081713",
    document_number: "906610",
    document_type_code: "3",
    source_fields: ["DOCTYPE", "DOCNMBR", "DOCDATE"],
    note: "Assessor last-recorded document reference only (DOCTYPE code, document number, MMDDYY date); no grantor/grantee, instrument label or lien detail in this source, and DOCTYPE is not mapped to a label.",
  });

  assert.deepEqual(record.identifiers, [
    { scheme: "apn", value: "4982603900" },
    { scheme: "apn_8", value: "49826039" },
    { scheme: "parcel_id", value: "13235" },
  ]);
});

test("fixture covers another deed year and a vacant commercial parcel with blank characteristics", () => {
  const row2 = byApn["4982604500"];
  assert.equal(row2.parcel.apn_formatted, "498-260-45-00");
  assert.equal(row2.parcel.situs.line1, "1590 E CHASE AVE");
  assert.equal(row2.parcel.situs.pre_direction, "E");
  assert.equal(row2.deed.recording_date, "1996-01-31");
  assert.equal(row2.deed.recording_date_raw, "013196");
  assert.equal(row2.deed.document_number, "047319");
  assert.equal(row2.deed.document_type_code, "1");
  assert.equal(row2.improvements.year_effective, "1940");
  assert.equal(row2.improvements.total_living_area, 1103);
  assert.equal(row2.improvements.bedrooms, 2);
  assert.equal(row2.improvements.bathrooms, 1);
  assert.equal(row2.improvements.garage_stalls, 2);
  assert.equal(row2.improvements.pool, false);
  assert.equal(row2.valuation.total_value, 355811);

  const row3 = byApn["6782511200"];
  assert.equal(row3.parcel.apn_formatted, "678-251-12-00");
  assert.equal(row3.parcel.situs.house_number, null);
  assert.equal(row3.parcel.situs.line1, "W BERNARDO CT");
  assert.equal(row3.parcel.situs.formatted, "W BERNARDO CT SAN DIEGO CA 92127");
  assert.equal(row3.parcel.situs.zip, "92127");
  assert.equal(row3.parcel.owner_occupied, null);
  assert.equal(row3.parcel.units, 0);
  assert.equal(row3.deed.recording_date, "2021-04-01");
  assert.equal(row3.deed.recording_date_raw, "040121");
  assert.equal(row3.deed.document_number, "250888");
  assert.equal(row3.deed.document_type_code, "1");
  assert.equal(row3.improvements.year_effective, null);
  assert.equal(row3.improvements.total_living_area, 0);
  assert.equal(row3.improvements.bedrooms, 0);
  assert.equal(row3.improvements.bathrooms, 0);
  assert.equal(row3.improvements.pool, null);
  assert.equal(row3.improvements.garage_conversion, null);
  assert.equal(row3.improvements.quality_class_shape, null);
  assert.equal(row3.valuation.land_value, 9163869);
  assert.equal(row3.valuation.improvement_value, 0);
  assert.equal(row3.valuation.total_value, 9163869);
});

test("normalised records carry answer-contract facts and raw provenance incl. coverage limitation", () => {
  for (const record of records) {
    assert.ok(Array.isArray(record.facts));
    assert.ok(record.facts.length >= 20);
    for (const fact of record.facts) {
      assert.equal(typeof fact.name, "string");
      assert.ok("value" in fact);
      assert.equal(fact.source_class, "property");
      assert.equal(fact.retrieved_at, "2026-12-30T10:21:54Z");
      assert.equal(fact.match_confidence, 1);
      assert.equal(
        Object.keys(fact).sort().join(","),
        "match_confidence,name,retrieved_at,source_class,value",
      );
    }
    const names = record.facts.map((fact) => fact.name);
    assert.ok(names.includes("parcel.apn"));
    assert.ok(names.includes("parcel.apn_formatted"));
    assert.ok(names.includes("deed.recording_date"));
    assert.ok(names.includes("deed.document_number"));
    assert.ok(names.includes("parcel.total_value"));
    assert.equal(
      names.some((name) => /owner/i.test(name)),
      false,
      "no owner facts may be emitted",
    );

    assert.equal(record.provenance.source_id, SOURCE_ID);
    assert.equal(record.provenance.native_id, record.native_id);
    assert.equal(
      record.provenance.source_url,
      rawRecords.find((raw) => raw.native_id === record.native_id).source_url,
    );
    assert.equal(
      record.provenance.raw_sha256,
      rawRecords.find((raw) => raw.native_id === record.native_id).raw_sha256,
    );
    assert.equal(record.provenance.retrieved_at, "2026-12-30T10:21:54Z");
    assert.equal(record.provenance.licence_record_id, null);
    assert.equal(record.provenance.promoted_at, null);
    assert.match(
      record.provenance.coverage_limitation,
      /No public bulk recorder feed/,
    );
    assert.match(record.provenance.coverage_limitation, /AB 1785/);
    assert.equal(record.coverage_limitation, record.provenance.coverage_limitation);

    assert.equal(record.conclusion, undefined);
    assert.equal("safe" in record, false);
    assert.equal("verdict" in record, false);
  }
  assert.equal(
    byApn["4982603900"].facts.find((fact) => fact.name === "deed.recording_date").value,
    "2013-08-17",
  );
  assert.equal(
    byApn["6782511200"].facts.find((fact) => fact.name === "deed.recording_date").value,
    "2021-04-01",
  );
});

test("normaliser helpers cover dates, APNs, addresses, years and codes", () => {
  assert.equal(normaliseAssessorDate("081713"), "2013-08-17");
  assert.equal(normaliseAssessorDate("013196"), "1996-01-31");
  assert.equal(normaliseAssessorDate("040121"), "2021-04-01");
  assert.equal(normaliseAssessorDate("022921"), null);
  assert.equal(normaliseAssessorDate("000000"), null);
  assert.equal(normaliseAssessorDate("not-a-date"), null);
  assert.equal(normaliseAssessorDate(null), null);

  assert.equal(normaliseDate("2026-12-30"), "2026-12-30");
  assert.equal(normaliseDate("20261230"), "2026-12-30");
  assert.equal(normaliseDate("2026-02-30"), null);
  assert.equal(normaliseDate(null), null);

  assert.equal(normaliseApn("4982603900"), "4982603900");
  assert.equal(normaliseApn("498-260-39-00"), "4982603900");
  assert.equal(normaliseApn("49826039"), null);
  assert.equal(normaliseApn("12345678901"), null);
  assert.equal(normaliseApn(" "), null);
  assert.equal(formatApn("4982603900"), "498-260-39-00");
  assert.equal(formatApn("498-260-39-00"), "498-260-39-00");
  assert.equal(apn8("4982603900"), "49826039");

  assert.equal(normaliseAssessorYear("48"), "1948");
  assert.equal(normaliseAssessorYear("40"), "1940");
  assert.equal(normaliseAssessorYear("05"), "2005");
  assert.equal(normaliseAssessorYear("  "), null);
  assert.equal(normaliseAssessorYear("0000"), null);
  assert.equal(normaliseAssessorYear("1973"), "1973");
  assert.equal(normaliseAssessorYear("7"), null);

  assert.equal(normaliseBedrooms("003"), 3);
  assert.equal(normaliseBedrooms("000"), 0);
  assert.equal(normaliseBedrooms("   "), null);
  assert.equal(normaliseBaths("020"), 2);
  assert.equal(normaliseBaths("011"), 1.1);
  assert.equal(normaliseBaths("005"), 0.5);
  assert.equal(normaliseBaths("000"), 0);
  assert.equal(normaliseBaths("  "), null);

  assert.equal(normaliseBoolean("Y"), true);
  assert.equal(normaliseBoolean("N"), false);
  assert.equal(normaliseBoolean(" "), null);

  assert.deepEqual(normaliseAddress({}), {
    line1: null,
    house_number: null,
    fraction: null,
    pre_direction: null,
    street: null,
    suffix: null,
    post_direction: null,
    building: null,
    suite: null,
    unit: null,
    city: null,
    state: null,
    juris_code: null,
    zip5: null,
    zip: null,
    formatted: null,
  });
});

test("parseAndNormaliseParcelLines matches parse + normalise", () => {
  const combined = parseAndNormaliseParcelLines(fixture);
  assert.deepEqual(combined, records);
  assert.deepEqual(normaliseParcelRecords(rawRecords), records);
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
  assert.equal(CATALOGUE_ENTRY.jurisdiction, "San Diego County, California");
  assert.equal(CATALOGUE_ENTRY.jurisdiction_level, "county");
  assert.equal(CATALOGUE_ENTRY.fips, "06073");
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
  assert.equal(typeof CATALOGUE_ENTRY.row_count, "number");
  assert.equal(CATALOGUE_ENTRY.last_fetched, fixture.retrieved_at);
  assert.equal(CATALOGUE_ENTRY.slice_path, "apps/recordseal/sources/us-ca-sandiego/fixtures/sd-arcc-parcel-lines-2026-12-30-slice.json");
  assert.equal(resolve(REPO_ROOT, CATALOGUE_ENTRY.slice_path), FIXTURE_PATH);
  assert.equal(CATALOGUE_ENTRY.slice_rows, fixture.features.length);
  assert.equal(CATALOGUE_ENTRY.slice_sha256, fixtureSha);
  assert.equal(CATALOGUE_ENTRY.snapshot_sha256, null);
  assert.equal(CATALOGUE_ENTRY.snapshot_path, null);
  assert.equal(CATALOGUE_ENTRY.snapshot_bytes, null);
  assert.match(CATALOGUE_ENTRY.snapshot_note, /no full snapshot staged/);
  assert.match(CATALOGUE_ENTRY.snapshot_note, /AB 1785/);
  assert.match(CATALOGUE_ENTRY.notes, /Official Record Search/);
  assert.match(CATALOGUE_ENTRY.notes, /AB 1785/);
  assert.match(CATALOGUE_ENTRY.notes, /DOCTYPE/);
  assert.match(CATALOGUE_ENTRY.licence_summary, /terms_not_read/);
  assert.match(CATALOGUE_ENTRY.licence_summary, /AB 1785/);

  assert.equal(RECORDER.online_index_available, true);
  assert.equal(RECORDER.apn_search_online, false);
  assert.equal(RECORDER.bulk_available, false);
  assert.match(RECORDER.quotes.apn_search_removed, /Assembly Bill 1785/);
  assert.match(RECORDER.quotes.apn_search_removed, /no longer available in our online/);
  assert.match(RECORDER.quotes.official_records_index, /arcc-acclaim\.sdcounty\.ca\.gov/);
  assert.match(RECORDER.coverage_limitation, /No public bulk recorder feed/);
  assert.match(LICENCE.quotes.arcc_disclaimer, /does not warrant/);
  assert.match(LICENCE.quotes.sangis_ab1785, /AB1785/);
  assert.ok(LICENCE.flags.some((flag) => flag.includes("OWNER_FIELDS_NOT_EMITTED")));
});
