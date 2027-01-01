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
  parseKingsCounty,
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

test("normaliser: party names reorder people, detect organisations, and normalise tokens", () => {
  assert.deepEqual(normalisePartyName("LI, QI ZHEN"), {
    raw: "LI, QI ZHEN",
    canonical_name: "QI ZHEN LI",
    normalised_name: "qi zhen li",
    is_organisation: false,
  });
  const trust = normalisePartyName("JENNY QI ZHEN LI LIVING TRUST");
  assert.equal(trust.canonical_name, "JENNY QI ZHEN LI LIVING TRUST");
  assert.equal(trust.normalised_name, "jenny qi zhen li living trust");
  assert.equal(trust.is_organisation, true);
  const llc = normalisePartyName("ALI SALEH REALTY LLC");
  assert.equal(llc.is_organisation, true);
  assert.equal(normalisePartyName("  O'Brien,  Mary-Ann ").normalised_name, "mary ann o brien");
});

test("normaliser: addresses, ZIP, BBL and dates/amounts/codes", () => {
  assert.deepEqual(
    normaliseAddress({
      line1: "861 55TH STREET",
      city: "BROOKLYN",
      state: "NY",
      zip: "11220-1234",
      country: "US",
    }),
    {
      line1: "861 55TH STREET",
      line2: null,
      city: "BROOKLYN",
      state: "NY",
      postal_code: "11220",
      country: "US",
      formatted: "861 55TH STREET, BROOKLYN, NY 11220",
      normalised: "861 55th st, brooklyn, ny 11220",
    },
  );
  assert.equal(normaliseZip("zip 11220-9999"), "11220");
  assert.equal(normaliseZip("n/a"), null);

  assert.equal(normaliseBoroughCode("3"), "3");
  assert.equal(normaliseBoroughCode("BK"), "3");
  assert.equal(normaliseBoroughCode("Brooklyn"), "3");
  assert.equal(normaliseBoroughCode("MN"), "1");
  assert.equal(normaliseBoroughCode("Queens"), "4");
  assert.equal(normaliseBoroughCode("XX"), null);

  assert.deepEqual(normaliseBblParts("3", "5672", "56"), {
    bbl: "3056720056",
    borough: "3",
    block: "05672",
    lot: "0056",
  });
  assert.equal(normaliseBbl("3056720056.00000000"), "3056720056");
  assert.equal(normaliseBbl("not-a-bbl"), null);

  assert.equal(normaliseDate("2026-10-30T00:00:00.000"), "2026-10-30");
  assert.equal(normaliseDate("2026-02-30T00:00:00.000"), null);
  assert.equal(normaliseAmount("420000.00"), 420000);
  assert.equal(normaliseAmount("12.345"), 12.35);
  assert.equal(normaliseAmount("-1"), null);
  assert.deepEqual(normaliseDocType("DEED"), { code: "DEED", label: "deed" });
  assert.deepEqual(normaliseDocType("MTGE"), { code: "MTGE", label: "mortgage" });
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
  assert.equal(manifest.source_id, "nyc-acris-kings");
  assert.equal(manifest.jurisdiction, "US-NY-Kings");
  assert.equal(manifest.county_fips, "36047");
  assert.equal(manifest.datasets.length, 4);
  for (const ds of manifest.datasets) {
    const bytes = readFileSync(join(FIXTURES, ds.file));
    const sha = createHash("sha256").update(bytes).digest("hex");
    assert.equal(sha, ds.sha256, `${ds.file} sha256`);
    const rows = JSON.parse(bytes.toString("utf8"));
    assert.equal(rows.length, ds.rows, `${ds.file} row count`);
  }
});

