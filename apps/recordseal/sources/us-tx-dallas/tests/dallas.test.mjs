import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  CATALOGUE_ENTRY,
  DATASET,
  LICENCE,
  RECORDER,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
  extractAccountRowsFromFixture,
  normaliseAccountNumber,
  normaliseAccountRecord,
  normaliseAddress,
  normaliseBoolean,
  normaliseDate,
  normaliseDeedDate,
  normalisePropertyCity,
  normaliseYear,
  normaliseZip,
  parseAccountRecord,
  parseAndNormaliseDcadCertifiedRoll,
  parseDcadCertifiedRoll,
  parseDeedReference,
  sha256Hex,
  stableStringify,
} from "../index.js";

const fixturePath =
  "apps/recordseal/sources/us-tx-dallas/fixtures/dcad-certified-2026-slice.json";
const fixtureUrl = new URL(
  "../fixtures/dcad-certified-2026-slice.json",
  import.meta.url,
);
const fixture = JSON.parse(readFileSync(fixtureUrl, "utf8"));
const catalogueSchema = JSON.parse(
  readFileSync(
    new URL("../../../catalog/catalogue.v1.schema.json", import.meta.url),
    "utf8",
  ),
);

function jsonType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

/** Minimal catalogue.v1 validator (type/enum/pattern/minLength/minimum/required/const/allOf/if/anyOf). */
function validateSchema(schema, value, path = "$") {
  const errors = [];
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = jsonType(value);
    const ok = types.some(
      (type) => type === actual || (type === "number" && actual === "integer"),
    );
    if (!ok) {
      errors.push(`${path}: expected ${types.join("|")}, got ${actual}`);
      return errors;
    }
  }
  if ("const" in schema && value !== schema.const) {
    errors.push(`${path}: expected const ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path}: ${JSON.stringify(value)} is not in enum`);
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: shorter than ${schema.minLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: does not match ${schema.pattern}`);
    }
  }
  if (typeof value === "number" && schema.minimum !== undefined && value < schema.minimum) {
    errors.push(`${path}: below minimum ${schema.minimum}`);
  }
  if (jsonType(value) === "object") {
    const properties = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      if (!(key in value)) errors.push(`${path}: missing ${key}`);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in properties)) errors.push(`${path}: unexpected property ${key}`);
      }
    }
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (key in value) {
        errors.push(...validateSchema(propertySchema, value[key], `${path}.${key}`));
      }
    }
  }
  for (const sub of schema.allOf ?? []) {
    if (sub.if) {
      const matches = validateSchema(sub.if, value, path).length === 0;
      const branch = matches ? sub.then : sub.else;
      if (branch) errors.push(...validateSchema(branch, value, path));
    } else {
      errors.push(...validateSchema(sub, value, path));
    }
  }
  if (schema.anyOf) {
    const any = schema.anyOf.some(
      (sub) => validateSchema(sub, value, path).length === 0,
    );
    if (!any) errors.push(`${path}: matches none of anyOf`);
  }
  return errors;
}

const rawRecords = parseDcadCertifiedRoll(fixture);
const records = rawRecords.map(normaliseAccountRecord);
const byAccount = Object.fromEntries(
  records.map((record) => [record.parcel.account_number, record]),
);

test("fixture parses 4 real DCAD certified accounts into raw records with provenance", () => {
  assert.equal(rawRecords.length, 4);
  assert.deepEqual(
    rawRecords.map((record) => record.native_id),
    [
      "00000100126000000",
      "00000195667000000",
      "00000820005580000",
      "18017500000R00010",
    ],
  );
  for (const [index, raw] of rawRecords.entries()) {
    assert.equal(raw.schema, "recordseal.record.v1");
    assert.equal(raw.id, `${SOURCE_ID}:${raw.native_id}`);
    assert.equal(raw.source_id, SOURCE_ID);
    assert.equal(raw.source_class, "property");
    assert.equal(raw.source_version, SOURCE_VERSION);
    assert.equal(raw.jurisdiction, "US-TX-48113");
    assert.equal(raw.entity_type, "parcel");
    assert.equal(raw.source_dataset_id, DATASET.id);
    assert.equal(raw.retrieved_at, "2026-12-30T14:23:00Z");
    assert.match(raw.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(raw.licence_record_id, null);
    assert.equal(raw.content_type, "application/json");
    assert.equal(raw.storage_location, null);
    assert.equal(raw.promoted_at, null);
    assert.equal(
      raw.source_url,
      `https://www.dallascad.org/AcctDetail.aspx?ID=${raw.native_id}`,
    );
    assert.deepEqual(
      raw.payload.account_info,
      fixture.accounts[index].account_info,
    );
    assert.deepEqual(
      raw.payload.account_appraisal_year,
      fixture.accounts[index].account_appraisal_year,
    );
    assert.deepEqual(
      raw.payload.res_detail,
      fixture.accounts[index].res_detail,
    );
    assert.equal(raw.raw_sha256, sha256Hex(stableStringify(raw.payload)));
  }
});

