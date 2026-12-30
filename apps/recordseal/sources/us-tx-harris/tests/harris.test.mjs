import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  CATALOGUE_ENTRY,
  CLERK,
  CLERK_SOURCE_ID,
  CLERK_SOURCE_VERSION,
  DATASET,
  LICENCE,
  SOURCE_ID,
  SOURCE_VERSION,
  formatAccount,
  normaliseAccount,
  normaliseClerkFileNumber,
  normaliseClerkRecord,
  normaliseClerkRecords,
  normaliseDate,
  normaliseHcadRecord,
  normaliseHcadRecords,
  normaliseName,
  parseClerkRow,
  parseClerkSearchHtml,
  parseClerkSearchRowsHtml,
  parseHcadAccount,
  parseHcadBundle,
  parseHcadTsv,
  parseHarrisFixture,
  sha256Hex,
  stableStringify,
} from "../index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "..");
const REPO_ROOT = resolve(HERE, "../../../../..");
const FIXTURE_PATH = join(
  MODULE_DIR,
  "fixtures",
  "harris-hcad-clerk-2026-12-30-slice.json",
);
const fixtureText = readFileSync(FIXTURE_PATH, "utf8");
const fixture = JSON.parse(fixtureText);
const fixtureSha = createHash("sha256").update(readFileSync(FIXTURE_PATH)).digest("hex");

const parsed = parseHarrisFixture(fixture);
const hcadRaw = parsed.hcadRecords;
const clerkRaw = parsed.clerkRecords;
const hcadRecords = normaliseHcadRecords(hcadRaw);
const clerkRecords = normaliseClerkRecords(clerkRaw);
const hcadByAccount = Object.fromEntries(
  hcadRecords.map((record) => [record.parcel.account, record]),
);
const clerkByFile = Object.fromEntries(
  clerkRecords.map((record) => [record.document.file_number, record]),
);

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
  assert.deepEqual(Object.keys(jsonEntry).sort(), [...required].sort());
  assert.equal(jsonEntry.source_id, SOURCE_ID);
  assert.equal(jsonEntry.jurisdiction_level, "county");
  assert.equal(jsonEntry.fips, "48201");
  assert.equal(jsonEntry.fips_level, "county");
  assert.equal(jsonEntry.category, "property");
  assert.equal(jsonEntry.access_method, "http-bulk");
  assert.equal(jsonEntry.format, "zip");
  assert.equal(jsonEntry.update_frequency, "annual");
  assert.equal(jsonEntry.licence_status, "terms_not_read");
  assert.equal(jsonEntry.crawlable_without_login, true);
  assert.equal(jsonEntry.staged_status, "slice_staged");
  assert.equal(jsonEntry.row_count, DATASET.row_counts.real_acct);
  assert.equal(jsonEntry.last_fetched, fixture.fetched_at);
  assert.match(jsonEntry.url, /^https?:\/\//);
  assert.match(jsonEntry.terms_url, /^https?:\/\//);
  assert.match(jsonEntry.slice_sha256, /^[0-9a-f]{64}$/);
  assert.equal(jsonEntry.slice_sha256, fixtureSha, "slice_sha256 must match the fixture file bytes");
  assert.equal(jsonEntry.slice_rows, 6);
  const slicePath = resolve(REPO_ROOT, jsonEntry.slice_path);
  assert.equal(slicePath, FIXTURE_PATH);
  assert.ok(existsSync(slicePath));
  assert.equal(jsonEntry.snapshot_sha256, null);
  assert.equal(jsonEntry.snapshot_bytes, null);
  assert.match(jsonEntry.snapshot_note, /Real_acct_owner\.zip/);
});

