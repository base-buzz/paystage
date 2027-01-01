import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  CATALOGUE_ENTRY,
  DATASETS,
  LICENCE,
  RECORDER,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
  formatPin,
  normaliseAddress,
  normaliseDate,
  normaliseDeedRecord,
  normaliseNumber,
  normalisePin,
  normaliseRecords,
  parseAndNormaliseBundle,
  parseAssessorValue,
  parseAssessorValues,
  parseBundle,
  parseParcelAddress,
  parseParcelAddresses,
  parseRecorderDocument,
  parseRecorderDocuments,
  pin10,
  sha256Hex,
  stableStringify,
} from "../index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "..");
const REPO_ROOT = resolve(HERE, "../../../../..");
const FIXTURE_PATH = join(
  MODULE_DIR,
  "fixtures",
  "cook-assessor-recorder-2026-12-30-slice.json",
);
const fixtureText = readFileSync(FIXTURE_PATH, "utf8");
const fixture = JSON.parse(fixtureText);
const fixtureSha = createHash("sha256")
  .update(readFileSync(FIXTURE_PATH))
  .digest("hex");
const rawRecords = parseBundle(fixture);
const records = normaliseRecords(rawRecords);
const parcels = records.filter((record) => record.entity_type === "parcel");
const deeds = records.filter((record) => record.entity_type === "deed");
const parcelByPin = Object.fromEntries(parcels.map((record) => [record.parcel.pin, record]));
const deedByNumber = Object.fromEntries(deeds.map((record) => [record.deed.document_number, record]));