test("raw_sha256 is deterministic under payload key order and row order", () => {
  const bundle = fixture.accounts[1];
  const reversedInfo = Object.fromEntries(
    Object.entries(bundle.account_info).reverse(),
  );
  const reversedYear = Object.fromEntries(
    Object.entries(bundle.account_appraisal_year).reverse(),
  );
  const reversedLand = [...bundle.land].reverse();
  const fromFixture = parseAccountRecord(bundle, {
    retrieved_at: "2026-12-30T14:23:00Z",
  });
  const fromReversed = parseAccountRecord(
    {
      account_info: reversedInfo,
      account_appraisal_year: reversedYear,
      res_detail: bundle.res_detail,
      res_addl: [...bundle.res_addl].reverse(),
      land: reversedLand,
      acct_exempt_value: [...bundle.acct_exempt_value].reverse(),
      applied_std_exempt: bundle.applied_std_exempt,
      taxable_object: bundle.taxable_object,
    },
    { retrieved_at: "2026-12-30T14:23:00Z", source_version: "test-version" },
  );
  assert.equal(fromReversed.raw_sha256, fromFixture.raw_sha256);
  assert.equal(fromReversed.source_version, "test-version");
  assert.equal(
    stableStringify({ b: 1, a: [2, { d: 4, c: 3 }] }),
    '{"a":[2,{"c":3,"d":4}],"b":1}',
  );

  const arrayParsed = parseDcadCertifiedRoll([bundle], {
    retrieved_at: "2026-12-30T14:23:00Z",
  });
  assert.equal(arrayParsed.length, 1);
  assert.equal(arrayParsed[0].native_id, "00000195667000000");

  const overridden = parseDcadCertifiedRoll(fixture, {
    retrieved_at: "2026-12-31T00:00:00Z",
  });
  assert.equal(overridden[0].retrieved_at, "2026-12-31T00:00:00Z");
});

test("parser rejects bundles without a valid account, missing tables or retrieved_at", () => {
  const good = fixture.accounts[1];
  assert.throws(
    () =>
      parseAccountRecord(
        {
          account_info: { ACCOUNT_NUM: "" },
          account_appraisal_year: good.account_appraisal_year,
        },
        { retrieved_at: "2026-12-30T14:23:00Z" },
      ),
    /missing or invalid ACCOUNT_NUM/,
  );
  assert.throws(
    () =>
      parseAccountRecord(
        { account_info: { ACCOUNT_NUM: "SHORT" }, account_appraisal_year: {} },
        { retrieved_at: "2026-12-30T14:23:00Z" },
      ),
    /missing or invalid ACCOUNT_NUM/,
  );
  assert.throws(
    () =>
      parseAccountRecord(
        { account_info: good.account_info },
        { retrieved_at: "2026-12-30T14:23:00Z" },
      ),
    /must include both account_info and account_appraisal_year/,
  );
  assert.throws(
    () =>
      parseAccountRecord(
        {
          account_info: good.account_info,
          account_appraisal_year: {
            ...good.account_appraisal_year,
            ACCOUNT_NUM: "00000820005580000",
          },
        },
        { retrieved_at: "2026-12-30T14:23:00Z" },
      ),
    /different ACCOUNT_NUM/,
  );
  assert.throws(
    () => parseAccountRecord(good, {}),
    /retrieved_at/,
  );
  assert.throws(() => parseDcadCertifiedRoll({}), /accounts array/);
  assert.throws(
    () => normaliseAccountRecord({ ...rawRecords[0], source_id: "other" }),
    /source_id must be/,
  );
});