test("fixture parse builds parcel and deed records with provenance fields", () => {
  const result = parseFixtures();
  assert.equal(result.source.source_id, "nyc-acris-kings");
  assert.equal(result.source.jurisdiction, "US-NY-Kings");
  assert.equal(result.source.county_fips, "36047");
  assert.equal(result.source.retrieved_at, "2026-12-30T04:55:17Z");
  assert.equal(result.source.licence_record_id, null);
  assert.deepEqual(result.summary, { parcels: 3, deeds: 3, skipped: 1 });
  assert.equal(result.records.length, 6);

  for (const record of result.records) {
    assert.equal(record.schema, "recordseal.record.v1");
    assert.equal(record.source_id, "nyc-acris-kings");
    assert.equal(record.source_class, "property");
    assert.equal(record.jurisdiction, "US-NY-Kings");
    assert.equal(record.source_version, "nyc-acris-kings@2026-12-30");
    assert.ok(["parcel", "deed"].includes(record.entity_type));
    assert.equal(typeof record.native_id, "string");
    assert.ok(record.native_id.length > 0);
    assert.match(record.source_url, /^https:\/\/data\.cityofnewyork\.us\/d\//);
    assert.equal(typeof record.source_dataset_id, "string");
    assert.equal(record.retrieved_at, "2026-12-30T04:55:17Z");
    assert.match(record.raw_sha256, HEX64);
    assert.equal(record.licence_record_id, null);
    assert.equal(record.content_type, "application/json");
    assert.equal(typeof record.payload, "object");
    assert.equal(typeof record.normalised, "object");
    assert.equal(record.raw_sha256, hashRaw(record.payload));
  }
});

test("PLUTO parcel records normalise BBL, address and owner", () => {
  const result = parseFixtures();
  const parcel = result.records.find((r) => r.entity_type === "parcel" && r.native_id === "3056720056");
  assert.ok(parcel);
  assert.equal(parcel.source_dataset_id, "64uk-42ks");
  assert.equal(parcel.source_url, "https://data.cityofnewyork.us/d/64uk-42ks");
  assert.equal(parcel.normalised.bbl, "3056720056");
  assert.deepEqual(parcel.normalised.bbl_parts, { borough: "3", block: "05672", lot: "0056" });
  assert.equal(parcel.normalised.borough_name, "Brooklyn");
  assert.equal(parcel.normalised.county_fips, "36047");
  assert.equal(parcel.normalised.address, "861 55 STREET, BROOKLYN, NY 11220");
  assert.equal(parcel.normalised.address_normalised, "861 55 st, brooklyn, ny 11220");
  assert.equal(parcel.normalised.owner.canonical_name, "QI ZHEN LI");
  assert.equal(parcel.normalised.owner.normalised_name, "qi zhen li");
  assert.equal(parcel.normalised.year_built, 1920);
  assert.equal(parcel.normalised.assessed_total_usd, 108300);
  assert.equal(parcel.payload.bbl, "3056720056.00000000");
});

test("ACRIS deed record combines master, Kings legals and parties", () => {
  const result = parseFixtures();
  const deed = result.records.find((r) => r.entity_type === "deed" && r.native_id === "2026110200200001");
  assert.ok(deed);
  assert.equal(deed.source_dataset_id, "bnx9-e6tj");
  assert.equal(deed.normalised.doc_type_code, "DEED");
  assert.equal(deed.normalised.doc_type, "deed");
  assert.equal(deed.normalised.recorded_borough_code, "3");
  assert.equal(deed.normalised.recorded_borough_name, "Brooklyn");
  assert.deepEqual(deed.normalised.property_borough_codes, ["3"]);
  assert.equal(deed.normalised.document_date, "2026-10-30");
  assert.equal(deed.normalised.recorded_date, "2026-11-27");
  assert.equal(deed.normalised.document_amount_usd, 0);
  assert.equal(deed.normalised.percent_transferred, 100);
  assert.equal(deed.normalised.parcels.length, 1);
  assert.equal(deed.normalised.parcels[0].bbl, "3056720056");
  assert.equal(deed.normalised.parcels[0].address, "861 55 STREET");
  assert.deepEqual(deed.normalised.grantors, ["QI ZHEN LI", "JENNY QI ZHEN LI"]);
  assert.deepEqual(deed.normalised.grantees, [
    "JENNY QI ZHEN LI LIVING TRUST",
    "JENNY QI ZHEN LI AS TRUSTEE",
  ]);
  assert.equal(deed.normalised.parties.length, 4);
  assert.equal(deed.normalised.parties[0].address.formatted, "861 55TH STREET, BROOKLYN, NY 11220");
  assert.equal(deed.payload.master.document_id, "2026110200200001");
  assert.equal(deed.payload.legals.length, 1);
  assert.equal(deed.payload.parties.length, 4);
});

test("multi-parcel condo deed keeps both Kings parcels and units", () => {
  const result = parseFixtures();
  const deed = result.records.find((r) => r.entity_type === "deed" && r.native_id === "2026111900834001");
  assert.ok(deed);
  assert.equal(deed.normalised.parcels.length, 2);
  assert.deepEqual(
    deed.normalised.parcels.map((p) => [p.bbl, p.unit, p.property_type]),
    [
      ["3072791727", "10J", "SC"],
      ["3072791027", "25", "PS"],
    ],
  );
  assert.equal(deed.normalised.document_amount_usd, 20);
  assert.equal(deed.normalised.parties.length, 5);
  assert.deepEqual(deed.normalised.grantors, ["ROSALIA KALIKHMAN", "ABRAM KALIKHMAN"]);
  assert.equal(deed.normalised.grantees.length, 3);
});

test("Kings filter uses legal borough, not recorded_borough", () => {
  const result = parseFixtures();
  // MTGE recorded in Manhattan (borough 1) but conveying a Kings parcel is included.
  const mtge = result.records.find((r) => r.native_id === "2023010500011001");
  assert.ok(mtge);
  assert.equal(mtge.normalised.doc_type, "mortgage");
  assert.equal(mtge.normalised.recorded_borough_code, "1");
  assert.equal(mtge.normalised.recorded_borough_name, "Manhattan");
  assert.deepEqual(mtge.normalised.property_borough_codes, ["3"]);
  assert.equal(mtge.normalised.parcels[0].bbl, "3056600059");
  assert.equal(mtge.normalised.document_amount_usd, 420000);
  assert.deepEqual([...mtge.normalised.grantors].sort(), ["CHAIM BABAD", "RACHEL BABAD"]);
  assert.deepEqual(mtge.normalised.grantees, ["MERS"]);

  // A deed recorded in Brooklyn but conveying a Bronx parcel is skipped, not mixed in.
  assert.equal(result.records.some((r) => r.native_id === "2026092901143001"), false);
  assert.deepEqual(result.skipped, [
    { entity_type: "deed", native_id: "2026092901143001", reason: "no-kings-legal-row" },
  ]);
});

test("parser accepts CSV input for all four datasets", () => {
  const csv = (rows) => {
    const keys = Object.keys(rows[0]);
    const esc = (v) => {
      const s = String(v ?? "");
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [keys.join(","), ...rows.map((r) => keys.map((k) => esc(r[k])).join(","))].join("\n");
  };
  const master = readJson("acris-master.json").filter((r) => r.document_id === "2026110200200001");
  const legals = readJson("acris-legals.json").filter((r) => r.document_id === "2026110200200001");
  const parties = readJson("acris-parties.json").filter((r) => r.document_id === "2026110200200001");
  const pluto = readJson("pluto-parcels.json").filter((r) => r.block === "5672" && r.lot === "56");
  const result = parseKingsCounty({
    master: csv(master),
    legals: csv(legals),
    parties: csv(parties),
    pluto: csv(pluto),
  });
  assert.deepEqual(result.summary, { parcels: 1, deeds: 1, skipped: 0 });
  const deed = result.records.find((r) => r.entity_type === "deed");
  assert.equal(deed.native_id, "2026110200200001");
  assert.equal(deed.normalised.parcels[0].bbl, "3056720056");
  assert.equal(deed.normalised.grantors[0], "QI ZHEN LI");
  // Canonical JSON hashing is identical for CSV and JSON inputs.
  const jsonResult = parseKingsCounty({ master, legals, parties, pluto });
  assert.equal(deed.raw_sha256, jsonResult.records.find((r) => r.entity_type === "deed").raw_sha256);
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
  assert.ok(entry.row_count_note.includes("7,508,323"));
});
