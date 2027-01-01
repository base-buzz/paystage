/**
 * RecordSeal source definition: Cook County, Illinois.
 *
 * Parcel/assessment source: Cook County Assessor - Assessed Values
 * (Socrata dataset uzyt-m557 on datacatalog.cookcountyil.gov). One row per
 * Cook County parcel (14-digit PIN) per tax year, from 1999 to present, with
 * mailed / certified / Board of Review assessed land, building, total and
 * home-improvement-exemption values, property class, township and
 * neighborhood. A full CSV snapshot (50,671,458 rows, 7,387,940,346 bytes)
 * is staged at /srv/warehouse/datasets/batch1/raw/cook-assessor-assessed-values/rows.csv.
 *
 * Situs address source (optional enrichment): Cook County Assessor - Parcel
 * Addresses (Socrata dataset 3723-97qp) provides the property (situs)
 * address and also owner/mailing name and address fields. This module never
 * emits the owner or mailing fields: the fixture omits them and the parser
 * strips any `mail_address_*` / `owner_address_*` keys.
 *
 * Recorder bulk source: Cook County Recorder of Deeds bulk extracts published
 * on the same Socrata portal, principally "Cook County Recorder -
 * Foreclosures, Mortgages, and Quit Claim Deeds - 2013 through March 27,
 * 2015" (dataset 4f2q-h3b7, 511,173 rows). Rows carry PIN, document number,
 * document type, recording date, execution date, consideration amount and,
 * where present, street address and coordinates. They do not carry
 * grantor/grantee names or instrument text. The portal also publishes 2011
 * and 2012 quit claim deed and mortgage extracts; no current full-county
 * recorder bulk feed is published there.
 */

export const SOURCE_ID = "us-il-cook-assessor-parcel-recorder";
export const SOURCE_CLASS = "property";
export const SOURCE_NAME =
  "Cook County Assessor - Assessed Values + Cook County Recorder of Deeds bulk (Foreclosures, Mortgages, Quit Claim Deeds)";
export const SOURCE_VERSION = `${SOURCE_ID}@2026-12-30`;

export const JURISDICTION = "US-IL-17031";
export const JURISDICTION_LABEL = "Cook County, Illinois";
export const COUNTY_FIPS = "17031";
export const COUNTY_TIMEZONE = "America/Chicago";

/** No recordseal_license_checks row exists for this source yet; staging only. */
export const LICENCE_RECORD_ID = null;

export const DATASETS = {
  assessed_values: {
    id: "uzyt-m557",
    name: "Cook County Assessor - Assessed Values",
    url: "https://datacatalog.cookcountyil.gov/resource/uzyt-m557.json",
    csv_url: "https://datacatalog.cookcountyil.gov/resource/uzyt-m557.csv",
    portal_url: "https://datacatalog.cookcountyil.gov/d/uzyt-m557",
    access_method: "socrata-api",
    format: "csv",
    attribution: "Cook County Assessor's Office",
    update_frequency_note:
      "Socrata metadata (read 2026-12-30) says Data change frequency: Bi-weekly.",
    row_count: 50671458,
    row_count_note:
      "count(*) on uzyt-m557.json at 2026-12-30 and 50,671,458 rows in the staged CSV snapshot.",
    staged_path:
      "/srv/warehouse/datasets/batch1/raw/cook-assessor-assessed-values/rows.csv",
    staged_bytes: 7387940346,
    staged_sha256:
      "251610b327fba6132a2c5401b9c3aeeabffaf27d75f7edd3d40b91bacef14cc3",
  },
  parcel_addresses: {
    id: "3723-97qp",
    name: "Cook County Assessor - Parcel Addresses",
    url: "https://datacatalog.cookcountyil.gov/resource/3723-97qp.json",
    portal_url: "https://datacatalog.cookcountyil.gov/d/3723-97qp",
    access_method: "socrata-api",
    format: "csv",
    attribution: "Cook County Assessor's Office",
    row_count: 50672314,
    row_count_note: "count(*) on 3723-97qp.json at 2026-12-30.",
    fields_excluded_by_policy: [
      "mail_address_name",
      "mail_address_full",
      "mail_address_city_name",
      "mail_address_state",
      "mail_address_zipcode_1",
      "owner_address_name",
      "owner_address_full",
      "owner_address_city_name",
      "owner_address_state",
      "owner_address_zipcode_1",
    ],
  },
  recorder_bulk: {
    id: "4f2q-h3b7",
    name: "Cook County Recorder - Foreclosures, Mortgages, and Quit Claim Deeds - 2013 through March 27, 2015",
    url: "https://datacatalog.cookcountyil.gov/resource/4f2q-h3b7.json",
    csv_url: "https://datacatalog.cookcountyil.gov/resource/4f2q-h3b7.csv",
    portal_url: "https://datacatalog.cookcountyil.gov/d/4f2q-h3b7",
    access_method: "socrata-api",
    format: "csv",
    attribution: "Cook County Recorder of Deeds",
    licence_metadata: "Public Domain",
    row_count: 511173,
    row_count_note: "count(*) on 4f2q-h3b7.json at 2026-12-30.",
    coverage_start: "2013-01-01",
    coverage_end: "2015-03-27",
    document_types_observed: [
      "MORTGAGE",
      "CORRECTED MORTGAGE",
      "QUIT CLAIM DEED",
      "CORRECTED QUIT CLAIM DEED",
      "LIS PENDENS FORECLOSURE",
      "CORRECTED LIS PENDENS FORECLOSURE",
      "AMENDED LIS PENDENS FORECLOSURE",
    ],
    related_bulk_datasets: [
      { id: "dskn-nj3p", name: "Cook County Recorder of Deeds - Quit Claim Deeds - 2011 Complete!", row_count: 28351 },
      { id: "687c-wufc", name: "Cook County Recorder of Deeds - Quit Claim Deeds - 2012 January 1 to November 29" },
      { id: "33fu-uwca", name: "Cook County Recorder of Deeds - Mortgages - 2011 Complete!" },
      { id: "myuk-usmm", name: "Cook County Recorder of Deeds - Mortgages - 2012 January 1 to November 29" },
      { id: "epxa-9ihc", name: "Cook County Recorder of Deeds - Foreclosures - 2011 Complete!" },
      { id: "9br9-dhca", name: "Cook County Recorder of Deeds - Foreclosures - 2012 January 1 to November 29" },
    ],
  },
};