test("normaliser produces parcel, ownership, improvements, land, valuation, exemptions and deed for a residential account", () => {
  const record = byAccount["00000195667000000"];
  assert.equal(record.schema, "recordseal.record.v1");
  assert.equal(record.record_id, `${SOURCE_ID}:00000195667000000`);
  assert.equal(record.source_id, SOURCE_ID);
  assert.equal(record.source_class, SOURCE_CLASS);
  assert.equal(record.jurisdiction, "US-TX-48113");
  assert.equal(record.jurisdiction_name, "Dallas County, Texas");
  assert.equal(record.fips, "48113");
  assert.equal(record.entity_type, "parcel");
  assert.equal(record.record_type, "parcel");

  assert.equal(record.parcel.account_number, "00000195667000000");
  assert.equal(record.parcel.appraisal_year, "2026");
  assert.equal(record.parcel.division_code, "RES");
  assert.equal(record.parcel.division_description, "Residential");
  assert.equal(record.parcel.gis_parcel_id, "00000195667000000");
  assert.equal(record.parcel.mapsco, "35-U (DALLAS)");
  assert.equal(record.parcel.neighborhood_code, "1DSP11");
  assert.deepEqual(record.parcel.situs, {
    line1: "4225 GLENWOOD AVE",
    house_number: "4225",
    fraction: null,
    street: "GLENWOOD AVE",
    building_id: null,
    unit_id: null,
    city: "DALLAS",
    city_note: null,
    city_raw: "DALLAS",
    state: "TX",
    zip5: "75205",
    zip: "75205-4318",
    formatted: "4225 GLENWOOD AVE DALLAS TX 75205",
  });
  assert.equal(
    record.parcel.legal_description,
    "NORTHERN HILLS 2 BLK 7/2022 S 74.9 FT PTLT 4 ACS 0.4042",
  );
  assert.equal(record.parcel.legal_uid, "2022 007 00400 1002022 007");
  assert.equal(record.parcel.land_use_code, "A11");
  assert.equal(record.parcel.land_use_description, "SINGLE FAMILY RESIDENCES");
  assert.equal(record.parcel.land_area_sqft, 17606);
  assert.equal(record.parcel.land.length, 1);
  assert.equal(record.parcel.land[0].zoning, "PLANNED DEVELOPMENT DISTRICT");
  assert.equal(record.parcel.land[0].value_amount, 1267632);

  assert.deepEqual(record.ownership.owner_names, ["4225 GLENWOOD AVENUE TRUST"]);
  assert.equal(record.ownership.business_name, null);
  assert.equal(record.ownership.exclude_owner, false);
  assert.equal(
    record.ownership.mailing_address.formatted,
    "4225 GLENWOOD AVE DALLAS TX 75205",
  );

  assert.equal(record.improvements.residential.year_built, "2018");
  assert.equal(record.improvements.residential.effective_year_built, "2018");
  assert.equal(record.improvements.residential.living_area_sf, 5985);
  assert.equal(record.improvements.residential.bedrooms, 4);
  assert.equal(record.improvements.residential.full_baths, 4);
  assert.equal(record.improvements.residential.half_baths, 2);
  assert.equal(record.improvements.residential.pool, true);
  assert.equal(record.improvements.residential.units, 1);
  assert.equal(record.improvements.additional.length, 4);
  assert.deepEqual(
    record.improvements.additional.map((row) => row.improvement_type).sort(),
    ["ATTACHED GARAGE", "ATTACHED GARAGE", "BASEMENT", "POOL"],
  );
  assert.deepEqual(record.improvements.commercial, []);

  assert.equal(record.valuation.appraisal_year, "2026");
  assert.equal(record.valuation.improvement_value, 3032370);
  assert.equal(record.valuation.land_value, 1267630);
  assert.equal(record.valuation.total_value, 4300000);
  assert.equal(record.valuation.hmstd_cap_value, 4300000);
  assert.equal(record.valuation.previous_market_value, 4475000);
  assert.equal(record.valuation.jurisdictions.isd, "DALLAS ISD");
  assert.equal(record.valuation.taxable_values.city, 3440000);
  assert.equal(record.valuation.taxable_values.isd, 3730000);

  assert.deepEqual(
    record.exemptions.line_items.map((item) => item.name),
    ["CHILD CARE FACILITY", "HOMESTEAD EXEMPTION"],
  );
  assert.equal(record.exemptions.line_items[1].applied_values.isd, 570000);
  assert.equal(record.exemptions.standard.length, 1);
  assert.equal(record.exemptions.standard[0].applicant_name, "4225 GLENWOOD AVENUE TRUST");
  assert.equal(record.exemptions.standard[0].homestead_effective_date, "2023-01-01");
  assert.equal(record.exemptions.total_reason, null);

  assert.equal(record.deed.transfer_date, "2021-10-21");
  assert.equal(record.deed.transfer_date_raw, "10/21/2021");
  assert.deepEqual(record.deed.reference, {
    raw: "INT202100314647 DD10132021 CO-DC",
    instrument_type: "INT",
    document_number: "202100314647",
    date_type: "DD",
    recording_date: "2021-10-13",
    recording_date_raw: "10132021",
    county: "CO-DC",
  });
  assert.equal(record.deed.source_fields.reference, "ACCOUNT_INFO.LEGAL4");

  assert.deepEqual(record.identifiers, [
    { scheme: "dcad_account", value: "00000195667000000" },
    { scheme: "gis_parcel_id", value: "00000195667000000" },
    { scheme: "mapsco", value: "35-U (DALLAS)" },
  ]);
});

