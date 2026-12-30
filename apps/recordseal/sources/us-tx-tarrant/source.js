/**
 * RecordSeal source definition: Tarrant County, TX.
 *
 * Parcel source: Tarrant Appraisal District (TAD) Open Data Portal
 * (ArcGIS Online organisation 5S5T6XdxjqI5BK2Y, owner TADAdmin)
 * "OD_ParcelView" FeatureServer layer 0, item 3d4b184d70a049f09761a52c085b28fd:
 *   https://services2.arcgis.com/5S5T6XdxjqI5BK2Y/arcgis/rest/services/OD_ParcelView/FeatureServer/0
 * Queried 2026-12-30T14:04Z: 758,709 rows, 694,426 distinct TAXPIN values and
 * 758,686 distinct Account_Num values. The service description says:
 * "ParcelView is a database view containing duplicate TaxPins establishing a
 * one-to-many relationship." TAXPIN is therefore NOT unique (e.g. TAXPIN
 * "7515C" has 497 rows; TAXPIN "25415-1-1" has 407); a handful of Account_Num
 * values repeat too (e.g. 747890 has 3 identical rows). Each raw record is
 * keyed by the ArcGIS OBJECTID, which is unique within the service; TAXPIN,
 * PIDN and Account_Num are carried as parcel identifiers.
 *
 * Recorder source: Tarrant County Clerk Official Public Records.
 *   - Online search (Tyler Technologies): https://tarrant.tx.publicsearch.us/
 *     returned HTTP 403 (Cloudflare challenge) to an automated request on
 *     2026-12-30. It is an interactive name/index search, not a bulk feed.
 *   - Real Estate Search (CountyFusion): https://countyfusion.tarrantcounty.com/
 *     redirects to a login page (countyweb/login.jsp?countyname=TarrantTX);
 *     access requires an account/login.
 *   - Bulk data: the County Clerk "Real Estate Records" page (read 2026-12-30)
 *     describes a paid "Bulk Data Payments" process (payment then phone call
 *     to 817-884-1069 to complete), not a free public bulk download.
 *   - Tax Deed Card Search (https://taxdeed.tarrantcounty.com/) is a
 *     search-by-subdivision/abstract/grantee ASP.NET form returning scanned
 *     deed-card viewers, not a structured bulk feed.
 * Deed data in this module is therefore limited to TAD's last-recorded deed
 * reference fields on the parcel row: Deed_Date, DEED_BOOK, DEED_PAGE and
 * Instrument_No, with no grantor/grantee, instrument type or lien detail.
 * That limitation is carried on every normalised record.
 *
 * Privacy: OD_ParcelView still returns Owner_Name, Owner_Address,
 * Owner_CityState, OWNER_ZIP, OWNER_ZIP4 and Owner_CRRT. This module never
 * stores or emits them: the committed fixture omits those fields, the parser
 * strips any Owner_* and OWNER_* keys before hashing/storing a payload, and the
 * normaliser reads none of them.
 */

export const SOURCE_ID = "us-tx-tarrant-tad-parcelview";
export const SOURCE_CLASS = "property";
export const SOURCE_NAME =
  "Tarrant Appraisal District Open Data - OD_ParcelView (Tarrant County parcels)";
export const SOURCE_VERSION = `${SOURCE_ID}@2026-12-30`;

export const JURISDICTION = "US-TX-48439";
export const JURISDICTION_LABEL = "Tarrant County, Texas";
export const COUNTY_FIPS = "48439";
export const COUNTY_TIMEZONE = "America/Chicago";

/** No recordseal_license_checks row exists for this source yet; staging only. */
export const LICENCE_RECORD_ID = null;

export const DATASET = {
  name: "OD_ParcelView",
  arcgis_item_id: "3d4b184d70a049f09761a52c085b28fd",
  owner: "TADAdmin",
  org_id: "5S5T6XdxjqI5BK2Y",
  portal_url: "https://gis-tad.opendata.arcgis.com/",
  service_url:
    "https://services2.arcgis.com/5S5T6XdxjqI5BK2Y/arcgis/rest/services/OD_ParcelView/FeatureServer",
  layer_url:
    "https://services2.arcgis.com/5S5T6XdxjqI5BK2Y/arcgis/rest/services/OD_ParcelView/FeatureServer/0",
  query_url:
    "https://services2.arcgis.com/5S5T6XdxjqI5BK2Y/arcgis/rest/services/OD_ParcelView/FeatureServer/0/query",
  access_method: "api",
  format: "json",
  update_frequency: "unknown",
  update_frequency_note:
    "Not stated in the ArcGIS item metadata; rows carry Appraisal_Year 2026 and Appraisal_Date 2026-01-01, consistent with an annual appraisal roll, but the service's publish cadence was not captured.",
  appraisal_year: 2026,
  item_created: "2026-12-09T13:43:21Z",
  item_modified: "2026-12-09T14:23:11Z",
  row_count: 758709,
  distinct_taxpin_count: 694426,
  distinct_account_num_count: 758686,
  row_count_note:
    "Query returnCountOnly=true on OD_ParcelView/FeatureServer/0 at 2026-12-30T14:04Z (rechecked 2026-12-30T14:13Z); 694,426 distinct TAXPIN and 758,686 distinct Account_Num.",
  fields_excluded_by_policy: [
    "Owner_Name",
    "Owner_Address",
    "Owner_CityState",
    "OWNER_ZIP",
    "OWNER_ZIP4",
    "Owner_CRRT",
  ],
};