/**
 * Terms read 2026-12-30: Cook County Terms and Conditions of Use disclaim
 * liability and warranties and provide the data "AS IS"; they do not state an
 * express commercial-use licence. The Recorder bulk datasets carry Socrata
 * metadata licence "Public Domain"; the Assessor datasets have no Socrata
 * licence field. Licence status is staged_flagged_review; no licence-register
 * row exists yet (#2167), so licence_record_id stays null and promotion is
 * not allowed.
 */
export const LICENCE = {
  terms_url: "https://www.cookcountyil.gov/terms-use",
  terms_read_date: "2026-12-30",
  quotes: {
    county_terms_intro:
      "Access to the County websites is provided subject to the following terms and conditions.",
    county_warranty_disclaimer:
      "NO WARRANTY, EXPRESSED OR IMPLIED, IS MADE REGARDING ACCURACY, ADEQUACY, COMPLETENESS, LEGALITY, RELIABILITY OR USEFULNESS OF ANY INFORMATION POSTED ON THE COUNTY WEBSITES.",
    county_as_is: "THE COUNTY PROVIDES THIS INFORMATION ON AN “AS IS” BASIS.",
    recorder_public_domain:
      "Socrata metadata for datasets 4f2q-h3b7, dskn-nj3p, 687c-wufc, 33fu-uwca, myuk-usmm, epxa-9ihc and 9br9-dhca records license { name: \"Public Domain\" } (read 2026-12-30).",
    assessed_values_licence_null:
      "Socrata metadata for uzyt-m557 and 3723-97qp has no license field (attribution: Cook County Assessor's Office) (read 2026-12-30).",
  },
  flags: [
    "NO_WARRANTIES: Cook County Terms and Conditions of Use disclaim liability and accuracy warranties and provide data AS IS.",
    "LICENCE_UNREVIEWED_ASSESSOR: the Assessor datasets uzyt-m557 and 3723-97qp have no Socrata license field; no express commercial-use grant was found on the County terms page.",
    "RECORDER_PUBLIC_DOMAIN: the Recorder of Deeds bulk datasets are marked Public Domain in Socrata metadata, but are historical extracts (2011-2015) rather than a current feed.",
    "OWNER_FIELDS_NOT_EMITTED: Parcel Addresses (3723-97qp) carries mail_address_* and owner_address_* fields; the fixture omits them and the parser strips them so only the situs property address is retained.",
    "NO_LICENCE_REGISTER_ROW: no recordseal_license_checks row exists yet (#2167); licence_record_id stays null and promotion is not allowed.",
  ],
  licence_summary:
    "Terms read 2026-12-30: Cook County Terms and Conditions of Use disclaim liability/warranties and provide data AS IS but state no express commercial-use licence; Assessor datasets have no Socrata license field; Recorder bulk datasets are marked Public Domain. Licence flagged for review; no licence-register row yet (#2167).",
};

export const RECORDER = {
  agency: "Cook County Recorder of Deeds (Cook County Clerk's Office)",
  bulk_available: true,
  current_feed_available: false,
  read_date: "2026-12-30",
  portal_url: "https://datacatalog.cookcountyil.gov/",
  coverage_limitation:
    "Recorder bulk extracts on the Cook County open-data portal are historical only: dataset 4f2q-h3b7 covers 2013-01-01 through 2015-03-27 (511,173 rows; 2011/2012 quit claim deed and mortgage extracts also exist). Rows carry PIN, document number, document type, recording date, execution date, consideration amount and, where present, street address/location, but no grantor/grantee names or instrument text. No current full-county recorder bulk feed is published there, so deeds recorded after 2015-03-27 are not covered. Owner and mailing name/address fields are never emitted.",
};