test("fixture covers condominium, commercial-exempt and historical VOL deed reference accounts", () => {
  const condo = byAccount["18017500000R00010"];
  assert.equal(condo.parcel.situs.formatted, "230 SAMUEL BLVD BLDG R UNIT 10 COPPELL TX 75019");
  assert.equal(condo.parcel.situs.city_note, "DALLAS CO");
  assert.equal(condo.parcel.situs.zip5, "75019");
  assert.equal(condo.parcel.situs.zip, "75019-5267");
  assert.equal(condo.parcel.gis_parcel_id, "CONDO1801750CONDO");
  assert.equal(condo.parcel.land_area_sqft, 359792);
  assert.equal(condo.ownership.mailing_address.line1, "APT 10R");
  assert.equal(condo.ownership.mailing_address.formatted, "APT 10R 230 SAMUEL BLVD COPPELL TX 75019");
  assert.equal(condo.deed.transfer_date, "2000-10-27");
  assert.equal(condo.deed.reference.instrument_type, "VOL");
  assert.equal(condo.deed.reference.document_number, "2000210/0995");
  assert.equal(condo.deed.reference.recording_date, "2000-10-27");
  assert.equal(condo.valuation.hmstd_cap_value, 196988);
  assert.equal(condo.exemptions.standard.length, 1);

  const commercial = byAccount["00000100126000000"];
  assert.equal(commercial.parcel.division_code, "COM");
  assert.equal(commercial.parcel.division_description, "Commercial");
  assert.equal(commercial.parcel.land_use_code, "C12");
  assert.equal(commercial.parcel.land_area_sqft, 40000);
  assert.equal(commercial.improvements.residential, null);
  assert.equal(commercial.improvements.commercial.length, 1);
  assert.equal(commercial.improvements.commercial[0].building_class, "LAND ONLY");
  assert.equal(commercial.improvements.commercial[0].year_built, null);
  assert.equal(commercial.valuation.total_value, 4800000);
  assert.equal(commercial.valuation.taxable_values.county, 0);
  assert.equal(commercial.exemptions.total_reason, "CITY PROPERTY");
  assert.equal(commercial.deed.transfer_date, null);
  assert.equal(commercial.deed.reference, null);
  assert.equal(commercial.ownership.owner_names[0], "DALLAS CITY OF");
  assert.equal(commercial.ownership.business_name, "FERRIS PLAZA PARK");

  const old = byAccount["00000820005580000"];
  assert.equal(old.deed.transfer_date, "1995-02-06");
  assert.equal(old.deed.reference.raw, "VOL95025/1620 DD020195 CO-DALLAS");
  assert.equal(old.deed.reference.recording_date, "1995-02-01");
  assert.equal(old.deed.reference.county, "CO-DALLAS");
  assert.equal(old.improvements.residential.bedrooms, 0);
  assert.equal(old.improvements.residential.full_baths, 3);
  assert.equal(old.valuation.hmstd_cap_value, 702036);
});

