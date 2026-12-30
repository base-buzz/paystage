/**
 * RecordSeal source definition: Harris County, TX.
 *
 * Parcel source: Harris Central Appraisal District (HCAD) public data files
 * (formerly "Harris County Appraisal District"), 2026 CAMA Real Property
 * download `Real_acct_owner.zip` on download.hcad.org. The zip contains:
 *   real_acct.txt     1,626,862 rows  account, situs address, legal description,
 *                                     state class, acreage/areas, values, dates
 *   owners.txt        1,912,290 rows  account, owner line, name, aka, pct
 *   deeds.txt         2,559,974 rows  account, date of sale (dos), clerk_yr,
 *                                     clerk_id (county clerk file number), deed_id
 *   parcel_tieback.txt  288,667 rows  undivided-interest / related-account links
 * plus permits.txt and real_neighborhood_code.txt. Published under HCAD's
 * "Public Data" page (https://hcad.org/hcad-online-services/pdata/): "HCAD's
 * data files are available to users for import into other applications."
 *
 * Parcel geometry cross-reference: HCAD's public ArcGIS MapServer
 * `public/public_base_s/MapServer`, layer 14 "Parcel" (fields HCAD_NUM,
 * LOWPARCELID, parcel_type, SiteNumber, StatedArea, Acreage, Stacked;
 * maxRecordCount 2000). This module keys parcel records on the HCAD account
 * number from real_acct.txt, not the GIS layer.
 *
 * Deed source: Harris County Clerk real property records online search
 * (`cclerk.hctx.net/applications/websearch/RP.aspx`, an ASP.NET form,
 * public with no login). Search results expose File Number (`RP-YYYY-NNNNNN`),
 * File Date, Type (DEED, W/D, D/T, P/A, NOTICE, REL, ASSGN, ORDER, JUDGE, AFFT,
 * ...), Vol/Page, Pgs, Film Code, grantor/grantee/trustee names and legal
 * description fields. Images are available from 11/1/1960. There is no public
 * bulk feed: the Clerk's real property page says "Bulk Data Sales For bulk data
 * sales or to inquire about FTP access, contact the Data Sales desk at
 * datasales@cco.hctx.net or call 713-274-6390."
 *
 * Licence: terms read 2026-12-30. HCAD's disclaimer states the data is public
 * appraisal data and HCAD provides no technical support; no explicit
 * commercial-reuse licence text was read in full. The Clerk's page warns the
 * online database "does not constitute the official repository" and that
 * information "has been redacted from certain instruments in the database".
 * No licence-register row exists for this source yet, so licence_record_id is
 * null and promotion stays blocked (staging only).
 */

export const SOURCE_ID = "us-tx-harris-hcad-parcel";
export const CLERK_SOURCE_ID = "us-tx-harris-clerk-deed";
export const SOURCE_CLASS = "property";
export const SOURCE_NAME =
  "Harris Central Appraisal District (HCAD) 2026 Real Property Public Data + Harris County Clerk Real Property Search";
export const SOURCE_VERSION = `${SOURCE_ID}@2026-12-30`;
export const CLERK_SOURCE_VERSION = `${CLERK_SOURCE_ID}@2026-12-30`;

export const JURISDICTION = "US-TX-48201";
export const JURISDICTION_LABEL = "Harris County, Texas";
export const COUNTY_FIPS = "48201";
export const COUNTY_TIMEZONE = "America/Chicago";

/** No recordseal_license_checks row exists for this source yet; staging only. */
export const LICENCE_RECORD_ID = null;

export const DATASET = {
  name: "HCAD Public Data - 2026 Real Property (Real_acct_owner.zip)",
  year: 2026,
  portal_url: "https://hcad.org/hcad-online-services/pdata/",
  downloads_page_url: "https://hcad.org/pdata/pdata-property-downloads.html",
  zip_url: "https://download.hcad.org/data/CAMA/2026/Real_acct_owner.zip",
  zip_bytes: 212637612,
  zip_sha256: "16aa14d6233b071feed39633088f1aa3e8087c31c208c0d91ed2326c20a607f4",
  zip_last_modified: "2026-12-27T22:26:55Z",
  files: ["real_acct.txt", "owners.txt", "deeds.txt", "parcel_tieback.txt"],
  row_counts: {
    real_acct: 1626862,
    owners: 1912290,
    deeds: 2559974,
    parcel_tieback: 288667,
  },
  row_counts_note:
    "Data-row counts (header excluded) counted from the 2026 Real_acct_owner.zip downloaded 2026-12-30; 2026 certification flag Y, lastUpdatedDate December 27, 2026.",
  access_method: "http-bulk",
  format: "zip",
  update_frequency: "annual",
  gis_parcel_layer_url:
    "https://arcweb.hcad.org/server/rest/services/public/public_base_s/MapServer/14",
  gis_parcel_layer_fields: [
    "OBJECTID",
    "HCAD_NUM",
    "parcel_type",
    "Shape",
    "LOWPARCELID",
    "StatedArea",
    "Acreage",
    "SiteNumber",
    "Stacked",
  ],
};