test("fixture parses into 3 HCAD parcel raw records and 3 Clerk deed raw records with provenance", () => {
  assert.equal(hcadRaw.length, 3);
  assert.equal(clerkRaw.length, 3);
  assert.deepEqual(
    hcadRaw.map((record) => record.native_id),
    ["0010020000001", "0011750000001", "0020720000014"],
  );
  assert.deepEqual(
    clerkRaw.map((record) => record.native_id),
    ["RP-2026-477789", "RP-2026-477787", "RP-2026-477779"],
  );

  for (const raw of hcadRaw) {
    assert.equal(raw.schema, "recordseal.record.v1");
    assert.equal(raw.id, `${SOURCE_ID}:${raw.native_id}`);
    assert.equal(raw.source_id, SOURCE_ID);
    assert.equal(raw.source_class, "property");
    assert.equal(raw.source_version, SOURCE_VERSION);
    assert.equal(raw.jurisdiction, "US-TX-48201");
    assert.equal(raw.entity_type, "parcel");
    assert.equal(raw.source_url, DATASET.zip_url);
    assert.equal(raw.source_dataset_id, "hcad-cama-real_acct_owner");
    assert.equal(raw.retrieved_at, fixture.fetched_at);
    assert.equal(raw.content_type, "application/json");
    assert.equal(raw.licence_record_id, null);
    assert.equal(raw.storage_location, null);
    assert.equal(raw.promoted_at, null);
    assert.match(raw.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(raw.raw_sha256, sha256Hex(stableStringify(raw.payload)));
    assert.equal(raw.payload.real_acct.acct, raw.native_id);
    assert.ok(Array.isArray(raw.payload.owners));
    assert.ok(Array.isArray(raw.payload.deeds));
    for (const row of [...raw.payload.owners, ...raw.payload.deeds]) {
      assert.equal(row.acct, raw.native_id);
    }
  }

  for (const raw of clerkRaw) {
    assert.equal(raw.schema, "recordseal.record.v1");
    assert.equal(raw.id, `${CLERK_SOURCE_ID}:${raw.native_id}`);
    assert.equal(raw.source_id, CLERK_SOURCE_ID);
    assert.equal(raw.source_class, "property");
    assert.equal(raw.source_version, CLERK_SOURCE_VERSION);
    assert.equal(raw.jurisdiction, "US-TX-48201");
    assert.equal(raw.entity_type, "deed");
    assert.equal(raw.source_dataset_id, "harris-clerk-rp-search");
    assert.equal(raw.retrieved_at, fixture.clerk.fetched_at);
    assert.equal(raw.licence_record_id, null);
    assert.equal(raw.promoted_at, null);
    assert.match(raw.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(raw.raw_sha256, sha256Hex(stableStringify(raw.payload)));
    assert.equal(raw.payload.file_number, raw.native_id);
    assert.equal(
      raw.source_url,
      `https://www.cclerk.hctx.net/applications/websearch/RP.aspx?file_number=${raw.native_id}`,
    );
    assert.ok(Array.isArray(raw.payload.parties));
    assert.ok(raw.payload.legal && typeof raw.payload.legal === "object");
  }
});

test("HCAD TSV parser reads the real_acct header and rejects malformed TSV", () => {
  const tsv = [
    "acct\tyr\tsite_addr_1\tlgl_1",
    "0010020000001             \t2026\t907 COMMERCE ST\tTR 15 BLK 2",
    "0010010000013            \t2026\t0 COMMERCE ST\tALL BLK 1",
  ].join("\n");
  const rows = parseHcadTsv(tsv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    acct: "0010020000001",
    yr: "2026",
    site_addr_1: "907 COMMERCE ST",
    lgl_1: "TR 15 BLK 2",
  });
  assert.throws(() => parseHcadTsv(""), /empty/);
  assert.throws(() => parseHcadTsv("acct\t\tyr\n1\t2\t3"), /empty column/);
  assert.throws(() => parseHcadTsv(null), /must be a string/);
});

test("HCAD parser validates account numbers, row ownership and retrieved_at", () => {
  const bundle = fixture.hcad.accounts[0];
  const context = { retrieved_at: fixture.hcad.fetched_at };
  assert.throws(() => parseHcadAccount(bundle, {}), /retrieved_at/);
  assert.throws(
    () => parseHcadAccount(bundle, { retrieved_at: "not-a-date" }),
    /retrieved_at/,
  );
  assert.throws(
    () =>
      parseHcadAccount(
        { ...bundle, real_acct: { ...bundle.real_acct, acct: "12345" } },
        context,
      ),
    /invalid acct/,
  );
  assert.throws(
    () =>
      parseHcadAccount(
        { ...bundle, owners: [{ ...bundle.owners[0], acct: "0010010000013" }] },
        context,
      ),
    /belongs to account/,
  );
  assert.throws(
    () =>
      parseHcadAccount(
        { ...bundle, deeds: [{ ...bundle.deeds[0], acct: "0010010000013" }] },
        context,
      ),
    /belongs to account/,
  );
  assert.throws(
    () => parseHcadBundle({ ...fixture.hcad, accounts: [bundle, bundle] }, { retrieved_at: fixture.fetched_at }),
    /duplicate HCAD account/,
  );
  assert.throws(() => parseHcadBundle({}, context), /accounts/);
  assert.throws(
    () =>
      parseHcadBundle(
        [
          {
            ...bundle,
            real_acct: { ...bundle.real_acct, acct: "12345" },
          },
        ],
        { retrieved_at: "2026-12-30T14:16:30Z" },
      ),
    /invalid acct/,
  );
});

test("parser canonicalises raw_sha256 under key order and accepts explicit context overrides", () => {
  const bundle = fixture.hcad.accounts[0];
  const context = { retrieved_at: "2026-12-30T14:16:30Z" };
  const reversed = Object.fromEntries(Object.entries(bundle).reverse());
  const a = parseHcadAccount(bundle, context);
  const b = parseHcadAccount(reversed, { ...context, source_version: "test-version" });
  assert.equal(a.raw_sha256, b.raw_sha256);
  assert.equal(b.source_version, "test-version");
  assert.equal(
    stableStringify({ b: 1, a: [2, { d: 4, c: 3 }] }),
    '{"a":[2,{"c":3,"d":4}],"b":1}',
  );
});

test("Clerk search HTML parser extracts DEED rows with parties and legal description", () => {
  const html = fixture.clerk.deed_rows_html.join("\n");
  const rows = parseClerkSearchRowsHtml(html);
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((row) => row.file_number),
    ["RP-2026-477789", "RP-2026-477787", "RP-2026-477779"],
  );
  const southcrest = rows[0];
  assert.equal(southcrest.file_date, "12/01/2026");
  assert.equal(southcrest.instrument_type, "DEED");
  assert.equal(southcrest.pages, 4);
  assert.equal(southcrest.film_code, "RP-2026-477789");
  assert.deepEqual(southcrest.parties, [
    { role: "Grantor", name: "BONHAM STEPHEN P" },
    { role: "Grantee", name: "BONHAM JUSTINE L" },
    { role: "Grantee", name: "BONHAM PAUL L" },
    { role: "Grantee", name: "BONHAM STEPHEN P" },
  ]);
  assert.deepEqual(southcrest.legal, {
    subdivision: "SOUTHCREST",
    section: "4",
    lot: "13",
    block: "32",
  });

  const filtered = parseClerkSearchHtml(html, {
    retrieved_at: fixture.clerk.fetched_at,
    instrument_type: "DEED",
  });
  assert.equal(filtered.length, 3);
  const none = parseClerkSearchHtml(html, {
    retrieved_at: fixture.clerk.fetched_at,
    instrument_type: "W/D",
  });
  assert.equal(none.length, 0);

  assert.throws(() => parseClerkSearchRowsHtml("<html></html>"), /no result rows/);
  assert.throws(() => parseClerkSearchRowsHtml(null), /must be a string/);
  assert.throws(
    () =>
      parseClerkRow(
        { file_number: "not a file", file_date: "12/01/2026", parties: [], legal: {} },
        { retrieved_at: fixture.clerk.fetched_at },
      ),
    /invalid file_number/,
  );
  assert.throws(() => parseClerkRow(rows[0], {}), /retrieved_at/);
  assert.throws(
    () =>
      parseClerkSearchHtml(html + "\n" + html, {
        retrieved_at: fixture.clerk.fetched_at,
      }),
    /duplicate Clerk file number/,
  );
});

