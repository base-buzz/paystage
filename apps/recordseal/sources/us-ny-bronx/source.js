/**
 * RecordSeal source definition: Bronx County, NY (The Bronx) — NYC Open Data
 * ACRIS real-property parcel + deed records.
 *
 * Datasets (Socrata, data.cityofnewyork.us):
 *   bnx9-e6tj  ACRIS - Real Property Master   (document metadata, doc_type DEED etc.)
 *   8h5j-fqxa  ACRIS - Real Property Legals   (borough/block/lot/address per parcel)
 *   636b-3b5g  ACRIS - Real Property Parties  (grantor/grantee names and addresses)
 *   9p4w-7npp  ACRIS - Real Property Remarks  (optional free-text remarks)
 *
 * ACRIS uses numeric borough codes: 1 = Manhattan (New York County), 2 = Bronx,
 * 3 = Brooklyn (Kings), 4 = Queens, 5 = Staten Island (Richmond). The master
 * row's `recorded_borough` is where the document was recorded; the legals row's
 * `borough` is where the property is. This module filters on the property
 * borough (legals.borough when present, else master.recorded_borough), so a
 * Manhattan-recorded deed for a Bronx parcel is included and a Manhattan-only
 * document is skipped.
 */

export const SOURCE_ID = "us-ny-bronx-acris";
export const SOURCE_CLASS = "property";
export const SOURCE_NAME = "NYC Open Data ACRIS - Real Property (Master, Legals, Parties) - Bronx";
export const SOURCE_VERSION = "us-ny-bronx-acris@2026-12-30";

export const COUNTY_FIPS = "36005";
export const JURISDICTION = "US-NY-36005";
export const JURISDICTION_LABEL = "Bronx County, New York (The Bronx)";
export const BOROUGH_CODE = "2";
export const BOROUGH_NAME = "Bronx";

/** No licence register row exists for ACRIS yet; staging is allowed, promotion is not. */
export const LICENCE_RECORD_ID = null;

export const DATASETS = {
  master: {
    id: "bnx9-e6tj",
    name: "ACRIS - Real Property Master",
    url: "https://data.cityofnewyork.us/resource/bnx9-e6tj.json",
    portal_url: "https://data.cityofnewyork.us/d/bnx9-e6tj",
  },
  legals: {
    id: "8h5j-fqxa",
    name: "ACRIS - Real Property Legals",
    url: "https://data.cityofnewyork.us/resource/8h5j-fqxa.json",
    portal_url: "https://data.cityofnewyork.us/d/8h5j-fqxa",
  },
  parties: {
    id: "636b-3b5g",
    name: "ACRIS - Real Property Parties",
    url: "https://data.cityofnewyork.us/resource/636b-3b5g.json",
    portal_url: "https://data.cityofnewyork.us/d/636b-3b5g",
  },
  remarks: {
    id: "9p4w-7npp",
    name: "ACRIS - Real Property Remarks",
    url: "https://data.cityofnewyork.us/resource/9p4w-7npp.json",
    portal_url: "https://data.cityofnewyork.us/d/9p4w-7npp",
  },
};

export const BOROUGHS = {
  "1": { name: "Manhattan", county: "New York County", fips: "36061" },
  "2": { name: "Bronx", county: "Bronx County", fips: "36005" },
  "3": { name: "Brooklyn", county: "Kings County", fips: "36047" },
  "4": { name: "Queens", county: "Queens County", fips: "36081" },
  "5": { name: "Staten Island", county: "Richmond County", fips: "36085" },
};

/** ACRIS party type codes: 1 = grantor (seller/borrower), 2 = grantee (buyer/lender). */
export const PARTY_ROLES = {
  "1": "grantor",
  "2": "grantee",
};