/**
 * Licence terms read 2026-12-30 from the ArcGIS Online item metadata for
 * OD_ParcelView (item 3d4b184d70a049f09761a52c085b28fd, owner TADAdmin).
 * The item licenseInfo is an informational-use disclaimer, not a commercial
 * licence grant; the TAD public website (www.tad.org) returned HTTP 403
 * (Cloudflare) to automated requests on 2026-12-30, so TAD's own terms page
 * could not be read. No licence-register row exists yet (#2167).
 */
export const LICENCE = {
  terms_url: "https://gis-tad.opendata.arcgis.com/",
  item_metadata_url:
    "https://www.arcgis.com/sharing/rest/content/items/3d4b184d70a049f09761a52c085b28fd?f=json",
  terms_read_date: "2026-12-30",
  quotes: {
    item_license_info:
      "This product is for informational purposes only and may not have been prepared for or be suitable for legal, engineering, or surveying purposes. It does not represent an on-the-ground survey and represents only the approximate relative location of property boundaries.",
    item_description:
      "ParcelView is a database view containing duplicate TaxPins establishing a one-to-many relationship.",
    tad_site_blocked:
      "https://www.tad.org/ returned HTTP 403 (Cloudflare block page) to an automated request on 2026-12-30; TAD's own terms page was not readable from this environment.",
  },
  flags: [
    "NO_WARRANTIES: the item licenseInfo states the product is for informational purposes only and may not be suitable for legal, engineering or surveying purposes.",
    "NO_COMMERCIAL_LICENCE_READ: the item licenseInfo is a disclaimer, not a licence grant; TAD's own terms page was not readable (HTTP 403).",
    "OWNER_FIELDS_NOT_EMITTED: OD_ParcelView still returns Owner_* and OWNER_* fields; the module strips them before hashing/storing and never emits them.",
    "NO_LICENCE_REGISTER_ROW: no recordseal_license_checks row exists yet (#2167); licence_record_id stays null and promotion is not allowed.",
  ],
  licence_summary:
    "Terms read 2026-12-30 from the TAD OD_ParcelView ArcGIS item metadata: informational-purposes disclaimer, no express commercial-use grant; www.tad.org returned HTTP 403 to automated requests so TAD's own terms page was not read. licence_status terms_not_read; no licence-register row yet (#2167).",
};

export const RECORDER = {
  agency: "Tarrant County Clerk",
  online_index_url: "https://tarrant.tx.publicsearch.us/",
  online_index_available: false,
  online_index_blocked: true,
  countyfusion_url: "https://countyfusion.tarrantcounty.com/",
  countyfusion_requires_login: true,
  tax_deed_cards_url: "https://taxdeed.tarrantcounty.com/",
  real_estate_records_url:
    "https://www.tarrantcountytx.gov/en/county-clerk/real-estate-records.html",
  bulk_available: false,
  bulk_paid_process: true,
  read_date: "2026-12-30",
  quotes: {
    online_search_blocked:
      "https://tarrant.tx.publicsearch.us/ returned HTTP 403 (Cloudflare challenge page) to an automated request on 2026-12-30.",
    countyfusion_login:
      "https://countyfusion.tarrantcounty.com/ redirects to /countyweb/login.jsp?countyname=TarrantTX; the Real Estate Search requires a login (guest/public accounts are separate interactive flows).",
    bulk_data_paid:
      "Bulk Data Payments . From this site, please select from the Department dropdown, select Central Library-Bulk Data, then enter required information. Once payment is made, please contact 817-884-1069 to complete process.",
    tax_deed_cards:
      "Tarrant County Tax Deed Card Search: searches by Subdivision Name/Code, Block Number, Lot Group, Abstract Number or Grantee return deed-card viewers (ASP.NET form postback), not a structured bulk feed.",
  },
  coverage_limitation:
    "No free public bulk recorder feed was reachable: the County Clerk Official Public Records search (tarrant.tx.publicsearch.us) returned HTTP 403 to an automated request on 2026-12-30, Real Estate Search (countyfusion.tarrantcounty.com) requires a login, bulk data is a paid Central Library process, and Tax Deed Cards are an interactive HTML search. Deed data here is limited to the TAD parcel row's last-recorded deed reference fields (Deed_Date, DEED_BOOK, DEED_PAGE, Instrument_No): recording date, deed book/page and instrument number only, with no grantor/grantee, instrument type or lien detail. Owner name and mailing-address fields are never stored or emitted.",
};
