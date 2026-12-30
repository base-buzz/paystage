import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  BrowardParseError,
  CLERK_URL,
  DATASET_ID,
  FIPS,
  ITEM_URL,
  JURISDICTION,
  LAYER_ID,
  LICENCE_RECORD_ID,
  SOURCE_ID,
  SOURCE_URL,
  SOURCE_VERSION,
  canonicalJson,
  parseBrowardParcels,
  sha256Hex,
} from "../src/parser.mjs";
import {
  classifyDeedType,
  normaliseBrowardBundle,
  normaliseDate,
  normaliseDeedType,
  normaliseInteger,
  normaliseName,
  normaliseNumber,
  normaliseRecord,
  normaliseSales,
} from "../src/normaliser.mjs";

const fixture = JSON.parse(
  readFileSync(new URL("../fixtures/broward-parcels.json", import.meta.url), "utf8"),
);
const catalogueEntry = JSON.parse(
  readFileSync(new URL("../catalogue-entry.json", import.meta.url), "utf8"),
);
const licence = JSON.parse(
  readFileSync(new URL("../licence.json", import.meta.url), "utf8"),
);

const OPTIONS = { retrievedAt: "2026-12-30T18:40:00Z" };

test("catalogue entry carries every catalogue.v1 required field and names Broward", () => {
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
  assert.equal(catalogueEntry.jurisdiction, "Broward County, Florida");
  assert.equal(catalogueEntry.fips, FIPS);
  assert.equal(catalogueEntry.fips_level, "county");
  assert.equal(catalogueEntry.jurisdiction_level, "county");
  assert.equal(catalogueEntry.category, "property");
  assert.equal(catalogueEntry.access_method, "api");
  assert.equal(catalogueEntry.format, "json");
  assert.equal(catalogueEntry.crawlable_without_login, true);
  assert.equal(catalogueEntry.licence_status, "terms_not_read");
  assert.equal(catalogueEntry.staged_status, "candidate_not_staged");
  assert.equal(catalogueEntry.url, SOURCE_URL);
  assert.match(catalogueEntry.url, /^https?:\/\//);
  assert.match(catalogueEntry.terms_url, /^https?:\/\//);
  assert.equal(licence.licence_id, LICENCE_RECORD_ID);
  assert.equal(licence.source_id, catalogueEntry.source_id);
  assert.equal(licence.status, catalogueEntry.licence_status);
  assert.equal(catalogueEntry.terms_url, ITEM_URL);
  assert.equal(catalogueEntry.provenance.includes("21bf4b9fd62f45d6a8df52bbaa1815f3"), true);
});

test("parser reads ArcGIS FeatureSet JSON and emits one record per FOLIO sorted", () => {
  const parsed = parseBrowardParcels(fixture, OPTIONS);
  assert.equal(parsed.source_id, SOURCE_ID);
  assert.equal(parsed.jurisdiction, JURISDICTION);
  assert.equal(parsed.fips, FIPS);
  assert.equal(parsed.dataset_id, DATASET_ID);
  assert.equal(parsed.layer_id, LAYER_ID);
  assert.deepEqual(
    parsed.records.map((record) => record.native_id),
    ["474132021470", "474133051650", "474133AA0320", "474136080910", "474234AA0220", "474235NS0880"],
  );
});

test("raw records carry the RecordSeal provenance fields and deterministic hashes", () => {
  const parsed = parseBrowardParcels(fixture, OPTIONS);
  for (const record of parsed.records) {
    assert.equal(record.id, `${SOURCE_ID}:${record.native_id}`);
    assert.equal(record.source_id, SOURCE_ID);
    assert.equal(record.source_class, "property");
    assert.equal(record.source_version, SOURCE_VERSION);
    assert.equal(record.source_url, SOURCE_URL);
    assert.equal(record.retrieved_at, OPTIONS.retrievedAt);
    assert.equal(record.licence_record_id, LICENCE_RECORD_ID);
    assert.match(record.raw_sha256, /^[0-9a-f]{64}$/);
    assert.equal(record.raw_sha256, sha256Hex(canonicalJson(record.payload)));
    assert.equal(record.payload.parcel.FOLIO, record.native_id);
  }

  // Reordering input rows must not change any raw record hash.
  const reversed = { features: [...fixture.features].reverse() };
  const parsedReversed = parseBrowardParcels(reversed, OPTIONS);
  const byId = new Map(parsedReversed.records.map((r) => [r.native_id, r.raw_sha256]));
  for (const record of parsed.records) {
    assert.equal(record.raw_sha256, byId.get(record.native_id));
  }

  // A plain attribute-row array is accepted too.
  const attributes = fixture.features.map((feature) => feature.attributes);
  const fromAttributes = parseBrowardParcels(attributes, OPTIONS);
  assert.equal(fromAttributes.records.length, parsed.records.length);
});

test("parser rejects malformed rows, missing FOLIO and duplicate FOLIO", () => {
  assert.throws(
    () => parseBrowardParcels({ features: [{ attributes: { NAME_LINE_1: "NO FOLIO" } }] }, OPTIONS),
    (error) => error instanceof BrowardParseError && /missing or empty FOLIO/.test(error.message),
  );
  assert.throws(
    () =>
      parseBrowardParcels(
        {
          features: [
            { attributes: { FOLIO: "1" } },
            { attributes: { FOLIO: "1" } },
          ],
        },
        OPTIONS,
      ),
    (error) => error instanceof BrowardParseError && /duplicate FOLIO 1/.test(error.message),
  );
  assert.throws(
    () => parseBrowardParcels({ features: [{ attributes: null }] }, OPTIONS),
    (error) => error instanceof BrowardParseError && /attributes object/.test(error.message),
  );
  assert.throws(
    () => parseBrowardParcels("not-a-bundle", OPTIONS),
    (error) => error instanceof BrowardParseError && /FeatureSet/.test(error.message),
  );
  assert.throws(
    () => parseBrowardParcels({ features: [null] }, OPTIONS),
    (error) => error instanceof BrowardParseError && /features\[0\]/.test(error.message),
  );
});

test("normaliser emits canonical parcel/deed record with owner, legal, valuation, sales, identifiers and provenance", () => {
  const parsed = parseBrowardParcels(fixture, OPTIONS);
  const raw = parsed.records.find((record) => record.native_id === "474132021470");
  const record = normaliseRecord(raw);

  assert.equal(record.record_id, `${SOURCE_ID}:474132021470`);
  assert.equal(record.native_id, "474132021470");
  assert.equal(record.source_id, SOURCE_ID);
  assert.equal(record.source_class, "property");
  assert.equal(record.source_version, SOURCE_VERSION);
  assert.equal(record.jurisdiction, JURISDICTION);
  assert.equal(record.jurisdiction_name, "Broward County, Florida");
  assert.equal(record.fips, FIPS);
  assert.equal(record.record_type, "deed");
  assert.equal(record.folio, "474132021470");
  assert.equal(record.parcel_no, "474132021470");
  assert.equal(record.folio_number, "474132021470");
  assert.equal(record.global_id, "{52118011-701C-4D84-9BD0-B0184BE8C08A}");
  assert.equal(record.parcel_type, 0);
  assert.deepEqual(record.use, {
    code: "01",
    type: "01",
    market_area: "06",
    millage_code: "3012",
    comb_split: null,
  });

  assert.deepEqual(record.owner, {
    name_lines: ["KEHLER,WALTER H JR &", "YU,WEN"],
    name: "KEHLER,WALTER H JR & / YU,WEN",
    normalised_name: "kehler walter h jr yu wen",
    mailing_address: {
      line1: "8102 NW 109 LN",
      line2: "PARKLAND                 FL33076",
      city: "PARKLAND",
      state: "FL",
      zip: "33076",
      zip4: null,
    },
    normalised_address: "8102 nw 109 ln parkland fl 33076",
  });

  assert.deepEqual(record.situs_address, {
    street_number: "8102",
    street_number_end: null,
    direction: "NW",
    post_direction: null,
    street_name: "109",
    street_type: "LN",
    unit: null,
    city_code: "PA",
    zip: "33076",
    normalised: "8102 nw 109 ln pa 33076",
  });

  assert.deepEqual(record.legal_description, {
    lines: ["HERON BAY NORTHEAST 173-92 B", "LOT 4 BLK D"],
    text: "HERON BAY NORTHEAST 173-92 B LOT 4 BLK D",
  });

  assert.deepEqual(record.valuations, {
    just_land_value: 113170,
    just_building_value: 478120,
    just_other_value: 0,
    just_value: 591290,
  });

  assert.deepEqual(record.building, {
    year_built: 2005,
    total_sq_footage: 3748,
    adjusted_sq_footage: 3610,
    units: 1,
    use_code: "001",
    class: "2",
    quality: "005",
  });

  assert.deepEqual(record.sales, [
    {
      sequence: 1,
      sale_date: "2008-12-05",
      deed_type: "WD",
      record_type: "deed",
      stamp_amount: 3626,
      book: 45898,
      page: 1136,
      clerk_reference: "45898/1136",
      verification: "Q",
      qualification_code: null,
      cin: 0,
    },
    {
      sequence: 2,
      sale_date: "2004-12-27",
      deed_type: "SWD",
      record_type: "deed",
      stamp_amount: 3716.3,
      book: 38844,
      page: 1968,
      clerk_reference: "38844/1968",
      verification: null,
      qualification_code: null,
      cin: 0,
    },
  ]);
  assert.equal(record.latest_sale.sale_date, "2008-12-05");
  assert.deepEqual(record.clerk_references, [
    { sequence: 1, sale_date: "2008-12-05", deed_type: "WD", book: 45898, page: 1136, reference: "45898/1136" },
    { sequence: 2, sale_date: "2004-12-27", deed_type: "SWD", book: 38844, page: 1968, reference: "38844/1968" },
  ]);
  assert.equal(
    record.bcpa_record_url,
    "https://web.bcpa.net/bcpaclient/#/Record-Search?fnumber=474132021470",
  );

  assert.deepEqual(record.identifiers, [
    { scheme: "bcpa_folio", value: "474132021470" },
    { scheme: "bcpa_global_id", value: "{52118011-701C-4D84-9BD0-B0184BE8C08A}" },
    { scheme: "clerk_book_page", value: "45898/1136" },
    { scheme: "clerk_book_page", value: "38844/1968" },
  ]);

  assert.equal(record.provenance.source_id, SOURCE_ID);
  assert.equal(record.provenance.source_version, SOURCE_VERSION);
  assert.equal(record.provenance.source_url, raw.source_url);
  assert.equal(record.provenance.retrieved_at, OPTIONS.retrievedAt);
  assert.equal(record.provenance.raw_sha256, raw.raw_sha256);
  assert.equal(record.provenance.licence_record_id, LICENCE_RECORD_ID);
  assert.equal(record.provenance.dataset_id, DATASET_ID);
  assert.equal(record.provenance.layer_id, LAYER_ID);
  assert.match(record.provenance.source_row_sha256, /^[0-9a-f]{64}$/);
  assert.equal(record.provenance.source_row_sha256, sha256Hex(canonicalJson(raw.payload.parcel)));
});

test("sales keep up to five entries, map BCPA zero book/page to null and classify deed codes", () => {
  const records = normaliseBrowardBundle(fixture, OPTIONS);
  const byId = new Map(records.map((record) => [record.native_id, record]));

  // Parcel with five recorded sales; seq 1 and 2 have zero book/page sentinels.
  const chen = byId.get("474136080910");
  assert.equal(chen.sales.length, 5);
  assert.deepEqual(
    chen.sales.map((sale) => [sale.sequence, sale.sale_date, sale.deed_type, sale.book, sale.page]),
    [
      [1, "2018-03-01", "QCD", null, null],
      [2, "2015-03-06", "WD", null, null],
      [3, "2003-03-28", "WD", 34846, 1609],
      [4, "1999-08-11", "QCD", 31193, 1315],
      [5, "1995-06-21", "WD", 23596, 674],
    ],
  );
  assert.equal(chen.sales[0].clerk_reference, null);
  assert.equal(chen.sales[0].record_type, "deed");
  assert.equal(chen.sales[0].verification, "T");
  assert.equal(chen.sales[0].qualification_code, "30");
  assert.equal(chen.sales[0].cin, 114965166);
  assert.equal(chen.record_type, "deed");
  assert.deepEqual(
    chen.clerk_references.map((ref) => ref.reference),
    ["34846/1609", "31193/1315", "23596/674"],
  );
  assert.deepEqual(chen.identifiers, [
    { scheme: "bcpa_folio", value: "474136080910" },
    { scheme: "bcpa_global_id", value: "{3F1C2CBE-6E9D-49B8-8E79-46303084D2C5}" },
    { scheme: "clerk_book_page", value: "34846/1609" },
    { scheme: "clerk_book_page", value: "31193/1315" },
    { scheme: "clerk_book_page", value: "23596/674" },
  ]);

  // Wildcard BCPA deed codes stay raw and classify "other"; latest sale drives record_type.
  const rainisch = byId.get("474133051650");
  assert.equal(rainisch.record_type, "deed");
  assert.deepEqual(rainisch.sales.map((sale) => sale.deed_type), ["SWD", "SW*", "SW*", "QC*", "QC*"]);
  assert.deepEqual(
    rainisch.sales.map((sale) => sale.record_type),
    ["deed", "other", "other", "other", "other"],
  );

  const conlon = byId.get("474133AA0320");
  assert.equal(conlon.record_type, "other");
  assert.equal(conlon.sales[0].deed_type, "DRR");
  assert.equal(conlon.sales[0].record_type, "other");
  assert.equal(conlon.owner.mailing_address.zip4, "3771");
  assert.equal(conlon.owner.mailing_address.line2, "CORAL GABLES             FL33114");
  assert.equal(conlon.global_id, null);

  // Parcel with no recorded sale.
  const coOp = byId.get("474235NS0880");
  assert.equal(coOp.record_type, "unknown");
  assert.deepEqual(coOp.sales, []);
  assert.equal(coOp.latest_sale, null);
  assert.deepEqual(coOp.clerk_references, []);
  assert.equal(coOp.use.code, "00");
  assert.equal(coOp.valuations.just_land_value, 40140);
  assert.equal(coOp.valuations.just_value, 40140);
  assert.equal(coOp.use.type, null);
});

test("normaliser helpers normalise names, dates, numbers, deed types and sales", () => {
  assert.equal(normaliseName("  Núñez, José—Jr. "), "nunez jose jr");
  assert.equal(normaliseName("WILLIAMS,PATRICIA M H/E"), "williams patricia m h e");
  assert.equal(normaliseDate(1228435200000), "2008-12-05");
  assert.equal(normaliseDate("1228435200000"), "2008-12-05");
  assert.equal(normaliseDate("2026-11-30T00:00:00.000Z"), "2026-11-30");
  assert.equal(normaliseDate("2026-02-30"), null);
  assert.equal(normaliseDate(""), null);
  assert.equal(normaliseDate(null), null);
  assert.equal(normaliseDate(Number.NaN), null);
  assert.equal(normaliseNumber("1,100,000.50"), 1100000.5);
  assert.equal(normaliseNumber("not a number"), null);
  assert.equal(normaliseInteger("42"), 42);
  assert.equal(normaliseInteger("42.5"), null);
  assert.equal(normaliseDeedType(" wd "), "WD");
  assert.equal(normaliseDeedType(null), null);
  assert.equal(classifyDeedType("WD"), "deed");
  assert.equal(classifyDeedType("swd"), "deed");
  assert.equal(classifyDeedType("QCD"), "deed");
  assert.equal(classifyDeedType("TD"), "deed");
  assert.equal(classifyDeedType("SW*"), "other");
  assert.equal(classifyDeedType("ACD"), "other");
  assert.equal(classifyDeedType(null), "unknown");
  assert.equal(classifyDeedType(""), "unknown");

  // Sales whose date, deed type, book and page are all absent are skipped.
  assert.deepEqual(
    normaliseSales({
      SALE_DATE_1: null,
      DEED_TYPE_1: null,
      BOOK_1: 0,
      PAGE_1: 0,
      SALE_DATE_2: 1533772800000,
      DEED_TYPE_2: "WD ",
      STAMP_AMOUNT_2: 0.7000000000000001,
      BOOK_2: 0,
      PAGE_2: 0,
    }),
    [
      {
        sequence: 2,
        sale_date: "2018-08-09",
        deed_type: "WD",
        record_type: "deed",
        stamp_amount: 0.7000000000000001,
        book: null,
        page: null,
        clerk_reference: null,
        verification: null,
        qualification_code: null,
        cin: null,
      },
    ],
  );

  // A book/page with no date or deed type still yields a sale entry.
  const bookOnly = normaliseSales({ BOOK_1: 123, PAGE_1: 456 });
  assert.equal(bookOnly.length, 1);
  assert.equal(bookOnly[0].clerk_reference, "123/456");
  assert.equal(bookOnly[0].record_type, "unknown");
  assert.equal(bookOnly[0].sale_date, null);
});

test("normaliser rejects raw records without payload.parcel and exports clerk URL", () => {
  assert.throws(() => normaliseRecord({ id: "x", payload: {} }), /no payload\.parcel/);
  assert.throws(() => normaliseRecord(null), /must be an object/);
  assert.match(CLERK_URL, /^https:\/\/officialrecords\.broward\.org\//);
});
