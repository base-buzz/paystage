/**
 * RecordSeal source definition: Dallas County, TX.
 *
 * Parcel source: Dallas Central Appraisal District (DCAD) "2026 Certified
 * Data Files at Certification (Comma Delimited 07/24/2026)", a public data
 * product ZIP published on dallascad.org/DataProducts.aspx. The archive is
 * DCAD2026_CERTIFIED_07232026.zip and contains fourteen relational CSV tables;
 * this module joins ACCOUNT_APPRL_YEAR (valuation and jurisdiction summary),
 * ACCOUNT_INFO (situs address, ownership, legal description, deed transfer
 * date and recorded reference), RES_DETAIL, RES_ADDL, COM_DETAIL, LAND,
 * ACCT_EXEMPT_VALUE, APPLIED_STD_EXEMPT, TOTAL_EXEMPTION and TAXABLE_OBJECT by
 * ACCOUNT_NUM.
 *
 * Deed / county clerk source: the Dallas County Clerk Recording Division is
 * the county's recorder of deeds and official public records. Its online
 * "Official Public Record Search - Non-Certified" links to
 * https://dallas.tx.publicsearch.us/. That host returned HTTP 403
 * (Cloudflare "Attention Required!") to automated requests from the build
 * environment on 2026-12-30, and the County Clerk publishes no bulk deed
 * download or API. Deed detail in this module is therefore limited to the
 * Assessor fields in ACCOUNT_INFO: `DEED_TXFR_DATE` (deed transfer date) and
 * `LEGAL4` (recorded-document reference string such as
 * "INT202100314647 DD10132021 CO-DC" or "VOL95025/1620 DD020195 CO-DALLAS").
 * There is no grantor/grantee, instrument type label, lien detail or document
 * image in this source. Every normalised record carries that limitation in
 * `coverage_limitation` and `provenance.coverage_limitation`.
 */

export const SOURCE_ID = "us-tx-dallas-dcad-certified-appraisal-roll";
export const SOURCE_CLASS = "property";
export const SOURCE_NAME =
  "Dallas Central Appraisal District 2026 Certified Data Files at Certification (DCAD)";
export const SOURCE_VERSION = `${SOURCE_ID}@2026-12-30`;

export const JURISDICTION = "US-TX-48113";
export const JURISDICTION_LABEL = "Dallas County, Texas";
export const COUNTY_FIPS = "48113";
export const COUNTY_TIMEZONE = "America/Chicago";

/** No recordseal_license_checks row exists for this source yet; staging only. */
export const LICENCE_RECORD_ID = null;

export const DATASET = {
  id: "dcad-certified-appraisal-roll-2026",
  name: "Dallas Central Appraisal District 2026 Certified Data Files at Certification",
  product_label:
    "2026 Certified Data Files at Certification (Comma Delimited 07/24/2026)",
  product_file: "DCAD2026_CERTIFIED_07232026.zip",
  product_url:
    "https://www.dallascad.org/ViewPDFs.aspx?type=3&id=\\\\DCAD.ORG\\WEB\\WEBDATA\\WEBFORMS\\DATA%20PRODUCTS\\DCAD2026_CERTIFIED_07232026.zip",
  page_url: "https://www.dallascad.org/DataProducts.aspx",
  gis_page_url: "https://www.dallascad.org/GISDataProducts.aspx",
  account_detail_url: "https://www.dallascad.org/AcctDetail.aspx",
  // catalogue.v1 enum values (the ZIP holds the relational CSV tables).
  access_method: "http-bulk",
  format: "zip",
  update_frequency: "annual",
  appraisal_year: "2026",
  row_count: 806563,
  row_count_note:
    "Data rows in ACCOUNT_APPRL_YEAR.CSV and ACCOUNT_INFO.CSV in DCAD2026_CERTIFIED_07232026.zip (counted 2026-12-30; both tables carry one row per account, 806,563 each).",
  zip_sha256:
    "a810ee674e6c2473e729d725311c53029c44a25bce70db1d33bdc88f0a14e589",
  zip_bytes: 193225393,
  retrieved_at: "2026-12-30T14:23:00Z",
  tables: {
    account_appraisal_year: "ACCOUNT_APPRL_YEAR.CSV",
    account_info: "ACCOUNT_INFO.CSV",
    res_detail: "RES_DETAIL.CSV",
    res_addl: "RES_ADDL.CSV",
    com_detail: "COM_DETAIL.CSV",
    land: "LAND.CSV",
    acct_exempt_value: "ACCT_EXEMPT_VALUE.CSV",
    applied_std_exempt: "APPLIED_STD_EXEMPT.CSV",
    total_exemption: "TOTAL_EXEMPTION.CSV",
    taxable_object: "TAXABLE_OBJECT.CSV",
  },
};