test("fixture parses into 3 parcel, 3 parcel_address and 4 deed raw records with provenance", () => {
  assert.equal(rawRecords.length, 10);
  assert.deepEqual(
    rawRecords.map((record) => record.entity_type),
    [
      "parcel",
      "parcel",
      "parcel",
      "parcel_address",
      "parcel_address",
      "parcel_address",
      "deed",
      "deed",
      "deed",
      "deed",
    ],
  );
  assert.deepEqual(
    rawRecords.filter((r) => r.entity_type === "parcel").map((r) => r.native_id),
    ["10362210330000:2026", "17301140360000:2026", "25212210020000:2026"],
  );
  assert.deepEqual(
    rawRecords.filter((r) => r.entity_type === "deed").map((r) => r.native_id),
    ["1508656188", "1414954071", "1508629021", "1508625000"],
  );

  for (const raw of rawRecords) {
    assert.equal(raw.schema, "recordseal.record.v1");
    assert.equal(raw.source_id, SOURCE_ID);
    assert.equal(raw.source_class, "property");
    assert.equal(raw.source_version, SOURCE_VERSION);
    assert.equal(raw.jurisdiction, "US-IL-17031");
    assert.equal(raw.retrieved_at, "2026-12-30T14:19:47Z");
    assert.match(raw.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(raw.licence_record_id, null);
    assert.equal(raw.content_type, "application/json");
    assert.equal(raw.storage_location, null);
    assert.equal(raw.promoted_at, null);
    assert.equal(raw.raw_sha256, sha256Hex(stableStringify(raw.payload)));
    assert.match(raw.source_url, /^https:\/\/datacatalog\.cookcountyil\.gov\/resource\//);
  }
  assert.equal(rawRecords[0].source_dataset_id, DATASETS.assessed_values.id);
  assert.equal(rawRecords[3].source_dataset_id, DATASETS.parcel_addresses.id);
  assert.equal(rawRecords[6].source_dataset_id, DATASETS.recorder_bulk.id);
  assert.equal(
    rawRecords[0].source_url,
    `${DATASETS.assessed_values.url}?pin=10362210330000&year=2026`,
  );
  assert.equal(
    rawRecords[6].source_url,
    `${DATASETS.recorder_bulk.url}?document_number=1508656188`,
  );
});

test("fixture and parser never keep owner or mailing name/address fields", () => {
  for (const row of fixture.parcel_addresses) {
    for (const key of Object.keys(row)) {
      assert.equal(/^(?:mail_address_|owner_address_)/.test(key), false, `fixture contains ${key}`);
    }
  }
  assert.ok(fixture.fields_excluded_by_policy.includes("mail_address_name"));
  assert.ok(fixture.fields_excluded_by_policy.includes("owner_address_name"));
  assert.match(fixture.fields_excluded_note, /Owner and mailing/);

  const base = parseParcelAddress(fixture.parcel_addresses[0], {
    retrieved_at: "2026-12-30T14:19:47Z",
  });
  const withPii = parseParcelAddress(
    {
      ...fixture.parcel_addresses[0],
      mail_address_name: "SHOULD NOT BE STORED",
      mail_address_full: "1 PRIVATE WAY",
      owner_address_name: "SHOULD NOT BE STORED",
      owner_address_full: "1 PRIVATE WAY",
    },
    { retrieved_at: "2026-12-30T14:19:47Z" },
  );
  assert.equal(withPii.raw_sha256, base.raw_sha256);
  for (const payload of [base.payload, withPii.payload]) {
    for (const key of Object.keys(payload)) {
      assert.equal(/^(?:mail_address_|owner_address_)/.test(key), false, `parser kept ${key}`);
    }
  }
  for (const record of records) {
    assert.equal(/SHOULD NOT BE STORED/.test(JSON.stringify(record)), false);
    assert.equal("mail_address_name" in record, false);
    assert.equal("owner_address_name" in record, false);
  }
});

test("raw_sha256 is deterministic under key order and parsing accepts arrays/context", () => {
  const row = fixture.assessed_values[0];
  const reversed = Object.fromEntries(Object.entries(row).reverse());
  const fromRow = parseAssessorValue(row, {
    retrieved_at: "2026-12-30T14:19:47Z",
  });
  const fromReversed = parseAssessorValue(reversed, {
    retrieved_at: "2026-12-30T14:19:47Z",
    source_version: "test-version",
  });
  assert.equal(fromReversed.raw_sha256, fromRow.raw_sha256);
  assert.equal(fromReversed.source_version, "test-version");
  assert.equal(
    stableStringify({ b: 1, a: [2, { d: 4, c: 3 }] }),
    '{"a":[2,{"c":3,"d":4}],"b":1}',
  );

  assert.equal(parseAssessorValues([row], { retrieved_at: "2026-12-30T14:19:47Z" }).length, 1);
  assert.equal(
    parseAssessorValues({ assessed_values: [row], retrieved_at: "2026-12-30T14:19:47Z" })[0]
      .raw_sha256,
    fromRow.raw_sha256,
  );
  assert.equal(
    parseParcelAddresses([fixture.parcel_addresses[0]], { retrieved_at: "2026-12-30T14:19:47Z" })
      .length,
    1,
  );
  assert.equal(
    parseRecorderDocuments([fixture.recorder_deeds[0]], { retrieved_at: "2026-12-30T14:19:47Z" })
      .length,
    1,
  );
  assert.equal(
    parseRecorderDocument(fixture.recorder_deeds[0], { retrieved_at: "2026-12-30T14:19:47Z" })
      .native_id,
    "1508656188",
  );
  assert.equal(
    parseBundle(fixture, { retrieved_at: "2026-12-31T00:00:00Z" })[0].retrieved_at,
    "2026-12-31T00:00:00Z",
  );
});

test("parser rejects invalid PINs, years, document fields and missing retrieved_at", () => {
  const at = "2026-12-30T14:19:47Z";
  assert.throws(
    () => parseAssessorValue({ pin: "123", year: "2026" }, { retrieved_at: at }),
    /invalid 14-digit PIN/,
  );
  assert.throws(
    () => parseAssessorValue({ pin: "10362210330000", year: "26" }, { retrieved_at: at }),
    /invalid year/,
  );
  assert.throws(
    () => parseParcelAddress({ pin: "10362210330000", year: "" }, { retrieved_at: at }),
    /invalid year/,
  );
  assert.throws(
    () =>
      parseRecorderDocument(
        { pin: "10-36-221-033-0000", document_number: "", document_type: "DEED" },
        { retrieved_at: at },
      ),
    /missing document_number/,
  );
  assert.throws(
    () =>
      parseRecorderDocument(
        { pin: "10-36-221-033-0000", document_number: "1", document_type: "" },
        { retrieved_at: at },
      ),
    /missing document_type/,
  );
  assert.throws(
    () => parseAssessorValue({ pin: "10362210330000", year: "2026" }, {}),
    /retrieved_at/,
  );
  assert.throws(() => parseBundle({}), /at least one of/);
});

test("normaliser emits canonical parcel records with assessed values and situs address", () => {
  assert.equal(parcels.length, 3);
  const record = parcelByPin["10362210330000"];
  assert.equal(record.schema, "recordseal.record.v1");
  assert.equal(record.record_id, `${SOURCE_ID}:parcel:10362210330000:2026`);
  assert.equal(record.source_id, SOURCE_ID);
  assert.equal(record.source_class, SOURCE_CLASS);
  assert.equal(record.jurisdiction, "US-IL-17031");
  assert.equal(record.jurisdiction_name, "Cook County, Illinois");
  assert.equal(record.fips, "17031");
  assert.equal(record.entity_type, "parcel");
  assert.equal(record.record_type, "parcel");
  assert.equal(record.native_id, "10362210330000:2026");

  assert.equal(record.parcel.pin, "10362210330000");
  assert.equal(record.parcel.pin_formatted, "10-36-221-033-0000");
  assert.equal(record.parcel.pin10, "1036221033");
  assert.equal(record.parcel.year, 2026);
  assert.equal(record.parcel.tax_year, 2026);
  assert.equal(record.parcel.property_class, "211");
  assert.equal(record.parcel.township_code, "75");
  assert.equal(record.parcel.township_name, "Rogers Park");
  assert.equal(record.parcel.nbhd, "75023");
  assert.equal(record.parcel.row_id, "103622103300002026");
  assert.equal(record.parcel.property_location, "2507 W COYLE AVE CHICAGO IL 60645");
  assert.deepEqual(record.parcel.situs, {
    line1: "2507 W COYLE AVE",
    city: "CHICAGO",
    state: "IL",
    zip5: "60645",
    zip: "60645",
    formatted: "2507 W COYLE AVE CHICAGO IL 60645",
  });
  assert.deepEqual(record.parcel.assessed, {
    mailed: { building: 42150, land: 10850, total: 53000, home_improvement_exemption: 0 },
    certified: { building: 42150, land: 10850, total: 53000, home_improvement_exemption: 0 },
    board: { building: 42150, land: 10850, total: 53000, home_improvement_exemption: 0 },
  });
  assert.deepEqual(record.identifiers, [
    { scheme: "pin", value: "10362210330000" },
    { scheme: "pin10", value: "1036221033" },
  ]);
  assert.ok(record.provenance.address_provenance);
  assert.equal(
    record.provenance.address_provenance.raw_sha256,
    rawRecords[3].raw_sha256,
  );

  const row2 = parcelByPin["17301140360000"];
  assert.equal(row2.parcel.pin_formatted, "17-30-114-036-0000");
  assert.equal(row2.parcel.property_location, "2128 W 24TH ST CHICAGO IL 60608");
  assert.equal(row2.parcel.township_name, "West Chicago");
  assert.equal(row2.parcel.assessed.certified.total, 37940);

  const row3 = parcelByPin["25212210020000"];
  assert.equal(row3.parcel.pin_formatted, "25-21-221-002-0000");
  assert.equal(row3.parcel.property_location, "66 W 113TH PL CHICAGO IL 60628");
  assert.equal(row3.parcel.township_name, "Lake");
  assert.equal(row3.parcel.assessed.certified.total, 14000);
  assert.equal(row3.parcel.assessed.board.total, null);
});

test("normaliser emits canonical deed records from the recorder bulk with dates, amount and pin", () => {
  assert.equal(deeds.length, 4);
  const qcd = deedByNumber["1508656188"];
  assert.equal(qcd.schema, "recordseal.record.v1");
  assert.equal(qcd.record_id, `${SOURCE_ID}:deed:1508656188`);
  assert.equal(qcd.entity_type, "deed");
  assert.equal(qcd.record_type, "deed");
  assert.equal(qcd.native_id, "1508656188");
  assert.equal(qcd.deed.document_number, "1508656188");
  assert.equal(qcd.deed.document_type, "QUIT CLAIM DEED");
  assert.equal(qcd.deed.recorded_date, "2015-03-27");
  assert.equal(qcd.deed.recorded_date_raw, "2015-03-27T00:00:00.000");
  assert.equal(qcd.deed.execution_date, "2015-03-20");
  assert.equal(qcd.deed.consideration_amount, null);
  assert.equal(qcd.deed.pin, "10362210330000");
  assert.equal(qcd.deed.pin_formatted, "10-36-221-033-0000");
  assert.equal(qcd.deed.property_address.line1, "2507 W COYLE AVE");
  assert.equal(qcd.deed.property_address.zip, "60645-3212");
  assert.equal(qcd.deed.property_address.formatted, "2507 W COYLE AVE CHICAGO IL 60645");
  assert.equal(qcd.deed.location.latitude, 42.00766368400008);
  assert.equal(qcd.deed.location.longitude, -87.69287980399997);
  assert.deepEqual(qcd.identifiers, [
    { scheme: "document_number", value: "1508656188" },
    { scheme: "pin", value: "10362210330000" },
  ]);

  const mortgage = deedByNumber["1414954071"];
  assert.equal(mortgage.deed.document_type, "MORTGAGE");
  assert.equal(mortgage.deed.recorded_date, "2014-05-29");
  assert.equal(mortgage.deed.execution_date, "2014-05-27");
  assert.equal(mortgage.deed.consideration_amount, 146000);
  assert.equal(mortgage.deed.pin, "17301140360000");

  const second = deedByNumber["1508629021"];
  assert.equal(second.deed.document_type, "QUIT CLAIM DEED");
  assert.equal(second.deed.pin, "17301140360000");
  assert.equal(second.deed.recorded_date, "2015-03-27");
  assert.equal(second.deed.execution_date, "2015-01-28");

  const third = deedByNumber["1508625000"];
  assert.equal(third.deed.pin, "25212210020000");
  assert.equal(third.deed.execution_date, "2000-03-05");

  const deedsFor1730 = deeds.filter((record) => record.deed.pin === "17301140360000");
  assert.equal(deedsFor1730.length, 2);
});

test("normalised records carry answer-contract facts and raw provenance, with no verdict", () => {
  for (const record of records) {
    assert.ok(Array.isArray(record.facts));
    assert.ok(record.facts.length >= 3);
    for (const fact of record.facts) {
      assert.equal(typeof fact.name, "string");
      assert.ok("value" in fact);
      assert.equal(fact.source_class, "property");
      assert.equal(fact.retrieved_at, "2026-12-30T14:19:47Z");
      assert.equal(fact.match_confidence, 1);
      assert.equal(
        Object.keys(fact).sort().join(","),
        "match_confidence,name,retrieved_at,source_class,value",
      );
    }
    assert.equal(record.provenance.source_id, SOURCE_ID);
    assert.equal(record.provenance.native_id, record.native_id);
    assert.match(record.provenance.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(record.provenance.retrieved_at, "2026-12-30T14:19:47Z");
    assert.equal(record.provenance.licence_record_id, null);
    assert.equal(record.provenance.promoted_at, null);
    assert.match(record.provenance.coverage_limitation, /Recorder bulk extracts/);
    assert.equal(record.coverage_limitation, record.provenance.coverage_limitation);
    assert.equal(record.conclusion, undefined);
    assert.equal("safe" in record, false);
    assert.equal("verdict" in record, false);
    const names = record.facts.map((fact) => fact.name);
    assert.equal(
      names.some((name) => /owner|mail_address/i.test(name)),
      false,
      "no owner or mailing facts may be emitted",
    );
  }
  const parcel = parcelByPin["10362210330000"];
  assert.equal(
    parcel.facts.find((f) => f.name === "assessment.certified.total").value,
    53000,
  );
  assert.equal(
    parcel.facts.find((f) => f.name === "parcel.property_location").value,
    "2507 W COYLE AVE CHICAGO IL 60645",
  );
  const deed = deedByNumber["1414954071"];
  assert.equal(deed.facts.find((f) => f.name === "deed.document_type").value, "MORTGAGE");
  assert.equal(deed.facts.find((f) => f.name === "deed.consideration_amount").value, 146000);
});

test("normaliser helpers cover PINs, dates, numbers and addresses", () => {
  assert.equal(normalisePin("10362210330000"), "10362210330000");
  assert.equal(normalisePin("10-36-221-033-0000"), "10362210330000");
  assert.equal(normalisePin("10-36-221-033"), null);
  assert.equal(normalisePin("1234"), null);
  assert.equal(normalisePin(" "), null);
  assert.equal(formatPin("10362210330000"), "10-36-221-033-0000");
  assert.equal(formatPin("10-36-221-033-0000"), "10-36-221-033-0000");
  assert.equal(pin10("10362210330000"), "1036221033");

  assert.equal(normaliseDate("2015-03-27T00:00:00.000"), "2015-03-27");
  assert.equal(normaliseDate("2026-12-30"), "2026-12-30");
  assert.equal(normaliseDate("20261230"), "2026-12-30");
  assert.equal(normaliseDate("2026-02-30"), null);
  assert.equal(normaliseDate(""), null);
  assert.equal(normaliseDate(null), null);

  assert.equal(normaliseNumber("42150.0"), 42150);
  assert.equal(normaliseNumber("146000"), 146000);
  assert.equal(normaliseNumber(""), null);
  assert.equal(normaliseNumber("not a number"), null);

  assert.deepEqual(
    normaliseAddress({
      line1: " 2507 w coyle ave ",
      city: "Chicago",
      state: "il",
      zip: "60645-3212",
    }),
    {
      line1: "2507 W COYLE AVE",
      city: "CHICAGO",
      state: "IL",
      zip5: "60645",
      zip: "60645-3212",
      formatted: "2507 W COYLE AVE CHICAGO IL 60645",
    },
  );
  assert.deepEqual(normaliseAddress({}), {
    line1: null,
    city: null,
    state: null,
    zip5: null,
    zip: null,
    formatted: null,
  });
});

test("parseAndNormaliseBundle matches parseBundle + normaliseRecords, and orphan addresses normalise", () => {
  assert.deepEqual(parseAndNormaliseBundle(fixture), records);

  const orphan = parseBundle({
    retrieved_at: fixture.retrieved_at,
    parcel_addresses: [fixture.parcel_addresses[0]],
  });
  const normalised = normaliseRecords(orphan);
  assert.equal(normalised.length, 1);
  assert.equal(normalised[0].entity_type, "parcel_address");
  assert.equal(normalised[0].record_type, "parcel_address");
  assert.equal(normalised[0].parcel.property_location, "2507 W COYLE AVE CHICAGO IL 60645");

  const standaloneDeed = normaliseDeedRecord(
    parseRecorderDocument(fixture.recorder_deeds[0], {
      retrieved_at: fixture.retrieved_at,
    }),
  );
  assert.equal(standaloneDeed.deed.document_number, "1508656188");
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
  assert.equal(CATALOGUE_ENTRY.jurisdiction, "Cook County, Illinois");
  assert.equal(CATALOGUE_ENTRY.jurisdiction_level, "county");
  assert.equal(CATALOGUE_ENTRY.fips, "17031");
  assert.equal(CATALOGUE_ENTRY.fips_level, "county");
  assert.equal(CATALOGUE_ENTRY.category, "property");
  assert.equal(CATALOGUE_ENTRY.access_method, "socrata-api");
  assert.equal(CATALOGUE_ENTRY.format, "csv");
  assert.equal(CATALOGUE_ENTRY.update_frequency, "weekly");
  assert.equal(CATALOGUE_ENTRY.licence_status, "staged_flagged_review");
  assert.equal(CATALOGUE_ENTRY.staged_status, "slice_staged");
  assert.equal(CATALOGUE_ENTRY.crawlable_without_login, true);
  assert.match(CATALOGUE_ENTRY.url, /^https:\/\//);
  assert.match(CATALOGUE_ENTRY.terms_url, /^https:\/\//);
  assert.equal(CATALOGUE_ENTRY.terms_url, LICENCE.terms_url);
  assert.equal(CATALOGUE_ENTRY.row_count, DATASETS.assessed_values.row_count);
  assert.equal(typeof CATALOGUE_ENTRY.row_count, "number");
  assert.equal(CATALOGUE_ENTRY.last_fetched, fixture.retrieved_at);
  assert.equal(
    CATALOGUE_ENTRY.slice_path,
    "apps/recordseal/sources/us-il-cook/fixtures/cook-assessor-recorder-2026-12-30-slice.json",
  );
  assert.equal(resolve(REPO_ROOT, CATALOGUE_ENTRY.slice_path), FIXTURE_PATH);
  assert.equal(CATALOGUE_ENTRY.slice_rows, 10);
  assert.equal(CATALOGUE_ENTRY.slice_sha256, fixtureSha);
  assert.equal(CATALOGUE_ENTRY.snapshot_sha256, null);
  assert.equal(CATALOGUE_ENTRY.snapshot_path, null);
  assert.equal(CATALOGUE_ENTRY.snapshot_bytes, null);
  assert.match(CATALOGUE_ENTRY.snapshot_note, /No full snapshot/);
  assert.match(CATALOGUE_ENTRY.snapshot_note, /\/srv\/warehouse/);
  assert.match(CATALOGUE_ENTRY.notes, /Recorder bulk/);
  assert.match(CATALOGUE_ENTRY.notes, /owner and mailing name\/address/i);

  assert.equal(RECORDER.bulk_available, true);
  assert.equal(RECORDER.current_feed_available, false);
  assert.match(RECORDER.coverage_limitation, /historical only/);
  assert.match(RECORDER.coverage_limitation, /2013-01-01 through 2015-03-27/);
  assert.match(LICENCE.quotes.county_warranty_disclaimer, /NO WARRANTY/);
  assert.match(LICENCE.quotes.county_as_is, /AS IS/);
  assert.ok(LICENCE.flags.some((flag) => flag.includes("OWNER_FIELDS_NOT_EMITTED")));
  assert.match(CATALOGUE_ENTRY.licence_summary, /terms/i);
});