test("HCAD normaliser builds the canonical parcel record for the 2019 residence 0020720000014", () => {
  const record = hcadByAccount["0020720000014"];
  assert.equal(record.schema, "recordseal.record.v1");
  assert.equal(record.record_id, `${SOURCE_ID}:0020720000014`);
  assert.equal(record.id, record.record_id);
  assert.equal(record.source_id, SOURCE_ID);
  assert.equal(record.source_class, "property");
  assert.equal(record.source_version, SOURCE_VERSION);
  assert.equal(record.jurisdiction, "US-TX-48201");
  assert.equal(record.jurisdiction_name, "Harris County, Texas");
  assert.equal(record.fips, "48201");
  assert.equal(record.entity_type, "parcel");
  assert.equal(record.record_type, "parcel");

  assert.equal(record.parcel.account, "0020720000014");
  assert.equal(record.parcel.account_formatted, "002-072-000-0014");
  assert.equal(record.parcel.tax_year, 2026);
  assert.equal(record.parcel.situs_address, "1700 ST CHARLES ST");
  assert.equal(record.parcel.situs_city, "HOUSTON");
  assert.equal(record.parcel.situs_state, "TX");
  assert.equal(record.parcel.situs_zip, "77003");
  assert.equal(record.parcel.legal_description, "TRS 4 4A 4C 5 & 5A SSBB");
  assert.deepEqual(record.parcel.legal_lines, ["TRS 4 4A 4C 5 & 5A", "SSBB"]);
  assert.equal(record.parcel.state_class, "A1");
  assert.equal(record.parcel.map_facet, "5456A");
  assert.equal(record.parcel.key_map, "493V");
  assert.equal(record.parcel.neighborhood_code, "7116.01");
  assert.equal(record.parcel.market_area_1, "140");
  assert.equal(record.parcel.acreage, 0.1277);
  assert.equal(record.parcel.land_area_sqft, 5564);
  assert.equal(record.parcel.building_area_sqft, 2534);
  assert.equal(record.parcel.year_improved, 2019);
  assert.deepEqual(record.parcel.jurisdictions, [
    "001",
    "040",
    "041",
    "042",
    "043",
    "044",
    "048",
    "061",
    "995",
  ]);

  assert.equal(record.owners.length, 1);
  assert.equal(record.owners[0].name, "CANALES GIL JR");
  assert.equal(record.owners[0].normalised_name, "canales gil jr");
  assert.equal(record.owners[0].percent_owned, 1);

  assert.equal(record.valuation.land_value, 253352);
  assert.equal(record.valuation.improvement_value, 432624);
  assert.equal(record.valuation.assessed_value, 685976);
  assert.equal(record.valuation.total_appraised_value, 685976);
  assert.equal(record.valuation.total_market_value, 685976);
  assert.equal(record.valuation.prior_total_market_value, 698360);
  assert.equal(record.valuation.value_status, "Noticed");
  assert.equal(record.valuation.certified_date, "2026-06-26");

  assert.equal(record.dates.new_owner_date, "2015-11-19");
  assert.equal(record.dates.revision_date, "2023-04-19");

  assert.equal(record.deed.history.length, 2);
  assert.equal(record.deed.latest.deed_id, 1);
  assert.equal(record.deed.latest.date_of_sale, "2015-11-19");
  assert.equal(record.deed.latest.clerk_file_number, "0531351");
  assert.equal(record.deed.latest.clerk_year, 2015);

  assert.deepEqual(record.identifiers, [
    { scheme: "hcad_account", value: "0020720000014", jurisdiction: "US-TX-48201" },
    { scheme: "hcad_account_formatted", value: "002-072-000-0014", jurisdiction: "US-TX-48201" },
    { scheme: "harris_clerk_file_number", value: "0531351", jurisdiction: "US-TX-48201" },
    { scheme: "harris_clerk_file_number", value: "0285705", jurisdiction: "US-TX-48201" },
  ]);

  const factNames = record.facts.map((fact) => fact.name);
  assert.ok(factNames.includes("parcel.hcad_account"));
  assert.ok(factNames.includes("valuation.total_market_value"));
  assert.ok(factNames.includes("deed.latest.clerk_file_number"));
  for (const fact of record.facts) {
    assert.equal(fact.source_class, "property");
    assert.equal(fact.retrieved_at, fixture.fetched_at);
    assert.equal(fact.match_confidence, 1);
  }
  assert.equal(
    record.facts.find((fact) => fact.name === "deed.latest.clerk_file_number").value,
    "0531351",
  );
});