/**
 * Terms read 2026-12-30 from the DCAD Data Products page and the
 * DCAD_Certified_READ_ME.rtf inside the archive. Neither grants an express
 * commercial-use, redistribution or derivative licence; the readme supplies
 * only an as-is/no-warranty disclaimer. No licence-register row exists yet
 * (#2167), so the catalogue records licence_status "terms_not_read", staging
 * is allowed and promotion is not.
 */
export const LICENCE = {
  terms_url: "https://www.dallascad.org/DataProducts.aspx",
  readme_url:
    "https://www.dallascad.org/ViewPDFs.aspx?type=3&id=\\\\DCAD.ORG\\WEB\\WEBDATA\\WEBFORMS\\DATA%20PRODUCTS\\DCAD2026_CERTIFIED_07232026.zip",
  terms_read_date: "2026-12-30",
  terms_read: true,
  explicit_licence_grant: false,
  quote:
    "The DCAD Appraisal Database is provided “as is” without warranty of any kind, either expressed or implied, as to the accuracy, thoroughness, value, quality, validity, merchantability, suitability, condition, or fitness for a particular purpose of the database.",
  liability_quote:
    "In no event will DCAD be liable for any direct, indirect, consequential, incidental, punitive, or special damages, including but not limited to, lost profits, lost savings, or lost sales due to business interruption arising out of the use of or inability to use the data, even if DCAD has been advised of the possibility of such damages.",
  support_quote:
    "Dallas Central Appraisal District is unable to provide technical support for your use of the data.",
  attribution_required: null,
  attribution_recommended: null,
  permits: { commercial_use: null, redistribution: null, derivative: null },
  flags: [
    "NO_EXPLICIT_LICENCE_GRANT: the DCAD Data Products page and the archive readme provide an as-is/no-warranty disclaimer but no express commercial-use, redistribution or derivative licence grant was read.",
    "NO_WARRANTIES: the readme says the appraisal database is provided “as is” without warranty of any kind and DCAD accepts no liability for damages or for data errors and omissions.",
    "NO_LICENCE_REGISTER_ROW: no recordseal_license_checks row exists yet (#2167); licence_record_id stays null, staging is allowed and promotion is not.",
  ],
  licence_summary:
    "Terms read 2026-12-30 from the DCAD Data Products page and the archive readme: the database is provided “as is” without warranty of any kind and DCAD disclaims liability; no express commercial-use/redistribution/derivative licence grant was found. licence_status terms_not_read; no licence-register row yet (#2167), so staging only and promotion is not allowed.",
};

export const RECORDER = {
  agency: "Dallas County Clerk — Recording Division (Recorder of Deeds / Official Public Records)",
  site_url: "https://www.dallascounty.org/government/county-clerk/recording/",
  record_search_page_url:
    "https://www.dallascounty.org/services/record-search/",
  online_index_url: "https://dallas.tx.publicsearch.us/",
  online_index_available: true,
  online_index_certified: false,
  reachable_from_build_env: false,
  bulk_available: false,
  read_date: "2026-12-30",
  quotes: {
    authority:
      "The County Clerk as Recorder of Deeds/Official Public Records: Texas Government Code, Local Government Code, Property Code, Uniform Commercial Code, Civil Practice and Remedies Code, Business and Commercial Code",
    scope:
      "Recording is responsible for recording property deeds and any document associated with the deed, such as liens against the property, the transfer from one individual to another, probate matters associated with the property as well as the release of lien that is file once the mortgage has been paid in full.",
    volume: "We record approximately 400,000 documents each year.",
    non_certified:
      "Note: This service is not the same as the Online Public Record Search; the Online Public Record Search documents are non-certified.",
    disclaimer:
      "Dallas County shall not be responsible for any errors or omissions contained on this Website, and reserves the right to make changes without notice. Accordingly, any third party information is provided “AS IS.” Dallas County.org provides no warranty, either expressed or implied, as the accuracy, reliability, or completeness of furnished data.",
    blocked_response:
      "Attention Required! | Cloudflare — Sorry, you have been blocked. You are unable to access publicsearch.us (HTTP 403 from this build environment, 2026-12-30).",
  },
  coverage_limitation:
    "Dallas County Clerk publishes no bulk deed feed or API; its non-certified Official Public Record Search (dallas.tx.publicsearch.us) returned HTTP 403 from the build environment on 2026-12-30. Deed data here is limited to the DCAD Account_Info fields DEED_TXFR_DATE (deed transfer date) and LEGAL4 (recorded-document reference: instrument type prefix, document/volume number, DD/EX date and county suffix, e.g. 'INT202100314647 DD10132021 CO-DC'), with no grantor/grantee, instrument type label, lien detail, document image or complete clerk index.",
};
