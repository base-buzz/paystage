import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  AcrisParseError,
  BOROUGH_CODE,
  DATASET_IDS,
  FIPS,
  JURISDICTION,
  LICENCE_RECORD_ID,
  SOURCE_ID,
  SOURCE_VERSION,
  canonicalJson,
  parseAcrisBundle,
  sha256Hex,
} from "../src/parser.mjs";
import {
  classifyDocType,
  normaliseAcrisBundle,
  normaliseBbl,
  normaliseDate,
  normaliseName,
  normaliseNumber,
  normaliseRecord,
  normaliseRemark,
} from "../src/normaliser.mjs";

const fixture = JSON.parse(
  readFileSync(new URL("../fixtures/queens-acris.json", import.meta.url), "utf8"),
);
const catalogueEntry = JSON.parse(
  readFileSync(new URL("../catalogue-entry.json", import.meta.url), "utf8"),
);
const licence = JSON.parse(
  readFileSync(new URL("../licence.json", import.meta.url), "utf8"),
);

const OPTIONS = { retrievedAt: "2026-12-30T00:00:00Z" };

test("catalogue entry carries every catalogue.v1 required field and names Queens", () => {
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
  for (const key of required) {
    assert.ok(Object.hasOwn(catalogueEntry, key), `catalogue entry missing ${key}`);
  }
  assert.equal(catalogueEntry.source_id, SOURCE_ID);
  assert.equal(catalogueEntry.fips, FIPS);
  assert.equal(catalogueEntry.fips_level, "county");
  assert.equal(catalogueEntry.jurisdiction_level, "county");
  assert.equal(catalogueEntry.category, "property");
  assert.equal(catalogueEntry.access_method, "socrata-api");
  assert.equal(catalogueEntry.update_frequency, "monthly");
  assert.equal(catalogueEntry.crawlable_without_login, true);
  assert.equal(catalogueEntry.licence_status, "terms_not_read");
  assert.equal(catalogueEntry.staged_status, "candidate_not_staged");
  assert.match(catalogueEntry.url, /^https?:\/\//);
  assert.match(catalogueEntry.terms_url, /^https?:\/\//);
  assert.equal(licence.licence_id, LICENCE_RECORD_ID);
  assert.equal(licence.source_id, catalogueEntry.source_id);
  assert.equal(licence.status, catalogueEntry.licence_status);
});

test("parser keeps Queens-recorded and Queens-parcel documents and drops Manhattan-only", () => {
  const parsed = parseAcrisBundle(fixture, OPTIONS);
  assert.equal(parsed.source_id, SOURCE_ID);
  assert.equal(parsed.jurisdiction, JURISDICTION);
  assert.equal(parsed.fips, FIPS);
  assert.equal(parsed.borough, BOROUGH_CODE);
  assert.deepEqual(parsed.dataset_ids, DATASET_IDS);
  assert.deepEqual(
    parsed.records.map((record) => record.native_id),
    ["2026102200045003", "2026102900914001", "2026110400721001", "2026110900846001"],
  );
  assert.ok(!parsed.records.some((record) => record.native_id === "2026110500846002"));
});

test("raw records carry the RecordSeal provenance fields and deterministic hashes", () => {
  const parsed = parseAcrisBundle(fixture, OPTIONS);
  for (const record of parsed.records) {
    assert.equal(record.id, `${SOURCE_ID}:${record.native_id}`);
    assert.equal(record.source_id, SOURCE_ID);
    assert.equal(record.source_class, "property");
    assert.equal(record.source_version, SOURCE_VERSION);
    assert.equal(record.source_url, "https://data.cityofnewyork.us/resource/bnx9-e6tj.json");
    assert.equal(record.retrieved_at, OPTIONS.retrievedAt);
    assert.equal(record.licence_record_id, LICENCE_RECORD_ID);
    assert.match(record.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(record.raw_sha256, sha256Hex(canonicalJson(record.payload)));
    assert.ok(record.payload.master);
    assert.ok(Array.isArray(record.payload.legals));
    assert.ok(Array.isArray(record.payload.parties));
    assert.ok(Array.isArray(record.payload.remarks));
  }

  // Reordering input rows must not change the raw record hash.
  const reversed = {
    master: [...fixture.master].reverse(),
    legals: [...fixture.legals].reverse(),
    parties: [...fixture.parties].reverse(),
    remarks: [...fixture.remarks].reverse(),
  };
  const parsedReversed = parseAcrisBundle(reversed, OPTIONS);
  const byId = new Map(parsedReversed.records.map((r) => [r.native_id, r.raw_sha256]));
  for (const record of parsed.records) {
    assert.equal(record.raw_sha256, byId.get(record.native_id));
  }
});

test("parser rejects malformed rows and duplicate master document ids", () => {
  assert.throws(
    () => parseAcrisBundle({ master: [{ record_type: "A" }] }, OPTIONS),
    (error) => error instanceof AcrisParseError && /missing or empty document_id/.test(error.message),
  );
  assert.throws(
    () =>
      parseAcrisBundle(
        {
          master: [
            { document_id: "1", recorded_borough: "4" },
            { document_id: "1", recorded_borough: "4" },
          ],
        },
        OPTIONS,
      ),
    (error) => error instanceof AcrisParseError && /duplicate document_id 1/.test(error.message),
  );
  assert.throws(
    () => parseAcrisBundle({ master: "not-an-array" }, OPTIONS),
    (error) => error instanceof AcrisParseError && /must be an array/.test(error.message),
  );
});

test("normaliser emits canonical deed record with parcels, parties, identifiers and provenance", () => {
  const parsed = parseAcrisBundle(fixture, OPTIONS);
  const raw = parsed.records.find((record) => record.native_id === "2026102900914001");
  const record = normaliseRecord(raw);

  assert.equal(record.record_id, `${SOURCE_ID}:2026102900914001`);
  assert.equal(record.source_id, SOURCE_ID);
  assert.equal(record.source_class, "property");
  assert.equal(record.source_version, SOURCE_VERSION);
  assert.equal(record.jurisdiction, JURISDICTION);
  assert.equal(record.jurisdiction_name, "Queens County, New York");
  assert.equal(record.fips, FIPS);
  assert.equal(record.record_type, "deed");
  assert.equal(record.doc_type, "DEED");
  assert.equal(record.document_id, "2026102900914001");
  assert.equal(record.crfn, "2026000313891");
  assert.equal(record.document_date, "2026-10-26");
  assert.equal(record.recorded_date, "2026-11-05");
  assert.equal(record.modified_date, "2026-11-05");
  assert.equal(record.good_through_date, "2026-11-30");
  assert.equal(record.document_amount, 0);
  assert.equal(record.percent_transferred, 100);
  assert.equal(record.recorded_borough, 4);
  assert.equal(record.recorded_borough_name, "Queens");

  assert.equal(record.parcels.length, 1);
  assert.deepEqual(record.parcels[0], {
    record_type: "L",
    borough: 4,
    borough_name: "Queens",
    block: 10997,
    lot: 9,
    bbl: "4-10997-0009",
    bbl_compact: "4109970009",
    unit: null,
    street_number: "11327",
    street_name: "202ND STREET",
    property_type: "D2",
    partial_lot: "E",
    easement: "N",
    air_rights: "N",
    subterranean_rights: "N",
  });

  assert.equal(record.parties.length, 3);
  const grantor = record.parties.find((party) => party.name === "ABDULLAH BA, IKHLAS");
  assert.equal(grantor.normalised_name, "abdullah ba ikhlas");
  assert.equal(grantor.party_type, "1");
  assert.equal(grantor.address.line1, "11327 202ND STREET");
  assert.equal(grantor.address.city, "SAINT ALBANS");
  assert.equal(grantor.normalised_address, "11327 202nd street saint albans ny 11412 us");

  assert.deepEqual(record.identifiers, [
    { scheme: "acris_document_id", value: "2026102900914001" },
    { scheme: "crfn", value: "2026000313891" },
    { scheme: "bbl", value: "4109970009" },
  ]);

  assert.equal(record.provenance.source_id, SOURCE_ID);
  assert.equal(record.provenance.source_version, SOURCE_VERSION);
  assert.equal(record.provenance.source_url, raw.source_url);
  assert.equal(record.provenance.retrieved_at, OPTIONS.retrievedAt);
  assert.equal(record.provenance.raw_sha256, raw.raw_sha256);
  assert.equal(record.provenance.licence_record_id, LICENCE_RECORD_ID);
  assert.deepEqual(record.provenance.dataset_ids, DATASET_IDS);
  assert.match(record.provenance.source_row_sha256.master, /^[0-9a-f]{64}$/);
  assert.equal(record.provenance.source_row_sha256.legals.length, 1);
  assert.equal(record.provenance.source_row_sha256.parties.length, 3);
  assert.deepEqual(record.provenance.source_row_sha256.remarks, []);
});

test("cross-borough documents stay whole and retain their recorded and parcel boroughs", () => {
  const records = normaliseAcrisBundle(fixture, OPTIONS);
  const byId = new Map(records.map((record) => [record.native_id, record]));

  // Recorded in Queens, parcel in the Bronx.
  const queensRecorded = byId.get("2026102200045003");
  assert.equal(queensRecorded.record_type, "other");
  assert.equal(queensRecorded.doc_type, "AL&R");
  assert.equal(queensRecorded.recorded_borough, 4);
  assert.equal(queensRecorded.parcels.length, 1);
  assert.equal(queensRecorded.parcels[0].borough, 2);
  assert.equal(queensRecorded.parcels[0].borough_name, "Bronx");
  assert.equal(queensRecorded.parcels[0].bbl, "2-04661-0059");

  // Recorded in Manhattan, parcel in Queens.
  const queensParcel = byId.get("2026110400721001");
  assert.equal(queensParcel.record_type, "deed");
  assert.equal(queensParcel.recorded_borough, 1);
  assert.equal(queensParcel.recorded_borough_name, "Manhattan");
  assert.equal(queensParcel.parcels.length, 1);
  assert.equal(queensParcel.parcels[0].borough, 4);
  assert.equal(queensParcel.parcels[0].bbl, "4-11758-0060");
  assert.equal(queensParcel.jurisdiction, JURISDICTION);
  assert.equal(queensParcel.fips, FIPS);
});

test("normaliser helpers normalise names, dates, numbers, BBLs and doc types", () => {
  assert.equal(normaliseName("  Núñez, José—Jr. "), "nunez jose jr");
  assert.equal(normaliseName("THE IKHLAS ABDULLAH BA LIVING TRUST"), "the ikhlas abdullah ba living trust");
  assert.equal(normaliseDate("2026-11-30T00:00:00.000"), "2026-11-30");
  assert.equal(normaliseDate("0001-04-03T00:00:00.000"), "0001-04-03");
  assert.equal(normaliseDate("2026-02-30T00:00:00.000"), null);
  assert.equal(normaliseDate(""), null);
  assert.equal(normaliseDate(null), null);
  assert.equal(normaliseNumber("1100000"), 1100000);
  assert.equal(normaliseNumber("1,100,000.50"), 1100000.5);
  assert.equal(normaliseNumber("not a number"), null);
  assert.deepEqual(normaliseBbl("4", "9", "9"), { compact: "4000090009", hyphenated: "4-00009-0009" });
  assert.equal(normaliseBbl("9", "1", "1"), null);
  assert.equal(normaliseBbl("4", "x", "1"), null);
  assert.equal(classifyDocType("DEED, TS"), "deed");
  assert.equal(classifyDocType("MTGE"), "mortgage");
  assert.equal(classifyDocType("SAT"), "release");
  assert.equal(classifyDocType("ASST"), "assignment");
  assert.equal(classifyDocType("AL&R"), "other");
  assert.equal(classifyDocType(""), "unknown");

  assert.deepEqual(
    normaliseRemark({
      record_type: "R",
      sequence_number: "2",
      remark_text: "  Misc pages are POA for purchaser  ",
    }),
    { record_type: "R", sequence_number: 2, text: "Misc pages are POA for purchaser" },
  );
});