test("HCAD normaliser carries the 2026 Clerk file number and no mailing address", () => {
  const record = hcadByAccount["0011750000001"];
  assert.equal(record.parcel.account, "0011750000001");
  assert.equal(record.parcel.situs_address, "2017 LAMAR ST");
  assert.equal(record.parcel.state_class, "X1");
  assert.equal(record.parcel.legal_description, "TRS 1 & 2 BLK 179 (NM) SSBB");
  assert.equal(record.parcel.year_improved, 1950);
  assert.equal(record.owners[0].name, "STATE OF TEXAS");
  assert.equal(record.valuation.land_value, 0);
  assert.equal(record.valuation.prior_total_market_value, 554149);
  assert.equal(record.deed.latest.date_of_sale, "2025-10-02");
  assert.equal(record.deed.latest.clerk_year, 2026);
  assert.equal(record.deed.latest.clerk_file_number, "RP-2026-165812");

  const commercial = hcadByAccount["0010020000001"];
  assert.equal(commercial.parcel.situs_address, "907 COMMERCE ST");
  assert.equal(commercial.parcel.state_class, "F1");
  assert.equal(commercial.parcel.legal_description, "TR 15 BLK 2 SSBB");
  assert.equal(commercial.parcel.year_improved, null);
  assert.equal(commercial.owners[0].name, "907 COMMERCE LP");
  assert.equal(commercial.deed.latest.clerk_file_number, "0512340");
  assert.equal(commercial.deed.latest.date_of_sale, "2012-10-31");

  // Mailing address is in the raw payload (source truth) but not normalised.
  const normalisedJson = JSON.stringify(hcadRecords);
  assert.equal(normalisedJson.includes("510 BERING DR"), false);
  assert.equal(normalisedJson.includes("mail_addr_1"), false);
  assert.equal(normalisedJson.includes("2825 WILCREST DR"), false);
  assert.equal(normalisedJson.includes("PO BOX 1386"), false);
});