test("normalised records carry answer-contract facts and raw provenance incl. coverage limitation", () => {
  for (const record of records) {
    assert.ok(Array.isArray(record.facts));
    assert.equal(record.facts.length, 45);
    for (const fact of record.facts) {
      assert.equal(typeof fact.name, "string");
      assert.ok("value" in fact);
      assert.equal(fact.source_class, "property");
      assert.equal(fact.retrieved_at, "2026-12-30T14:23:00Z");
      assert.equal(fact.match_confidence, 1);
      assert.equal(
        Object.keys(fact).sort().join(","),
        "match_confidence,name,retrieved_at,source_class,value",
      );
    }
    const names = record.facts.map((fact) => fact.name);
    assert.ok(names.includes("parcel.account_number"));
    assert.ok(names.includes("deed.transfer_date"));
    assert.ok(names.includes("deed.recording_date"));
    assert.ok(names.includes("valuation.total_value"));

    const raw = rawRecords.find((item) => item.native_id === record.native_id);
    assert.equal(record.provenance.source_id, SOURCE_ID);
    assert.equal(record.provenance.native_id, record.native_id);
    assert.equal(record.provenance.source_url, raw.source_url);
    assert.equal(record.provenance.source_dataset_id, DATASET.id);
    assert.equal(record.provenance.raw_sha256, raw.raw_sha256);
    assert.equal(record.provenance.retrieved_at, "2026-12-30T14:23:00Z");
    assert.equal(record.provenance.licence_record_id, null);
    assert.equal(record.provenance.promoted_at, null);
    assert.match(
      record.provenance.coverage_limitation,
      /Dallas County Clerk publishes no bulk deed feed or API/,
    );
    assert.match(record.provenance.coverage_limitation, /HTTP 403/);
    assert.equal(record.coverage_limitation, record.provenance.coverage_limitation);

    assert.equal(record.conclusion, undefined);
    assert.equal("safe" in record, false);
    assert.equal("verdict" in record, false);
  }
  assert.equal(
    byAccount["00000195667000000"].facts.find(
      (fact) => fact.name === "deed.recording_date",
    ).value,
    "2021-10-13",
  );
  assert.equal(
    byAccount["00000100126000000"].facts.find(
      (fact) => fact.name === "deed.recording_date",
    ).value,
    null,
  );
  assert.equal(
    byAccount["00000100126000000"].facts.find(
      (fact) => fact.name === "exemption.total_reason",
    ).value,
    "CITY PROPERTY",
  );
});

