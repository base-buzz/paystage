/**
 * Catalogue entry for the New York County (Manhattan) ACRIS source module.
 * Mirrors catalogue.json and the catalogue.v1.schema.json row shape from row
 * #2182, so it can be appended to apps/recordseal/catalog/manifest.jsonl
 * without reshaping. `licence_record_id` is intentionally absent/null until a
 * licence register row is created; staging is allowed, promotion is not.
 */

export const CATALOGUE_ENTRY = {
  source_id: "nyc-acris-real-property",
  jurisdiction: "New York County, New York (Manhattan)",
  jurisdiction_level: "county",
  fips: "36061",
  fips_level: "county",
  fips_note: "New York County, New York (Manhattan), county FIPS 36061; ACRIS borough code 1.",
  category: "property",
  source_name: "NYC Open Data ACRIS - Real Property (Master, Legals, Parties)",
  url: "https://data.cityofnewyork.us/d/bnx9-e6tj",
  access_method: "socrata-api",
  format: "json",
  update_frequency: "monthly",
  terms_url: "https://opendata.cityofnewyork.us/terms-of-use/",
  licence_summary:
    "Terms not read: the NYC Open Data terms page returned HTTP 403 from this environment on 2026-12-30; ACRIS Socrata metadata has no license field (attribution: Department of Finance (DOF)). Licence unknown, flag before production use.",
  licence_status: "terms_not_read",
  crawlable_without_login: true,
  staged_status: "slice_staged",
  row_count: null,
  row_count_note: "not counted; live monthly-updated Socrata dataset (fixture slice: 3 master rows)",
  last_fetched: "2026-12-30T04:53:16Z",
  snapshot_sha256: null,
  snapshot_path: null,
  snapshot_bytes: null,
  slice_path: "apps/recordseal/sources/us-ny-newyork/fixtures/acris-manhattan-deeds-2026-12-30.json",
  slice_sha256: "5a497453e7cff2e8088a1950963e395fc894627979e4c9a6e1760b26dd0f2465",
  slice_rows: 3,
  snapshot_note: "Live Socrata API fixture slice only; no full snapshot staged.",
  provenance:
    "NYC Open Data Socrata API (data.cityofnewyork.us), datasets bnx9-e6tj/8h5j-fqxa/636b-3b5g, fetched 2026-12-30T04:53:16Z; metadata via api/views/*.json (Update Frequency: Monthly; Agency: Department of Finance (DOF))",
  notes:
    "Fixture holds 3 real ACRIS DEED master rows recorded in Manhattan; 2 have Manhattan legal parcels (Wall St, W 79 St) and 1 has a Brooklyn legal parcel (borough 3) and is skipped by the Manhattan property-borough filter. No full snapshot staged; licence not reviewed.",
};