test("Clerk normaliser builds the canonical DEED record for RP-2026-477789 (SOUTHCREST)", () => {
  const record = clerkByFile["RP-2026-477789"];
  assert.equal(record.schema, "recordseal.record.v1");
  assert.equal(record.record_id, `${CLERK_SOURCE_ID}:RP-2026-477789`);
  assert.equal(record.source_id, CLERK_SOURCE_ID);
  assert.equal(record.source_class, "property");
  assert.equal(record.source_version, CLERK_SOURCE_VERSION);
  assert.equal(record.jurisdiction, "US-TX-48201");
  assert.equal(record.fips, "48201");
  assert.equal(record.entity_type, "deed");
  assert.equal(record.record_type, "deed");

  assert.equal(record.document.file_number, "RP-2026-477789");
  assert.equal(record.document.file_date, "2026-12-01");
  assert.equal(record.document.file_date_raw, "12/01/2026");
  assert.equal(record.document.instrument_type, "DEED");
  assert.equal(record.document.pages, 4);
  assert.equal(record.document.film_code, "RP-2026-477789");
  assert.equal(record.document.volume, null);
  assert.equal(record.document.page, null);

  assert.deepEqual(record.grantors, ["BONHAM STEPHEN P"]);
  assert.deepEqual(record.grantees, ["BONHAM JUSTINE L", "BONHAM PAUL L", "BONHAM STEPHEN P"]);
  assert.deepEqual(record.trustees, []);
  assert.equal(record.parties.length, 4);
  assert.equal(record.parties[0].role, "grantor");
  assert.equal(record.parties[0].normalised_name, "bonham stephen p");

  assert.deepEqual(record.legal_description, {
    subdivision: "SOUTHCREST",
    section: "4",
    lot: "13",
    block: "32",
    unit: null,
    abstract: null,
    outlot: null,
    tract: null,
    reserve: null,
    comment: null,
  });
  assert.equal(record.legal_description_text, "SOUTHCREST Sec: 4 Lot: 13 Block: 32");
  assert.deepEqual(record.identifiers, [
    { scheme: "harris_clerk_file_number", value: "RP-2026-477789", jurisdiction: "US-TX-48201" },
  ]);

  const factNames = record.facts.map((fact) => fact.name);
  for (const name of [
    "deed.clerk_file_number",
    "deed.file_date",
    "deed.instrument_type",
    "deed.pages",
    "deed.grantors",
    "deed.grantees",
    "deed.legal_description",
  ]) {
    assert.ok(factNames.includes(name), `missing fact ${name}`);
  }
  for (const fact of record.facts) {
    assert.equal(fact.retrieved_at, fixture.clerk.fetched_at);
    assert.equal(fact.match_confidence, 1);
  }
  assert.deepEqual(
    record.facts.find((fact) => fact.name === "deed.grantors").value,
    ["BONHAM STEPHEN P"],
  );
});