test("normaliser helpers cover dates, accounts, deed references, addresses, zips, years and booleans", () => {
  assert.equal(normaliseDate("10/27/2000"), "2000-10-27");
  assert.equal(normaliseDate("2/6/1995"), "1995-02-06");
  assert.equal(normaliseDate("2026-12-30T23:59:59Z"), "2026-12-30");
  assert.equal(normaliseDate("20261230"), "2026-12-30");
  assert.equal(normaliseDate("2026-02-30"), null);
  assert.equal(normaliseDate("13/01/2026"), null);
  assert.equal(normaliseDate("not-a-date"), null);
  assert.equal(normaliseDate(null), null);
  assert.equal(normaliseDeedDate("01/01/1900"), null);
  assert.equal(normaliseDeedDate("02/06/1995"), "1995-02-06");

  assert.equal(normaliseAccountNumber("00000195667000000"), "00000195667000000");
  assert.equal(normaliseAccountNumber(" 18017500000r00010 "), "18017500000R00010");
  assert.equal(normaliseAccountNumber("75ALS8414X803+200"), "75ALS8414X803+200");
  assert.equal(normaliseAccountNumber("12345"), null);
  assert.equal(normaliseAccountNumber(" "), null);

  assert.equal(parseDeedReference(""), null);
  assert.equal(parseDeedReference(" "), null);
  assert.deepEqual(parseDeedReference("VOL88193/3007 EX092388 CO-DALLAS"), {
    raw: "VOL88193/3007 EX092388 CO-DALLAS",
    instrument_type: "VOL",
    document_number: "88193/3007",
    date_type: "EX",
    recording_date: "1988-09-23",
    recording_date_raw: "092388",
    county: "CO-DALLAS",
  });
  assert.deepEqual(parseDeedReference("PROB202100012345 DD02282021 CO DALLAS"), {
    raw: "PROB202100012345 DD02282021 CO DALLAS",
    instrument_type: "PROB",
    document_number: "202100012345",
    date_type: "DD",
    recording_date: "2021-02-28",
    recording_date_raw: "02282021",
    county: "CO-DALLAS",
  });
  const badToken = parseDeedReference("INT202100314647 DD13322021 CO-DC");
  assert.equal(badToken.date_type, "DD");
  assert.equal(badToken.recording_date, null);
  assert.equal(parseDeedReference("CO-DALLAS").document_number, "CO-DALLAS");

  assert.deepEqual(normaliseZip("752054318"), {
    zip5: "75205",
    zip: "75205-4318",
  });
  assert.deepEqual(normaliseZip("75205-4318"), {
    zip5: "75205",
    zip: "75205-4318",
  });
  assert.deepEqual(normaliseZip("75205"), { zip5: "75205", zip: "75205" });
  assert.deepEqual(normaliseZip("bad"), { zip5: null, zip: null });

  assert.deepEqual(normalisePropertyCity("COPPELL (DALLAS CO)"), {
    city: "COPPELL",
    note: "DALLAS CO",
    raw: "COPPELL (DALLAS CO)",
  });
  assert.deepEqual(normalisePropertyCity("  "), {
    city: null,
    note: null,
    raw: null,
  });
  assert.equal(normaliseAddress({}).formatted, null);

  assert.equal(normaliseYear("2018"), "2018");
  assert.equal(normaliseYear("0"), null);
  assert.equal(normaliseYear("1000"), null);
  assert.equal(normaliseYear("1799"), null);
  assert.equal(normaliseYear("201"), null);
  assert.equal(normaliseBoolean("Y"), true);
  assert.equal(normaliseBoolean("N"), false);
  assert.equal(normaliseBoolean(" "), null);
});

