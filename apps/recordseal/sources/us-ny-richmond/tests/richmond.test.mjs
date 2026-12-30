import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  canonicalJson,
  hashRaw,
  loadSourceConfig,
  parseCsv,
  parseFixtures,
  parseRichmondCounty,
  sha256Hex,
  toRows,
} from "../parser.mjs";
import {
  normaliseAddress,
  normaliseAmount,
  normaliseBbl,
  normaliseBblParts,
  normaliseBoroughCode,
  normaliseDate,
  normaliseDocType,
  normalisePartyName,
  normalisePartyType,
  normaliseZip,
} from "../normaliser.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const FIXTURES = join(ROOT, "fixtures");
const HEX64 = /^[0-9a-f]{64}$/;

function readJson(name) {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
}

function csvFromRows(rows) {
  const keys = Object.keys(rows[0]);
  const esc = (v) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [keys.join(","), ...rows.map((r) => keys.map((k) => esc(r[k])).join(","))].join("\n");
}

test("normaliser: party names reorder people, detect organisations, and normalise tokens", () => {
  assert.deepEqual(normalisePartyName("PATERSON, JOYCE F"), {
    raw: "PATERSON, JOYCE F",
    canonical_name: "JOYCE F PATERSON",
    normalised_name: "joyce f paterson",
    is_organisation: false,
  });
  assert.deepEqual(normalisePartyName("AIOSA, CHARLES"), {
    raw: "AIOSA, CHARLES",
    canonical_name: "CHARLES AIOSA",
    normalised_name: "charles aiosa",
    is_organisation: false,
  });
  const llc = normalisePartyName("KNICKERBOCKER LANDCO, LLC");
  assert.equal(llc.canonical_name, "KNICKERBOCKER LANDCO, LLC");
  assert.equal(llc.normalised_name, "knickerbocker landco llc");
  assert.equal(llc.is_organisation, true);
  assert.equal(normalisePartyName("T.S. HOMES LLC").is_organisation, true);
  assert.equal(normalisePartyName("  O'Brien,  Mary-Ann ").normalised_name, "mary ann o brien");
});

test("normaliser: addresses, ZIP, BBL and dates/amounts/codes", () => {
  assert.deepEqual(
    normaliseAddress({
      line1: "19 BROAD STREET",
      city: "STATEN ISLAND",
      state: "NY",
      zip: "10304",
      country: "US",
    }),
    {
      line1: "19 BROAD STREET",
      line2: null,
      city: "STATEN ISLAND",
      state: "NY",
      postal_code: "10304",
      country: "US",
      formatted: "19 BROAD STREET, STATEN ISLAND, NY 10304",
      normalised: "19 broad st, staten island, ny 10304",
    },
  );
  assert.equal(normaliseZip("10306-1234"), "10306");
  assert.equal(normaliseZip("070524703"), "07052");
  assert.equal(normaliseZip("n/a"), null);

  assert.equal(normaliseBoroughCode("5"), "5");
  assert.equal(normaliseBoroughCode("SI"), "5");
  assert.equal(normaliseBoroughCode("Staten Island"), "5");
  assert.equal(normaliseBoroughCode("Richmond"), "5");
  assert.equal(normaliseBoroughCode("Richmond County"), "5");
  assert.equal(normaliseBoroughCode("BK"), "3");
  assert.equal(normaliseBoroughCode("Manhattan"), "1");
  assert.equal(normaliseBoroughCode("XX"), null);

  assert.deepEqual(normaliseBblParts("5", "525", "20"), {
    bbl: "5005250020",
    borough: "5",
    block: "00525",
    lot: "0020",
  });
  assert.deepEqual(normaliseBblParts("5", "4420", "69"), {
    bbl: "5044200069",
    borough: "5",
    block: "04420",
    lot: "0069",
  });
  assert.equal(normaliseBbl("5005250020.00000000"), "5005250020");
  assert.equal(normaliseBbl("not-a-bbl"), null);

  assert.equal(normaliseDate("2026-11-24T00:00:00.000"), "2026-11-24");
  assert.equal(normaliseDate("2026-02-30T00:00:00.000"), null);
  assert.equal(normaliseAmount("1900000"), 1900000);
  assert.equal(normaliseAmount("37490.56"), 37490.56);
  assert.equal(normaliseAmount("-1"), null);
  assert.deepEqual(normaliseDocType("DEED"), { code: "DEED", label: "deed" });
  assert.deepEqual(normaliseDocType("MTGE"), { code: "MTGE", label: "mortgage" });
  assert.deepEqual(normaliseDocType("RPTT"), { code: "RPTT", label: "rptt" });
  assert.deepEqual(normaliseDocType("RPTT&RET"), { code: "RPTT&RET", label: "rptt_and_return" });
  assert.deepEqual(normalisePartyType("1"), { code: "1", role: "grantor" });
  assert.deepEqual(normalisePartyType("2"), { code: "2", role: "grantee" });
  assert.deepEqual(normalisePartyType("9"), { code: "9", role: "unknown" });
});