test("Clerk normaliser handles the other two fixture deeds and null volume/page", () => {
  const pinecrest = clerkByFile["RP-2026-477787"];
  assert.equal(pinecrest.document.file_date, "2026-12-01");
  assert.equal(pinecrest.document.pages, 4);
  assert.deepEqual(pinecrest.grantors, ["BONHAM JUSTINE L"]);
  assert.deepEqual(pinecrest.grantees, ["BONHAM JUSTINE L", "BONHAM PAUL L", "BONHAM STEPHEN P"]);
  assert.equal(pinecrest.legal_description.subdivision, "PINECREST ADDITION");
  assert.equal(pinecrest.legal_description.lot, "3");
  assert.equal(pinecrest.legal_description.block, "12");
  assert.equal(pinecrest.legal_description.section, null);
  assert.equal(pinecrest.legal_description_text, "PINECREST ADDITION Lot: 3 Block: 12");

  const lakewood = clerkByFile["RP-2026-477779"];
  assert.equal(lakewood.document.pages, 3);
  assert.deepEqual(lakewood.grantors, ["NEWBERRY DEBRA A WARD"]);
  assert.equal(lakewood.grantors.length, 1);
  assert.equal(lakewood.grantees.length, 4);
  assert.equal(lakewood.legal_description.subdivision, "LAKEWOOD PLACE");
  assert.equal(lakewood.legal_description_text, "LAKEWOOD PLACE Lot: 1 Block: 2");
});

test("normalisers reject records from another source or with missing provenance", () => {
  const hcad = hcadRaw[0];
  const clerk = clerkRaw[0];
  assert.throws(() => normaliseHcadRecord(null), /must be an object/);
  assert.throws(
    () => normaliseHcadRecord({ ...hcad, source_id: "other-source" }),
    /unexpected source_id/,
  );
  assert.throws(() => normaliseHcadRecord({ ...hcad, raw_sha256: "bad" }), /raw_sha256/);
  assert.throws(() => normaliseHcadRecord({ ...hcad, retrieved_at: "nope" }), /retrieved_at/);
  assert.throws(
    () => normaliseHcadRecord({ ...hcad, payload: { real_acct: null, owners: [], deeds: [] } }),
    /payload\.real_acct is missing/,
  );
  assert.throws(
    () =>
      normaliseHcadRecord({
        ...hcad,
        native_id: "0010010000013",
      }),
    /native_id does not match/,
  );
  assert.throws(() => normaliseClerkRecord({ ...clerk, source_id: SOURCE_ID }), /unexpected source_id/);
  assert.throws(
    () => normaliseClerkRecord({ ...clerk, native_id: "RP-2026-477787" }),
    /native_id does not match/,
  );
  assert.throws(() => normaliseHcadRecords("nope"), /must be an array/);
  assert.throws(() => normaliseClerkRecords("nope"), /must be an array/);
});

test("normaliser helpers cover dates, accounts, names and source licence constants", () => {
  assert.equal(normaliseDate("12/01/2026"), "2026-12-01");
  assert.equal(normaliseDate("1/2/2026"), "2026-01-02");
  assert.equal(normaliseDate("2026-12-01"), "2026-12-01");
  assert.equal(normaliseDate("20261201"), "2026-12-01");
  assert.equal(normaliseDate("02/30/2026"), null);
  assert.equal(normaliseDate("not a date"), null);
  assert.equal(normaliseDate(""), null);

  assert.equal(normaliseAccount("0010020000001            "), "0010020000001");
  assert.equal(normaliseAccount("12345"), null);
  assert.equal(formatAccount("0020720000014"), "002-072-000-0014");
  assert.equal(formatAccount("bad"), null);
  assert.equal(normaliseClerkFileNumber("rp-2026-477789"), "RP-2026-477789");
  assert.equal(normaliseClerkFileNumber("0512340"), "0512340");
  assert.equal(normaliseClerkFileNumber("bad number"), null);
  assert.equal(normaliseName("O'CONNOR, MARY-JANE"), "o connor mary jane");

  assert.equal(CLERK_SOURCE_ID, "us-tx-harris-clerk-deed");
  assert.equal(CLERK.bulk_available, false);
  assert.match(CLERK.coverage_limitation, /no public bulk feed/);
  assert.match(LICENCE.licence_summary, /terms_not_read/);
  assert.match(LICENCE.quotes.clerk_not_official, /does not constitute the official repository/);
  assert.match(LICENCE.quotes.hcad_public_data, /import into other applications/);
  assert.match(DATASET.zip_url, /^https:\/\/download\.hcad\.org\//);
});
