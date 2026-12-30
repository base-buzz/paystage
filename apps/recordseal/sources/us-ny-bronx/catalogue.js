/**
 * Catalogue entry for the Bronx County (The Bronx) ACRIS source module.
 * Mirrors catalogue.json and the catalogue.v1.schema.json row shape from row
 * #2182, so it can be appended to apps/recordseal/catalog/manifest.jsonl
 * without reshaping. `licence_record_id` is intentionally absent/null until a
 * licence register row is created; staging is allowed, promotion is not.
 */

export const CATALOGUE_ENTRY = {
  source_id: "us-ny-bronx-acris",
  jurisdiction: "Bronx County, New York (The Bronx)",
  jurisdiction_level: "county",
  fips: "36005",
  fips_level: "county",
  fips_note: "Bronx County, New York (The Bronx), county FIPS 36005; ACRIS borough code 2.",
  category: "property",
  source_name: "NYC Open Data ACRIS - Real Property (Master, Legals, Parties) - Bronx",
  url: "https://data.cityofnewyork.us/d/bnx9-e6tj",
  access_method: "socrata-api",
  format: "json",
  update_frequency: "monthly",
  terms_url: "https://opendata.cityofnewyork.us/terms-of-use/",
  licence_summary:
    "Terms not read: the NYC Open Data terms page redirected to https://www.nyc.gov/opendata and returned HTTP 403 from this environment on 2026-12-30; ACRIS Socrata metadata has no license field (attribution: Department of Finance (DOF)). Licence unknown, flag before production use.",
  licence_status: "terms_not_read",
  crawlable_without_login: true,
  staged_status: "slice_staged",
  row_count: null,
  row_count_note: "not counted; live monthly-updated Socrata dataset (fixture slice: 6 master rows)",
  last_fetched: "2026-12-30T06:40:26Z",
  snapshot_sha256: null,
  snapshot_path: null,
  snapshot_bytes: null,
  slice_path: "apps/recordseal/sources/us-ny-bronx/fixtures/acris-bronx-deeds-2026-12-30.json",
  slice_sha256: "7fc6c94ea77458eedbcac9c9ec15c2e54125b6a98e163a1dfc901b97f12d3149",
  slice_rows: 6,
  snapshot_note: "Live Socrata API fixture slice only; no full snapshot staged.",
  provenance:
    "NYC Open Data Socrata API (data.cityofnewyork.us), datasets bnx9-e6tj/8h5j-fqxa/636b-3b5g/9p4w-7npp, fetched 2026-12-30T06:40:26Z; metadata via api/views/bnx9-e6tj.json (Update Frequency: Monthly; Agency: Department of Finance (DOF))",
  notes:
    "Fixture holds 6 real ACRIS master rows: 3 DEED documents recorded in the Bronx (borough 2), 1 DEED and 1 AGMT recorded in Manhattan (borough 1) with Bronx legal parcels kept via the property-borough filter, plus 1 Manhattan-only DEED control skipped by the Bronx filter. No full snapshot staged; licence not reviewed.",
};