test("CSV parser handles quotes, commas, BOM and CRLF; toRows accepts array/JSON/CSV", () => {
  const csv = '\ufeffid,name,address\r\n1,"Alpha, Inc.","say ""hi"""\r\n2,"O\'Brien",\r\n';
  const rows = parseCsv(csv);
  assert.deepEqual(rows, [
    { id: "1", name: "Alpha, Inc.", address: 'say "hi"' },
    { id: "2", name: "O'Brien", address: "" },
  ]);
  assert.deepEqual(toRows(csv), rows);
  assert.deepEqual(toRows(JSON.stringify(rows)), rows);
  assert.deepEqual(toRows(rows), rows);
  assert.throws(() => parseCsv("a,b\n1\n"), /columns/);
});

test("fixture manifest hashes and row counts match the committed fixture files", () => {
  const manifest = readJson("manifest.json");
  assert.equal(manifest.schema, "recordseal.source-fixture.v1");
  assert.equal(manifest.source_id, "nyc-acris-richmond");
  assert.equal(manifest.jurisdiction, "US-NY-Richmond");
  assert.equal(manifest.county_fips, "36085");
  assert.equal(manifest.retrieved_at, "2026-12-30T06:41:59Z");
  assert.equal(manifest.datasets.length, 4);
  for (const ds of manifest.datasets) {
    const bytes = readFileSync(join(FIXTURES, ds.file));
    const sha = createHash("sha256").update(bytes).digest("hex");
    assert.equal(sha, ds.sha256, `${ds.file} sha256`);
    const rows = JSON.parse(bytes.toString("utf8"));
    assert.equal(rows.length, ds.rows, `${ds.file} row count`);
  }
  assert.deepEqual(manifest.counts.counts_on_2026_12_30, {
    acris_legals_borough_5: 211227,
    acris_master_recorded_borough_5: 0,
    pluto_borough_SI: 125884,
  });
});