test("parseAndNormaliseDcadCertifiedRoll matches parse + normalise and extraction matches fixture", () => {
  const combined = parseAndNormaliseDcadCertifiedRoll(fixture);
  assert.deepEqual(combined, records);
  const extracted = extractAccountRowsFromFixture(fixture);
  assert.equal(extracted.length, 4);
  assert.deepEqual(extracted[0].account_info, fixture.accounts[0].account_info);
  assert.deepEqual(extracted[0].land, fixture.accounts[0].land);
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
  assert.deepEqual(
    validateSchema(catalogueSchema, CATALOGUE_ENTRY),
    [],
    "catalogue entry must validate against catalogue.v1.schema.json",
  );
  assert.match(CATALOGUE_ENTRY.source_id, /^[a-z0-9][a-z0-9._-]*$/);
  assert.equal(CATALOGUE_ENTRY.source_id, SOURCE_ID);
  assert.equal(CATALOGUE_ENTRY.jurisdiction, "Dallas County, Texas");
  assert.equal(CATALOGUE_ENTRY.jurisdiction_level, "county");
  assert.equal(CATALOGUE_ENTRY.fips, "48113");
  assert.equal(CATALOGUE_ENTRY.fips_level, "county");
  assert.equal(CATALOGUE_ENTRY.category, "property");
  assert.equal(CATALOGUE_ENTRY.access_method, "http-bulk");
  assert.equal(CATALOGUE_ENTRY.format, "zip");
  assert.equal(CATALOGUE_ENTRY.access_method, DATASET.access_method);
  assert.equal(CATALOGUE_ENTRY.format, DATASET.format);
  assert.equal(CATALOGUE_ENTRY.update_frequency, "annual");
  assert.equal(CATALOGUE_ENTRY.licence_status, "terms_not_read");
  assert.equal(CATALOGUE_ENTRY.staged_status, "slice_staged");
  assert.equal(CATALOGUE_ENTRY.crawlable_without_login, true);
  assert.match(CATALOGUE_ENTRY.url, /^https:\/\//);
  assert.match(CATALOGUE_ENTRY.terms_url, /^https:\/\//);
  assert.equal(CATALOGUE_ENTRY.terms_url, LICENCE.terms_url);
  assert.equal(CATALOGUE_ENTRY.row_count, DATASET.row_count);
  assert.equal(typeof CATALOGUE_ENTRY.row_count, "number");
  assert.equal(CATALOGUE_ENTRY.last_fetched, fixture.retrieved_at);
  assert.equal(CATALOGUE_ENTRY.slice_path, fixturePath);
  assert.equal(CATALOGUE_ENTRY.slice_rows, fixture.accounts.length);
  const fixtureBytes = readFileSync(fixtureUrl);
  assert.equal(
    CATALOGUE_ENTRY.slice_sha256,
    createHash("sha256").update(fixtureBytes).digest("hex"),
  );
  assert.equal(CATALOGUE_ENTRY.snapshot_sha256, null);
  assert.equal(CATALOGUE_ENTRY.snapshot_path, null);
  assert.equal(CATALOGUE_ENTRY.snapshot_bytes, null);
  assert.match(CATALOGUE_ENTRY.snapshot_note, /no full snapshot staged/);
  assert.match(CATALOGUE_ENTRY.notes, /Dallas County Clerk publishes no bulk deed feed/);
  assert.match(CATALOGUE_ENTRY.notes, /HTTP 403/);
  assert.match(CATALOGUE_ENTRY.licence_summary, /as is/i);
  assert.match(CATALOGUE_ENTRY.licence_summary, /no express commercial-use/i);
  assert.equal(CATALOGUE_ENTRY.terms_url, "https://www.dallascad.org/DataProducts.aspx");

  assert.deepEqual(LICENCE.permits, {
    commercial_use: null,
    redistribution: null,
    derivative: null,
  });
  assert.equal(LICENCE.attribution_required, null);
  assert.equal(LICENCE.attribution_recommended, null);
  assert.equal(LICENCE.explicit_licence_grant, false);
  assert.equal(LICENCE.terms_read, true);
  assert.equal(RECORDER.online_index_available, true);
  assert.equal(RECORDER.online_index_certified, false);
  assert.equal(RECORDER.reachable_from_build_env, false);
  assert.equal(RECORDER.bulk_available, false);
  assert.match(RECORDER.quotes.authority, /Recorder of Deeds\/Official Public Records/);
  assert.match(RECORDER.quotes.volume, /400,000 documents each year/);
  assert.match(RECORDER.quotes.non_certified, /documents are non-certified/);
  assert.match(RECORDER.coverage_limitation, /DEED_TXFR_DATE/);
  assert.match(RECORDER.coverage_limitation, /LEGAL4/);
  assert.equal(DATASET.product_file, "DCAD2026_CERTIFIED_07232026.zip");
  assert.equal(DATASET.zip_bytes, 193225393);
  assert.match(DATASET.zip_sha256, /^[0-9a-f]{64}$/);
});
