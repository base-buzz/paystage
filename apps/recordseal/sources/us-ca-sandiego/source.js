/**
 * RecordSeal source definition: San Diego County, CA.
 *
 * Parcel source: County of San Diego Assessor/Recorder/County Clerk (ARCC)
 * "Appraisal Map" public MapServer layer 2 ("Parcel Lines"), served from the
 * County's public ArcGIS REST endpoint:
 *   https://gis-public.sandiegocounty.gov/arcgis/rest/services/ARCC/apprmapr/MapServer/2
 * The layer carries 1,087,797 parcel polygons (returnCountOnly=true,
 * 2026-12-30T10:08Z) with APN, situs address, legal description, assessed
 * land/improvement/total values, improvement characteristics and the
 * Assessor's last-recorded document reference (DOCTYPE, DOCNMBR, DOCDATE).
 *
 * Recorder source: the ARCC online Official Records Index (Acclaim) is a
 * name-search web application; since 2024-12-09 APN search is no longer
 * available online (ARCC recording FAQ, read 2026-12-30: "Effective
 * December 9, 2024, due to California state law (Assembly Bill 1785) -
 * California Public Records Act, the Assessor Parcel Number (APN) search
 * functionality is no longer available in our online Official Record
 * Search."). There is no public bulk recorder feed. Deed data in this module
 * is therefore limited to the Assessor's last-recorded document reference;
 * no grantor/grantee, instrument-type label or lien detail is available, and
 * that limitation is carried on every normalised record.
 *
 * Privacy: California AB 1785 / the SanGIS notice (read 2026-12-30) says
 * SanGIS is "no longer able to publish parcel owner name and address
 * information in any publicly accessible online location." The ARCC service
 * still returns OWN_NAME_* and OWN_ADDR_* fields, so this module never emits them:
 * the fixture omits them and the normaliser ignores them.
 */

export const SOURCE_ID = "us-ca-sandiego-assessor-parcel-lines";
export const SOURCE_CLASS = "property";
export const SOURCE_NAME =
  "San Diego County ARCC Appraisal Map - Parcel Lines (Assessor Parcels)";
export const SOURCE_VERSION = `${SOURCE_ID}@2026-12-30`;

export const JURISDICTION = "US-CA-06073";
export const JURISDICTION_LABEL = "San Diego County, California";
export const COUNTY_FIPS = "06073";
export const COUNTY_TIMEZONE = "America/Los_Angeles";

/** No recordseal_license_checks row exists for this source yet; staging only. */
export const LICENCE_RECORD_ID = null;

export const DATASET = {
  name: "ARCC Appraisal Map - Parcel Lines",
  service_name: "ARCC/apprmapr",
  layer_id: 2,
  layer_name: "Parcel Lines",
  service_url:
    "https://gis-public.sandiegocounty.gov/arcgis/rest/services/ARCC/apprmapr/MapServer",
  layer_url:
    "https://gis-public.sandiegocounty.gov/arcgis/rest/services/ARCC/apprmapr/MapServer/2",
  query_url:
    "https://gis-public.sandiegocounty.gov/arcgis/rest/services/ARCC/apprmapr/MapServer/2/query",
  access_method: "api",
  format: "json",
  update_frequency: "unknown",
  row_count: 1087797,
  row_count_note:
    "Query returnCountOnly=true on ARCC/apprmapr/MapServer/2 at 2026-12-30T10:08Z.",
  fields_excluded_by_policy: [
    "OWN_NAME1",
    "OWN_NAME2",
    "OWN_NAME3",
    "OWN_ADDR1",
    "OWN_ADDR2",
    "OWN_ADDR3",
    "OWN_ADDR4",
    "OWN_ZIP",
  ],
};

/**
 * Terms read 2026-12-30. The ARCC site carries a no-warranty disclaimer, and
 * SanGIS publishes its GIS Data End User Use Agreement and Disclaimer for
 * Data Released to the Public. No explicit commercial-use grant was read in
 * full, so the catalogue records licence_status "terms_not_read" and staging
 * only (no licence-register row yet).
 */
export const LICENCE = {
  terms_url: "https://www.sangis.org/pages/legal",
  arcc_recording_url:
    "https://www.sdarcc.gov/content/arcc/home/divisions/recorder-clerk/recording.html",
  arcc_parcel_quest_url:
    "https://www.sdarcc.gov/content/arcc/home/divisions/assessor/parcel-quest-disclaimer.html",
  terms_read_date: "2026-12-30",
  quotes: {
    arcc_disclaimer:
      "ARCC does not warrant that the information should be relied on for any purpose.",
    arcc_change_notice:
      "This data can and will change without notice. It is the responsibility of the recipient of this data to verify its accuracy and determine whether the information meets their needs prior to making any judgments or decisions based on this information.",
    sangis_ab1785:
      "Due to the impacts of California Assembly Bill AB1785, SanGIS is no longer able to publish parcel owner name and address information in any publicly accessible online location.",
    sangis_legal_title:
      "SanGIS GIS Data End User Use Agreement and Disclaimer for Data Released to the Public",
  },
  flags: [
    "NO_WARRANTIES: ARCC does not warrant that the information should be relied on for any purpose; data can and will change without notice.",
    "OWNER_FIELDS_NOT_EMITTED: the ARCC layer still returns OWN_NAME*/OWN_ADDR* but the module never emits them; the fixture omits them per California AB 1785 and the SanGIS notice.",
    "NO_LICENCE_REGISTER_ROW: no recordseal_license_checks row exists yet (#2167); licence_record_id stays null and promotion is not allowed.",
  ],
  licence_summary:
    "Terms read 2026-12-30: ARCC disclaimer states the data is as-is and ARCC does not warrant reliance; SanGIS publishes an End User Use Agreement and Disclaimer and states AB 1785 bars publishing parcel owner name/address online. No explicit commercial-use licence text was read in full; licence_status terms_not_read; no licence-register row yet (#2167).",
};

export const RECORDER = {
  agency: "San Diego County Assessor/Recorder/County Clerk (ARCC)",
  online_index_url: "https://arcc-acclaim.sdcounty.ca.gov/",
  online_index_available: true,
  apn_search_online: false,
  bulk_available: false,
  read_date: "2026-12-30",
  recording_url:
    "https://www.sdarcc.gov/content/arcc/home/divisions/recorder-clerk/recording.html",
  quotes: {
    apn_search_removed:
      "Effective December 9, 2024, due to California state law (Assembly Bill 1785) - California Public Records Act, the Assessor Parcel Number (APN) search functionality is no longer available in our online Official Record Search.",
    apn_search_kiosks:
      "APN searches remain available only at our in-person kiosks conveniently located at our five offices across the County of San Diego.",
    official_records_index:
      "The ARCC recording page links 'Official Records Index' to https://arcc-acclaim.sdcounty.ca.gov/; the index host returned HTTP 403 Access Denied to an automated request on 2026-12-30.",
  },
  coverage_limitation:
    "No public bulk recorder feed: the ARCC Official Records Index is an online name-search application (APN search removed 2024-12-09 under AB 1785; index host returned HTTP 403 to automated requests on 2026-12-30). Deed data here is limited to the Assessor's last-recorded document reference fields (DOCTYPE, DOCNMBR, DOCDATE) from the parcel layer: document type code (not mapped to a label), document number and date only, with no grantor/grantee, instrument label or lien detail. Owner name and mailing-address fields are never emitted (AB 1785 / SanGIS notice).",
};