export const CLERK = {
  agency: "Harris County Clerk - Real Property Department",
  home_url: "https://www.cclerk.hctx.net/RealProperty.aspx",
  search_url: "https://www.cclerk.hctx.net/applications/websearch/RP.aspx",
  public_records_url: "https://www.cclerk.hctx.net/PublicRecords.aspx",
  read_date: "2026-12-30",
  access_method: "portal-search",
  format: "html",
  crawlable_without_login: true,
  bulk_available: false,
  bulk_data_contact: "datasales@cco.hctx.net",
  images_from: "11/1/1960",
  quotes: {
    bulk_sales:
      "Bulk Data Sales For bulk data sales or to inquire about FTP access, contact the Data Sales desk at datasales@cco.hctx.net or call 713-274-6390.",
    not_official_repository:
      "In accordance with state law, information has been redacted from certain instruments in the database and the online database does not constitute the official repository of real property records and may not reflect the complete or unaltered contents of those records as maintained in the official real property records.",
    processing_delay:
      "It may take 1 to 2 business days once a document has been processed for recording to be reflected in the search inquiry.",
    images_from: "Images available from 11/1/1960",
  },
  coverage_limitation:
    "Harris County Clerk real property records have no public bulk feed: the online Document Search Portal (RP.aspx) is a per-query ASP.NET form (search by file number, date range, name, legal description or instrument type; the date-range probe for 12/01/2026 returned 200 rows with a 'too many records' notice), and bulk data/FTP is via the paid Data Sales desk (datasales@cco.hctx.net). The Clerk states the online database does not constitute the official repository and that information has been redacted from certain instruments. This module parses the search result rows (file number, date, instrument type, vol/page, parties, legal description, pages, film code) only; page images are not fetched or OCR'd. HCAD's deeds.txt links an account to a Clerk file number, recording date and deed_id only (no grantor/grantee or instrument label); matching a HCAD account to a Clerk instrument therefore requires following clerk_id and the Clerk's index.",
};

export const LICENCE = {
  terms_url: "https://hcad.org/hcad-help/hcad-disclaimer/",
  hcad_privacy_url: "https://hcad.org/hcad-privacy-policy",
  clerk_terms_url: "https://www.cclerk.hctx.net/RealProperty.aspx",
  terms_read_date: "2026-12-30",
  quotes: {
    hcad_public_data:
      "HCAD's data files are available to users for import into other applications.",
    hcad_no_support:
      "HCAD does not provide technical support for the usage of this data.",
    hcad_privacy:
      "HCAD does not sell, trade, or rent your Personal Information to others unless otherwise required by judicial or administrative proceedings or other law.",
    clerk_not_official:
      "In accordance with state law, information has been redacted from certain instruments in the database and the online database does not constitute the official repository of real property records and may not reflect the complete or unaltered contents of those records as maintained in the official real property records.",
    clerk_bulk_sales:
      "For bulk data sales or to inquire about FTP access, contact the Data Sales desk at datasales@cco.hctx.net or call 713-274-6390.",
  },
  flags: [
    "NO_EXPLICIT_REUSE_LICENCE: HCAD publishes the public data files for import into other applications and states it provides no technical support; no explicit commercial-reuse licence text was read in full (licence_status terms_not_read).",
    "CLERK_ONLINE_NOT_OFFICIAL: the Harris County Clerk states the online database is not the official repository and that information has been redacted from certain instruments.",
    "CLERK_BULK_PAID: no public bulk Clerk feed; bulk data/FTP is via the Data Sales desk (datasales@cco.hctx.net).",
    "NO_LICENCE_REGISTER_ROW: no recordseal_license_checks row exists yet (#2167); licence_record_id stays null and promotion is not allowed.",
  ],
  licence_summary:
    "Terms read 2026-12-30: HCAD publishes public data files for import into other applications with no technical support and no explicit reuse licence text; HCAD privacy policy says it does not sell/trade/rent personal information. Harris County Clerk warns the online database is not the official repository and some instruments are redacted; bulk data is via the paid Data Sales desk. Licence not reviewed in full (terms_not_read); no licence-register row yet (#2167).",
};
