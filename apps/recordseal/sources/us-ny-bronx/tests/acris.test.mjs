import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CATALOGUE_ENTRY,
  PARTY_ROLES,
  SOURCE_ID,
  SOURCE_VERSION,
  formatBbl,
  normaliseAcrisRecord,
  normaliseAcrisRecords,
  normaliseDate,
  normaliseDateTime,
  normaliseName,
  normaliseNumber,
  normaliseStreet,
  parseAcrisBundle,
  parseAcrisDocument,
  parseAcrisJson,
  sha256Hex,
  stableStringify,
} from "../index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "..");
const REPO_ROOT = resolve(HERE, "../../../../..");
const FIXTURE_PATH = join(MODULE_DIR, "fixtures", "acris-bronx-deeds-2026-12-30.json");
const fixtureText = readFileSync(FIXTURE_PATH, "utf8");
const fixture = JSON.parse(fixtureText);
const fixtureSha = createHash("sha256").update(readFileSync(FIXTURE_PATH)).digest("hex");

test("catalogue entry matches the catalogue.v1 row shape and mirrors catalogue.json", () => {
  const jsonEntry = JSON.parse(readFileSync(join(MODULE_DIR, "catalogue.json"), "utf8"));
  assert.deepEqual(jsonEntry, CATALOGUE_ENTRY);
  const required = [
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
  for (const key of required) assert.ok(key in jsonEntry, `catalogue missing ${key}`);
  assert.equal(jsonEntry.source_id, "us-ny-bronx-acris");
  assert.equal(jsonEntry.jurisdiction_level, "county");
  assert.equal(jsonEntry.fips, "36005");
  assert.equal(jsonEntry.fips_level, "county");
  assert.equal(jsonEntry.category, "property");
  assert.equal(jsonEntry.access_method, "socrata-api");
  assert.equal(jsonEntry.format, "json");
  assert.equal(jsonEntry.update_frequency, "monthly");
  assert.equal(jsonEntry.licence_status, "terms_not_read");
  assert.equal(jsonEntry.crawlable_without_login, true);
  assert.equal(jsonEntry.staged_status, "slice_staged");
  assert.equal(jsonEntry.last_fetched, "2026-12-30T06:40:26Z");
  assert.match(jsonEntry.url, /^https?:\/\//);
  assert.match(jsonEntry.terms_url, /^https?:\/\//);
  assert.match(jsonEntry.slice_sha256, /^[0-9a-f]{64}$/);
  assert.equal(jsonEntry.slice_sha256, fixtureSha, "slice_sha256 must match the fixture file bytes");
  assert.equal(jsonEntry.slice_rows, fixture.rows.master.length);
  const slicePath = resolve(REPO_ROOT, jsonEntry.slice_path);
  assert.equal(slicePath, FIXTURE_PATH);
  assert.ok(existsSync(slicePath));
  assert.ok(jsonEntry.snapshot_sha256 !== null || typeof jsonEntry.snapshot_note === "string");
});

test("parses the fixture into RecordSeal raw records with provenance", () => {
  const { records, skipped } = parseAcrisBundle(fixture);
  assert.equal(records.length, 5);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].native_id, "2026112400925001");
  assert.equal(skipped[0].property_borough, "1");
  assert.equal(skipped[0].property_borough_name, "Manhattan");
  assert.deepEqual(
    records.map((record) => record.native_id),
    [
      "2026112000792001",
      "2026110300679001",
      "2026110500036001",
      "2026100600297001",
      "2026110300702001",
    ],
  );

  for (const record of records) {
    assert.equal(record.id, `${SOURCE_ID}:${record.native_id}`);
    assert.equal(record.source_id, SOURCE_ID);
    assert.equal(record.source_class, "property");
    assert.equal(record.source_version, SOURCE_VERSION);
    assert.equal(record.retrieved_at, fixture.fetched_at);
    assert.equal(record.content_type, "application/json");
    assert.equal(record.licence_record_id, null);
    assert.equal(record.promoted_at, null);
    assert.match(record.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(record.raw_sha256, sha256Hex(stableStringify(record.payload)));
    assert.match(record.source_url, new RegExp(`document_id=${record.native_id}$`));
    assert.ok(Array.isArray(record.payload.legals));
    assert.ok(Array.isArray(record.payload.parties));
    assert.ok(Array.isArray(record.payload.remarks));
    assert.equal(record.payload.master.document_id, record.native_id);
  }

  const hampden = records.find((record) => record.native_id === "2026112000792001");
  assert.equal(hampden.payload.legals.length, 1);
  assert.equal(hampden.payload.parties.length, 7);
  assert.equal(hampden.source_url, "https://data.cityofnewyork.us/resource/bnx9-e6tj.json?document_id=2026112000792001");
});

test("parseAcrisJson matches parseAcrisBundle and can include other boroughs", () => {
  const fromJson = parseAcrisJson(fixtureText);
  assert.equal(fromJson.records.length, 5);
  const all = parseAcrisBundle(fixture, { borough: null });
  assert.equal(all.records.length, 6);
  assert.equal(all.skipped.length, 0);
  const control = all.records.find((record) => record.native_id === "2026112400925001");
  assert.ok(control);
  const normalised = normaliseAcrisRecord(control);
  assert.equal(normalised.parcel.borough_code, "1");
  assert.equal(normalised.parcel.borough, "Manhattan");
  assert.equal(normalised.jurisdiction, "US-NY-36061");
  assert.equal(normalised.parcel.bbl, formatBbl("1", "1542", "1164"));
});

test("parser rejects malformed rows and duplicate document ids", () => {
  const master = fixture.rows.master.find((row) => row.document_id === "2026112000792001");
  const legals = fixture.rows.legals.filter((row) => row.document_id === master.document_id);
  const parties = fixture.rows.parties.filter((row) => row.document_id === master.document_id);
  assert.throws(() => parseAcrisDocument({ master, legals, parties }, {}), /retrieved_at/);
  assert.throws(
    () => parseAcrisDocument({ master, legals, parties }, { retrieved_at: "not-a-date" }),
    /retrieved_at/,
  );
  assert.throws(
    () => parseAcrisDocument({ master: { ...master, document_id: "" }, legals, parties }, { retrieved_at: fixture.fetched_at }),
    /document_id/,
  );
  assert.throws(
    () => parseAcrisDocument({ master: { ...master, recorded_borough: "99" }, legals, parties }, { retrieved_at: fixture.fetched_at }),
    /recorded_borough/,
  );
  assert.throws(
    () =>
      parseAcrisBundle({
        fetched_at: fixture.fetched_at,
        rows: { master: [master, master], legals, parties },
      }),
    /duplicate document_id/,
  );
  assert.throws(
    () => parseAcrisBundle(fixture, { borough: "not-a-borough" }),
    /unknown borough filter/,
  );
});

test("normaliser builds the canonical Bronx deed record for 2266 Hampden Place", () => {
  const { records } = parseAcrisBundle(fixture);
  const raw = records.find((record) => record.native_id === "2026112000792001");
  const record = normaliseAcrisRecord(raw);
  assert.equal(record.record_id, raw.id);
  assert.equal(record.source_id, SOURCE_ID);
  assert.equal(record.source_class, "property");
  assert.equal(record.native_id, "2026112000792001");
  assert.equal(record.jurisdiction, "US-NY-36005");
  assert.equal(record.entity_type, "parcel");
  assert.equal(record.document.doc_type, "DEED");
  assert.equal(record.document.crfn, "2026000335770");
  assert.equal(record.document.document_date, "2026-11-18");
  assert.equal(record.document.recorded_datetime, "2026-11-30T00:00:00.000Z");
  assert.equal(record.document.document_amount, 0);
  assert.equal(record.document.percent_transferred, 100);
  assert.equal(record.document.recorded_borough, "Bronx");

  assert.equal(record.parcels.length, 1);
  assert.equal(record.parcel.borough_code, "2");
  assert.equal(record.parcel.borough, "Bronx");
  assert.equal(record.parcel.county, "Bronx County");
  assert.equal(record.parcel.county_fips, "36005");
  assert.equal(record.parcel.block, "3234");
  assert.equal(record.parcel.lot, "90");
  assert.equal(record.parcel.bbl, "2032340090");
  assert.equal(record.parcel.property_type, "D1");
  assert.equal(record.parcel.address, "2266 HAMPDEN PLACE");
  assert.equal(record.parcel.easement, "N");

  assert.equal(record.parties.length, 7);
  assert.deepEqual(
    record.parties.filter((party) => party.role === "grantor").map((party) => party.name),
    [
      "NOLAN III, EDWARD PATRICK",
      "AMAYA NOLAN, RITA ISABEL",
      "NOLAN, EDWARD",
      "NOLAN, RITA ISABEL",
    ],
  );
  assert.deepEqual(
    record.parties.filter((party) => party.role === "grantee").map((party) => party.name),
    [
      "RITA ISABEL NOLAN AS TRUSTEE",
      "EDWARD PATRICK NOLAN, III AS TRUSTEE",
      "EDWARD AND RITA NOLAN LIVING TRUST",
    ],
  );
  assert.equal(
    record.parties.find((party) => party.name === "NOLAN III, EDWARD PATRICK").normalised_name,
    "nolan iii edward patrick",
  );

  const factNames = record.facts.map((fact) => fact.name);
  assert.ok(factNames.includes("document.doc_type"));
  assert.ok(factNames.includes("parcel[0].bbl"));
  assert.ok(factNames.includes("parties.grantors"));
  const bblFact = record.facts.find((fact) => fact.name === "parcel[0].bbl");
  assert.deepEqual(bblFact, {
    name: "parcel[0].bbl",
    value: "2032340090",
    source_class: "property",
    retrieved_at: raw.retrieved_at,
    match_confidence: 1,
  });

  assert.ok(
    record.identifiers.some(
      (id) => id.scheme === "bbl" && id.value === "2032340090" && id.jurisdiction === "US-NY-36005",
    ),
  );
  assert.ok(record.identifiers.some((id) => id.scheme === "acris_crfn" && id.value === "2026000335770"));

  assert.deepEqual(record.provenance, {
    source_id: SOURCE_ID,
    source_version: SOURCE_VERSION,
    native_id: "2026112000792001",
    source_url: raw.source_url,
    retrieved_at: fixture.fetched_at,
    raw_sha256: raw.raw_sha256,
    licence_record_id: null,
    content_type: "application/json",
    storage_location: null,
  });
});

test("normaliser keeps cross-borough documents whole with Bronx parcels and original recorded borough", () => {
  const { records } = parseAcrisBundle(fixture);
  const cross = normaliseAcrisRecords(records).find((record) => record.native_id === "2026100600297001");
  assert.ok(cross);
  assert.equal(cross.document.recorded_borough_code, "1");
  assert.equal(cross.document.recorded_borough, "Manhattan");
  assert.equal(cross.document.document_amount, 875000);
  assert.equal(cross.document.doc_type, "DEED");
  assert.equal(cross.parcel.borough_code, "2");
  assert.equal(cross.parcel.borough, "Bronx");
  assert.equal(cross.parcel.bbl, "2050680031");
  assert.equal(cross.parcel.address, "4456 MATILDA AVENUE");
  assert.equal(cross.jurisdiction, "US-NY-36005");
  assert.deepEqual(
    cross.parties.filter((party) => party.role === "grantor").map((party) => party.normalised_name),
    ["stevens lynette elizabeth"],
  );
  assert.deepEqual(
    cross.parties.filter((party) => party.role === "grantee").map((party) => party.normalised_name),
    ["guaman gutierrez christian f", "marte ana cabral"],
  );
});

test("normaliser handles a multi-parcel agreement with five Bronx parcels", () => {
  const { records } = parseAcrisBundle(fixture);
  const agmt = normaliseAcrisRecords(records).find((record) => record.native_id === "2026110300702001");
  assert.ok(agmt);
  assert.equal(agmt.document.doc_type, "AGMT");
  assert.equal(agmt.document.document_amount, 1350000);
  assert.equal(agmt.document.recorded_borough, "Manhattan");
  assert.equal(agmt.parcels.length, 5);
  assert.deepEqual(
    agmt.parcels.map((parcel) => parcel.bbl),
    ["2040820020", "2040820018", "2040820019", "2040820013", "2040820015"],
  );
  assert.equal(agmt.parcel.address, "1612 POPLAR STREET");
  assert.equal(agmt.parcels[0].air_rights, "Y");
  assert.deepEqual(
    agmt.parties.filter((party) => party.role === "grantor").map((party) => party.normalised_name),
    ["poplar street llc"],
  );
  assert.deepEqual(
    agmt.parties.filter((party) => party.role === "grantee").map((party) => party.normalised_name),
    ["1610 poplar llc", "1528 williamsbridge llc"],
  );
  assert.equal(agmt.identifiers.filter((id) => id.scheme === "bbl").length, 5);
  assert.equal(PARTY_ROLES["1"], "grantor");
  assert.equal(PARTY_ROLES["2"], "grantee");
});

test("normaliser rejects a raw record with missing provenance", () => {
  assert.throws(() => normaliseAcrisRecord(null), /raw record/);
  assert.throws(
    () => normaliseAcrisRecord({ id: "x", source_id: "wrong" }),
    /source_id/,
  );
  const { records } = parseAcrisBundle(fixture);
  const broken = { ...records[0], raw_sha256: "not-a-sha" };
  assert.throws(() => normaliseAcrisRecord(broken), /raw_sha256/);
  const noMaster = { ...records[0], payload: { legals: [], parties: [], remarks: [] } };
  assert.throws(() => normaliseAcrisRecord(noMaster), /payload.master/);
});

test("normalisation helpers", () => {
  assert.equal(normaliseName("  NOLAN III, EDWARD PATRICK "), "nolan iii edward patrick");
  assert.equal(normaliseName("José Núñez"), "jose nunez");
  assert.equal(normaliseStreet(" east 219th street "), "EAST 219TH STREET");
  assert.equal(normaliseDate("2026-11-18T00:00:00.000"), "2026-11-18");
  assert.equal(normaliseDate("2026-02-30T00:00:00.000"), null);
  assert.equal(normaliseDateTime("2026-11-30T00:00:00.000"), "2026-11-30T00:00:00.000Z");
  assert.equal(normaliseDateTime("2026-11-30"), "2026-11-30T00:00:00.000Z");
  assert.equal(normaliseNumber(""), null);
  assert.equal(normaliseNumber("1350000"), 1350000);
  assert.equal(normaliseNumber("n/a"), null);
  assert.equal(formatBbl("2", "3234", "90"), "2032340090");
  assert.equal(formatBbl("2", "4082", "13"), "2040820013");
  assert.equal(formatBbl("2", "123456", "1"), null);
  assert.equal(formatBbl("2", "3234", ""), null);
  assert.equal(formatBbl("9", "3234", "1"), null);
});