test("fixture parse builds parcel and deed records with provenance fields", () => {
  const result = parseFixtures();
  assert.equal(result.source.source_id, "nyc-acris-richmond");
  assert.equal(result.source.jurisdiction, "US-NY-Richmond");
  assert.equal(result.source.county_fips, "36085");
  assert.equal(result.source.borough_code, "5");
  assert.equal(result.source.retrieved_at, "2026-12-30T06:41:59Z");
  assert.equal(result.source.licence_record_id, null);
  assert.equal(result.source.source_url, "https://data.cityofnewyork.us/d/bnx9-e6tj");
  assert.deepEqual(result.summary, { parcels: 6, deeds: 5, skipped: 2 });
  assert.equal(result.records.length, 11);

  for (const record of result.records) {
    assert.equal(record.schema, "recordseal.record.v1");
    assert.equal(record.source_id, "nyc-acris-richmond");
    assert.equal(record.source_class, "property");
    assert.equal(record.jurisdiction, "US-NY-Richmond");
    assert.equal(record.source_version, "nyc-acris-richmond@2026-12-30");
    assert.ok(["parcel", "deed"].includes(record.entity_type));
    assert.equal(typeof record.native_id, "string");
    assert.ok(record.native_id.length > 0);
    assert.match(record.source_url, /^https:\/\/data\.cityofnewyork\.us\/d\//);
    assert.equal(typeof record.source_dataset_id, "string");
    assert.equal(record.retrieved_at, "2026-12-30T06:41:59Z");
    assert.match(record.raw_sha256, HEX64);
    assert.equal(record.licence_record_id, null);
    assert.equal(record.content_type, "application/json");
    assert.equal(record.storage_location, FIXTURES);
    assert.equal(typeof record.payload, "object");
    assert.equal(typeof record.normalised, "object");
    assert.equal(record.raw_sha256, hashRaw(record.payload));
  }
});

test("PLUTO parcel records normalise BBL, address, owner and assessment", () => {
  const result = parseFixtures();
  const parcel = result.records.find((r) => r.entity_type === "parcel" && r.native_id === "5005250020");
  assert.ok(parcel);
  assert.equal(parcel.source_dataset_id, "64uk-42ks");
  assert.equal(parcel.source_url, "https://data.cityofnewyork.us/d/64uk-42ks");
  assert.equal(parcel.normalised.bbl, "5005250020");
  assert.deepEqual(parcel.normalised.bbl_parts, { borough: "5", block: "00525", lot: "0020" });
  assert.equal(parcel.normalised.borough_name, "Staten Island");
  assert.equal(parcel.normalised.county_fips, "36085");
  assert.equal(parcel.normalised.address, "19 BROAD STREET, STATEN ISLAND, NY 10304");
  assert.equal(parcel.normalised.address_normalised, "19 broad st, staten island, ny 10304");
  assert.equal(parcel.normalised.owner.canonical_name, "SALJO ENTERPRISES LTD");
  assert.equal(parcel.normalised.owner.normalised_name, "saljo enterprises ltd");
  assert.equal(parcel.normalised.owner.is_organisation, true);
  assert.equal(parcel.normalised.pluto_version, "26v3");
  assert.equal(parcel.normalised.year_built, 1931);
  assert.equal(parcel.normalised.land_use, "4");
  assert.equal(parcel.normalised.building_class, "K4");
  assert.equal(parcel.normalised.units_residential, 2);
  assert.equal(parcel.normalised.units_total, 3);
  assert.equal(parcel.normalised.lot_area_sqft, 2400);
  assert.equal(parcel.normalised.building_area_sqft, 4225);
  assert.equal(parcel.normalised.assessed_land_usd, 81000);
  assert.equal(parcel.normalised.assessed_total_usd, 169650);
  assert.equal(parcel.normalised.tax_exempt_total_usd, 0);
  assert.equal(parcel.payload.bbl, "5005250020.00000000");

  const legacy = result.records.find((r) => r.entity_type === "parcel" && r.native_id === "5032710024");
  assert.ok(legacy);
  assert.equal(legacy.normalised.address, "357 MC CLEAN AVENUE, STATEN ISLAND, NY 10305");
  assert.equal(legacy.normalised.owner.canonical_name, "CHARLES AIOSA");
  assert.equal(legacy.normalised.year_built, 1960);
  assert.equal(legacy.normalised.assessed_total_usd, 37320);
});

test("ACRIS multi-parcel record combines master, Richmond legals and parties", () => {
  const result = parseFixtures();
  const deed = result.records.find((r) => r.entity_type === "deed" && r.native_id === "2026112300079001");
  assert.ok(deed);
  assert.equal(deed.source_dataset_id, "bnx9-e6tj");
  assert.equal(deed.normalised.doc_type_code, "RPTT");
  assert.equal(deed.normalised.doc_type, "rptt");
  assert.equal(deed.normalised.crfn, "2026000332210");
  assert.equal(deed.normalised.recorded_borough_code, "2");
  assert.equal(deed.normalised.recorded_borough_name, "Bronx");
  assert.deepEqual(deed.normalised.property_borough_codes, ["5"]);
  assert.deepEqual(deed.normalised.property_borough_names, ["Staten Island"]);
  assert.equal(deed.normalised.document_date, "2026-09-18");
  assert.equal(deed.normalised.recorded_date, "2026-11-24");
  assert.equal(deed.normalised.document_amount_usd, 1900000);
  assert.equal(deed.normalised.percent_transferred, 100);
  assert.equal(deed.normalised.parcels.length, 4);
  assert.deepEqual(
    deed.normalised.parcels.map((p) => [p.bbl, p.unit, p.property_type, p.address]),
    [
      ["5005250017", null, "VN", "THOMPSON STREET"],
      ["5005250020", null, "CR", "19 BROAD STREET"],
      ["5005250035", null, "F1", "21 BROAD STREET"],
      ["5005250036", null, "F1", "23 BROAD STREET"],
    ],
  );
  assert.deepEqual(deed.normalised.grantors, ["SALJO ENTERPRISES LTD"]);
  assert.deepEqual(deed.normalised.grantees, ["WKR21-23BROAD LLC"]);
  assert.deepEqual(deed.normalised.owners, ["SALJO ENTERPRISES LTD", "WKR21-23BROAD LLC"]);
  assert.equal(deed.normalised.parties.length, 2);
  assert.equal(deed.normalised.parties[0].is_organisation, true);
  assert.equal(
    deed.normalised.parties[0].address.formatted,
    "19 BROAD STREET, STATEN ISLAND, NY 10304",
  );
  assert.equal(deed.normalised.all_legal_rows, 4);
  assert.equal(deed.normalised.richmond_legal_rows, 4);
  assert.equal(deed.payload.master.document_id, "2026112300079001");
  assert.equal(deed.payload.legals.length, 4);
  assert.equal(deed.payload.parties.length, 2);
});

test("recorded_borough is not Staten Island and does not decide inclusion", () => {
  const result = parseFixtures();
  // ACRIS Real Property Master has no recorded_borough='5' rows in the fixture,
  // matching the citywide count of 0 on 2026-12-30.
  for (const row of readJson("acris-master.json")) {
    assert.notEqual(row.recorded_borough, "5");
  }
  // RPTT&RET recorded in Manhattan (borough 1) with two Richmond legal rows is kept.
  const manhattanRecorded = result.records.find((r) => r.native_id === "2026111900738001");
  assert.ok(manhattanRecorded);
  assert.equal(manhattanRecorded.normalised.doc_type_code, "RPTT&RET");
  assert.equal(manhattanRecorded.normalised.doc_type, "rptt_and_return");
  assert.equal(manhattanRecorded.normalised.recorded_borough_code, "1");
  assert.equal(manhattanRecorded.normalised.recorded_borough_name, "Manhattan");
  assert.deepEqual(
    manhattanRecorded.normalised.parcels.map((p) => p.bbl),
    ["5051580044", "5051580045"],
  );
  assert.deepEqual(manhattanRecorded.normalised.grantors, ["KNICKERBOCKER LANDCO, LLC"]);
  assert.deepEqual(manhattanRecorded.normalised.grantees, ["AIO OPERATING 3 RE, LLC"]);
  assert.equal(manhattanRecorded.normalised.parties[0].is_organisation, true);
  assert.equal(manhattanRecorded.normalised.parties[0].normalised_name, "knickerbocker landco llc");

  // Legacy MTGE recorded in Brooklyn (borough 3) with a Richmond parcel is kept.
  const legacy = result.records.find((r) => r.native_id === "2003012000734001");
  assert.ok(legacy);
  assert.equal(legacy.normalised.doc_type_code, "MTGE");
  assert.equal(legacy.normalised.doc_type, "mortgage");
  assert.equal(legacy.normalised.recorded_borough_code, "3");
  assert.equal(legacy.normalised.recorded_borough_name, "Brooklyn");
  assert.equal(legacy.normalised.document_date, "2002-12-04");
  assert.equal(legacy.normalised.recorded_date, "2003-02-07");
  assert.equal(legacy.normalised.document_amount_usd, 37490.56);
  assert.equal(legacy.normalised.parcels[0].bbl, "5032710024");
  assert.deepEqual(legacy.normalised.grantors, ["CHARLES AIOSA", "JOSEPHINE AIOSA"]);
  assert.deepEqual(legacy.normalised.grantees, ["FIRST FINANCIAL EQUITIES, INC."]);
});

test("legal addresses drop N/A street numbers and preserve unit/parcel detail", () => {
  const result = parseFixtures();
  const deed = result.records.find((r) => r.native_id === "2026111900177001");
  assert.ok(deed);
  const sorted = [...deed.normalised.parcels].sort((a, b) => (a.bbl < b.bbl ? -1 : 1));
  assert.deepEqual(
    sorted.map((p) => [p.bbl, p.street_number, p.street_name, p.address, p.property_type]),
    [
      ["5077930065", "5", "HAYWOOD", "5 HAYWOOD", "RG"],
      ["5077930102", null, "PAGE AVENUE", "PAGE AVENUE", "VR"],
    ],
  );
  assert.deepEqual(sorted.map((p) => p.bbl), ["5077930065", "5077930102"]);
  assert.deepEqual(deed.normalised.grantors, ["MOHSAN AKBAR", "AYESHA IDRIS"]);
  assert.deepEqual(deed.normalised.grantees, ["5 HAYWOOD LLC"]);
});

test("Richmond filter skips non-Richmond parcels and documents with no Richmond legal row", () => {
  const result = parseFixtures();
  assert.equal(result.records.some((r) => r.native_id === "2026112400925001"), false);
  assert.deepEqual(result.skipped, [
    { entity_type: "parcel", native_id: "3056720056.00000000", reason: "outside-richmond" },
    { entity_type: "deed", native_id: "2026112400925001", reason: "no-richmond-legal-row" },
  ]);
  for (const record of result.records) {
    if (record.entity_type === "parcel") {
      assert.equal(record.normalised.borough_code, "5");
      assert.equal(record.normalised.county_fips, "36085");
    } else {
      assert.ok(record.normalised.richmond_legal_rows > 0);
      assert.ok(record.normalised.property_borough_codes.includes("5"));
    }
  }
});

test("parser reports duplicate native ids and missing legal rows without throwing", () => {
  const master = [
    { document_id: "DOC-1", recorded_borough: "2", doc_type: "RPTT" },
    { document_id: "DOC-1", recorded_borough: "2", doc_type: "RPTT" },
    { document_id: "DOC-2", recorded_borough: "1", doc_type: "RPTT" },
  ];
  const legals = [
    { document_id: "DOC-1", borough: "5", block: "1", lot: "2" },
  ];
  const result = parseRichmondCounty(
    { master, legals, parties: [], pluto: [] },
    { retrievedAt: "2026-12-30T06:41:59Z" },
  );
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].native_id, "DOC-1");
  assert.deepEqual(result.skipped, [
    { entity_type: "deed", native_id: "DOC-1", reason: "duplicate-native-id" },
    { entity_type: "deed", native_id: "DOC-2", reason: "no-legal-rows" },
  ]);
});

test("parser accepts CSV input and hashes the same payload as JSON input", () => {
  const docId = "2026112300079001";
  const master = readJson("acris-master.json").filter((r) => r.document_id === docId);
  const legals = readJson("acris-legals.json").filter((r) => r.document_id === docId);
  const parties = readJson("acris-parties.json").filter((r) => r.document_id === docId);
  const csvResult = parseRichmondCounty({
    master: csvFromRows(master),
    legals: csvFromRows(legals),
    parties: csvFromRows(parties),
    pluto: [],
  });
  assert.deepEqual(csvResult.summary, { parcels: 0, deeds: 1, skipped: 0 });
  const deed = csvResult.records[0];
  assert.equal(deed.native_id, docId);
  assert.equal(deed.normalised.parcels.length, 4);
  assert.equal(deed.normalised.parcels[1].bbl, "5005250020");
  assert.deepEqual(deed.normalised.grantors, ["SALJO ENTERPRISES LTD"]);
  const jsonResult = parseRichmondCounty({ master, legals, parties, pluto: [] });
  assert.equal(deed.raw_sha256, jsonResult.records[0].raw_sha256);
});

test("canonicalJson and sha256Hex are stable", () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] }), '{"a":[2,{"c":3,"d":4}],"b":1}');
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("catalogue entry matches the catalogue schema fields and module config", () => {
  const lines = readFileSync(join(ROOT, "catalogue.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  const entry = JSON.parse(lines[0]);
  const config = loadSourceConfig();
  const required = [
    "source_id", "jurisdiction", "jurisdiction_level", "fips", "fips_level", "fips_note",
    "category", "source_name", "url", "access_method", "format", "update_frequency",
    "terms_url", "licence_summary", "licence_status", "crawlable_without_login",
    "staged_status", "row_count", "row_count_note", "last_fetched", "snapshot_sha256",
    "snapshot_path", "snapshot_bytes", "slice_path", "slice_sha256", "slice_rows",
    "snapshot_note", "provenance", "notes",
  ];
  assert.deepEqual(Object.keys(entry).sort(), [...required].sort());
  for (const key of required) assert.ok(key in entry, `missing ${key}`);
  assert.equal(entry.source_id, config.source_id);
  assert.equal(entry.jurisdiction_level, "county");
  assert.equal(entry.fips, config.county_fips);
  assert.equal(entry.fips, "36085");
  assert.equal(entry.fips_level, "county");
  assert.equal(entry.category, "property");
  assert.equal(entry.access_method, "socrata-api");
  assert.equal(entry.format, "json");
  assert.equal(entry.update_frequency, "monthly");
  assert.equal(entry.crawlable_without_login, true);
  assert.equal(entry.staged_status, "candidate_not_staged");
  assert.equal(entry.licence_status, "terms_not_read");
  assert.equal(entry.licence_status, config.licence_status);
  assert.equal(entry.terms_url, config.terms_url);
  assert.match(entry.url, /^https?:\/\//);
  assert.match(entry.terms_url, /^https?:\/\//);
  assert.match(entry.fips, /^[0-9]{5}$/);
  assert.match(entry.last_fetched, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(entry.last_fetched, config.retrieved_at);
  assert.equal(entry.snapshot_sha256, null);
  assert.equal(entry.staged_status === "candidate_not_staged", true);
  assert.ok(entry.licence_summary.length > 0);
  assert.ok(entry.provenance.length > 0);
  assert.ok(entry.row_count_note.includes("211,227"));
  assert.ok(entry.row_count_note.includes("125,884"));
  assert.ok(entry.row_count_note.includes("recorded_borough 5 rows = 0"));
  assert.ok(entry.notes.includes("Legals.borough='5'"));
});
