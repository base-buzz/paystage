# RecordSeal US staging — manifest

Written 2026-12-30 09:05 NZDT (2026-12-29 20:05 UTC); extended 2026-12-30 12:57 NZDT (2026-12-29 23:57 UTC) by row #2177.
Staging root: `/srv/warehouse/datasets/recordseal/`; the committed repo mirror of this register is `apps/recordseal/register/` (source terms, slices, provenance and `licence-records.jsonl`).
No purchases, no accounts, no credentials, no email, no push. Public pages and public APIs only.
Machine-readable copy: `manifest.jsonl` (6 staged sources), `licence-records.jsonl` (6 staged + 1 skipped), `inventory.jsonl` (20 property / court-docket / municipal rows).

## Disk

- `/srv/warehouse` free: **1,283,534,757,888 bytes (1.2 TB, 32% used)** — `df -B1 --output=avail /srv/warehouse`
- This staging tree: 1,486,581 bytes (1.4 MB) — `du -sb /srv/warehouse/datasets/recordseal`
- Floor: stop below 200 GB free. Not approached.

## Staged sources (first 3 free sources, small slices)

| id | family | slice rows | slice bytes | total rows | licence / terms | terms read |
|---|---|---:|---:|---:|---|---|
| ny-property-assessment-rolls | property | 1,000 | 403,948 | 23,608,243 | OPEN-NY Terms of Use | 2026-12-30 NZDT |
| chicago-traffic-crashes | municipal-traffic | 500 | 283,291 | 1,126,359 | City of Chicago Data Terms of Use | 2026-12-30 NZDT |
| courtlistener-dockets-2026-09-30 | court-docket | 500 | 210,574 | not counted | Public Domain Mark 1.0 (Free Law Project) | 2026-12-30 NZDT |

### 1. NY Property Assessment Data from Local Assessment Rolls

- URL: https://data.ny.gov/d/7vem-aaz7 — slice: `https://data.ny.gov/resource/7vem-aaz7.csv?$limit=1000`
- Total rows 23,608,243 (`?$select=count(*)`, 2026-12-30). Full 9.24 GB CSV already staged at
  `/srv/warehouse/datasets/batch1/raw/ny-property-assessment-rolls/rows.csv` (2026-12-15, SHA-256 prefix 22b722ce).
- Slice: `raw/ny-property-assessment-slice-1000.csv`, 1,000 rows, 403,948 bytes,
  sha256 `5459b57fc85378ef3dd553a12e70210270ede6d1ee4d88cf759bea0aa1c94077`.
- Fields (103): `roll_year, county_name, municipality_code, municipality_name, school_district_code,
  school_district_name, swis_code, tax_class, roll_section, property_class, property_class_description,
  print_key_code, parcel_address_number, parcel_address_street, parcel_address_suff, front, depth, bank,
  grid_coordinates_east, grid_coordinates_north, deed_book, page, primary_owner_first_name, primary_owner_mi,
  primary_owner_last_name, primary_owner_suffix, additional_owner_1_first … additional_owner_3_suffix,
  mailing_address_prefix … mailing_address_po_box, exemption_code_1 … exemption_code_10,
  exemption_application_number, exemption_amount_county_1 … exemption_amount_school_10,
  full_market_value, assessment_land, assessment_total, county_taxable_value, town_taxable_value, school_taxable`.
- Terms: OPEN-NY Terms of Use, PDF "LAST MODIFIED: March 8, 2013", saved as `terms/open-ny-terms-of-use.pdf`
  and `terms/open-ny-terms-of-use.txt`; source page https://data.ny.gov/dataset/OPEN-NY-Terms-Of-Use/77gx-ii52
  (dataset metadata `license` field is null).
- Quote: "So long as you are not doing anything malicious with NYS data, you may use it as you wish,
  subject to no other requirements."
- Quote: "The OPEN NY Terms of Service do not contain restrictions requiring members of the public to use
  attribution, to re-post the license terms with any re-uses of the data, to impose share-alike or technical
  restrictions, nor require the public to obtain pre-approval before re-use of the data."
- **Flag — automated access:** the same Terms of Use (Public Participation section) say: "You must not create
  accounts with OPEN-NY or access the site through unauthorized means, including but not limited to, by using
  an automated device, script, bot, spider, crawler or scraper." The data was fetched through the documented
  Socrata resource API, not a scraper. Case-by-case licence review before production use; not a commercial-reuse ban.
- Free: yes (no key, no account).

### 2. Chicago Traffic Crashes — Crashes

- URL: https://data.cityofchicago.org/d/85ca-t3if — slice: `https://data.cityofchicago.org/resource/85ca-t3if.csv?$limit=500`
- Total rows 1,126,359 (`?$select=count(*)`, 2026-12-30). No full copy staged.
- Slice: `raw/chicago-traffic-crashes-slice-500.csv`, 500 rows, 283,291 bytes,
  sha256 `d829e60dfcaa9db23df7390b8244f510c69a0af32fea79d18bdaae28d006e5c8`.
- Fields (49): `crash_record_id, crash_date_est_i, crash_date, posted_speed_limit, traffic_control_device,
  device_condition, weather_condition, lighting_condition, first_crash_type, trafficway_type, lane_cnt,
  alignment, roadway_surface_cond, road_defect, report_type, crash_type, intersection_related_i,
  private_property_i, hit_and_run_i, damage, date_police_notified, prim_contributory_cause,
  sec_contributory_cause, street_no, street_direction, street_name, beat_of_occurrence, photos_taken_i,
  statements_taken_i, dooring_i, work_zone_i, work_zone_type, workers_present_i, num_units, crash_month,
  most_severe_injury, injuries_total, injuries_fatal, injuries_incapacitating, injuries_non_incapacitating,
  injuries_reported_not_evident, injuries_no_indication, injuries_unknown, crash_hour, crash_day_of_week,
  idot_control_no, latitude, longitude, location`.
- Terms: City of Chicago Data Terms of Use, https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html,
  saved as `terms/chicago-data-terms-of-use.html`; dataset metadata `license` says "See Terms of Use".
- Quote: "The City makes this data available on an “as is” basis and explicitly disclaims any
  representations and warranties, including, without limitation, the implied warranties of merchantability
  and fitness for a particular purpose."
- Quote (obligation): "Any user of this website providing any software application, or other secondary or
  derivative application using data supplied at this website shall do the following: Include the following
  disclaimer at the site where the software application, or other secondary or derivative application can be
  accessed or downloaded: “This site provides applications using data that has been modified for use from
  its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago
  makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this
  site. The data provided at this site is subject to change at any time. It is understood that the data
  provided at this site is being used at one’s own risk.”"
- **Flag — disclaimer obligation:** any app using the data must display the City's required disclaimer; the
  City reserves the right to require termination of use. No automated-access or commercial-reuse prohibition
  found in the Terms of Use.
- Free: yes.

### 3. CourtListener dockets bulk snapshot 2026-09-30

- Bulk page: https://wiki.free.law/c/courtlistener/help/api/bulk-data/bulk-legal-data
  (file: `https://com-courtlistener-storage.s3.amazonaws.com/bulk-data/dockets-2026-09-30.csv.bz2`)
- Full snapshot already staged at
  `/srv/warehouse/datasets/batch2/raw/courtlistener-dockets-2026-09-30/dockets-2026-09-30.csv.bz2`
  (5,144,011,100 bytes, 2026-12-15). Rows not counted.
- Slice: `raw/courtlistener-dockets-slice-500.csv`, 500 rows, 210,574 bytes,
  sha256 `5dbefd7d69b7a36af73ebcf56c9455d3c0f12eb50c2cbe191d666a6daf9e6523` — cut from the staged file, no upstream fetch.
- Fields (54): `id, date_created, date_modified, source, appeal_from_str, assigned_to_str, referred_to_str,
  panel_str, date_last_index, date_cert_granted, date_cert_denied, date_argued, date_reargued,
  date_reargument_denied, date_filed, date_terminated, date_last_filing, case_name_short, case_name,
  case_name_full, slug, docket_number, docket_number_core, pacer_case_id, cause, nature_of_suit, jury_demand,
  jurisdiction_type, appellate_fee_status, appellate_case_type_information, mdl_status, filepath_local,
  filepath_ia, filepath_ia_json, ia_upload_failure_count, ia_needs_upload, ia_date_first_change, view_count,
  date_blocked, blocked, appeal_from_id, assigned_to_id, court_id, idb_data_id,
  originating_court_information_id, referred_to_id, federal_dn_case_type, federal_dn_office_code,
  federal_dn_judge_initials_assigned, federal_dn_judge_initials_referred, federal_defendant_number,
  parent_docket_id, docket_number_raw, docket_number_source`.
- Terms: Free Law Project bulk-data page, saved as `terms/courtlistener-bulk-data.html`.
- Quote: "Our bulk data files are free of known copyright restrictions." — Public Domain Mark 1.0,
  https://creativecommons.org/publicdomain/mark/1.0/
- Free: yes.

## Inventory — property / court-docket / municipal already under /srv/warehouse

Full rows in `inventory.jsonl`. Sizes are file bytes from `ls`/`du` on 2026-12-30.

### Property

| id | path | bytes | rows | terms status |
|---|---|---:|---:|---|
| oh-parcels | `batch1/raw/oh-parcels/parcels.csv` | 17,068,957,411 | not counted | **licence unknown** — archive.org item has no licenseurl/rights; uploader dump "from the public api" of ohioparcels-geohio.hub.arcgis.com |
| ny-property-assessment-rolls | `batch1/raw/ny-property-assessment-rolls/rows.csv` | 9,244,206,299 | 23,608,243 | OPEN-NY Terms of Use; automated-access clause flag |
| cook-assessor-assessed-values | `batch1/raw/cook-assessor-assessed-values/rows.csv` | 7,387,940,346 | 50,671,458 | **not read** — Socrata metadata license null |
| ebrp-tax-roll | `batch1/raw/ebrp-tax-roll/rows.csv` | 1,277,325,861 | 4,019,268 | **CONFLICT** — metadata "Public Domain" vs data.brla.gov Terms of Service: non-commercial personal use only, no robots/data mining |

### Court docket

| id | path | bytes | terms status |
|---|---|---:|---|
| federal-court-dockets | `batch1/raw/federal-court-dockets/yearly/` | 25,690,174,463 | CC0 / Public Domain Mark 1.0 (archive item licenseurl) |
| pacer-ded | `batch1/raw/pacer-ded/ded.tgz` | 60,727,922,964 | not read (PACER originally charges per page) |
| pacer-cand | `batch1/raw/pacer-cand/cand.tgz` | 47,632,188,838 | not read |
| pacer-almd | `batch1/raw/pacer-almd/almd.tgz` | 34,679,956,498 | not read |
| pacer-cofc | `batch1/raw/pacer-cofc/cofc.tgz` | 24,129,392,346 | not read |
| courtlistener-citations | `batch1/raw/courtlistener-citations/citations-2025-07-02.csv.bz2` | 131,528,683 | Public Domain Mark 1.0 |
| courtlistener-dockets-2026-09-30 | `batch2/raw/courtlistener-dockets-2026-09-30/dockets-2026-09-30.csv.bz2` | 5,144,011,100 | Public Domain Mark 1.0 |
| courtlistener-opinions-2026-09-30 | `batch2/raw/courtlistener-opinions-2026-09-30/` | 55,252,643,429 | Public Domain Mark 1.0 |
| courtlistener-opinion-clusters-2026-09-30 | `batch2/raw/courtlistener-opinion-clusters-2026-09-30/` | 2,467,613,433 | Public Domain Mark 1.0 |
| courtlistener-citations-2026-09-30 | `batch2/raw/courtlistener-citations-2026-09-30/` | 127,468,518 | Public Domain Mark 1.0 |
| courtlistener-courts-2026-09-30 | `batch2/raw/courtlistener-courts-2026-09-30/` | 81,226 | Public Domain Mark 1.0 |
| courtlistener-schema-2026-09-30 | `batch2/raw/courtlistener-schema-2026-09-30/schema-2026-09-30.sql` | 555,339 | Public Domain Mark 1.0 |

### Municipal

| id | path | bytes | rows | terms status |
|---|---|---:|---:|---|
| nyc-311 | `batch1/raw/nyc-311/rows.csv` | 16,828,700,442 | 23,478,903 | not read; **not traffic** (311 service requests) |
| chicago-traffic-crashes | `recordseal/raw/chicago-traffic-crashes-slice-500.csv` | 283,291 | 1,126,359 total | City of Chicago Data Terms of Use; disclaimer obligation |
| nyc-automated-traffic-volume-counts | not staged | — | 1,875,154 | **unresolved** — Socrata metadata license null; NYC Open Data terms page is JS-rendered and the text could not be captured |
| seattle-traffic-counts | not staged | — | not counted | metadata says Public Domain; portal terms not read |

### Other staging under /srv/warehouse (not property/court/municipal)

- `batch1/raw/` also holds ais-archive-2016-to-2020 (9.8 GB), ofac-sdn, opensanctions-sanctions, panama-companies-registry, case-law-ala-1.
- `batch2/raw/` also holds OFAC, EU/UK/UN sanctions lists.
- `ais-2016-2020/` 222 GB, `us-profile-2026-12-29/` 259 MB (openFDA, ClinicalTrials, SEC, OFAC, BLS), `box-downloads/` (NZ Companies Office bulk data, 2 × ~242 MB), `mbie/`, `dumps/` (opsloop DB dumps).
- `~/z440-pass1/Datasets` (not `/srv/warehouse`): manifests `manifest.jsonl`, `manifest-2.jsonl`, `manifest-ais.jsonl`; `dataset-hunt/` download logs and reports; `dataset-hunt/raw` symlinks to `/mnt/recover/datasets/batch1/raw`. The `oh-parcels` 17.1 GB entry lives in `manifest.jsonl` and its file is the `batch1/raw/oh-parcels/parcels.csv` above.

## What is free vs paid

- All three staged sources are free: public Socrata endpoints and a public S3 bulk bucket; no key, no account, no payment.
- No paid source was touched. PACER dumps are already staged but PACER itself charges per page; their archive licences were not read.
- No purchases, no paid accounts, no logins, no paywall/CAPTCHA bypass. 429/403: none encountered on the three slices; requests were spaced (2 s) and one request per source.

## What the first entity / answer can be built from

- **Property entity:** NY assessment row keyed by `swis_code` + `print_key_code` (parcel), with `primary_owner_*`, `mailing_address_*`, `full_market_value`, `assessment_total`, `roll_year`. Join to the already-staged full NY roll for the same key; Ohio `oh-parcels` is a second property source once its licence is decided.
- **Court entity:** CourtListener docket row keyed by `id` / `docket_number` / `pacer_case_id`, with `case_name`, `court_id`, `date_filed`, `nature_of_suit`, `docket_number_raw`. Join to the full dockets snapshot and the opinion clusters by `id`.
- **Traffic entity:** Chicago crash row keyed by `crash_record_id`, with `crash_date`, `street_no`/`street_name`, `latitude`/`longitude`, `most_severe_injury`, `injuries_total`, `prim_contributory_cause`.
- **First query the API agent can run:** `GET https://data.ny.gov/resource/7vem-aaz7.json?$where=swis_code='010100'&$limit=5` (property) or `GET https://data.cityofchicago.org/resource/85ca-t3if.json?$limit=5` (traffic), or read the staged slices locally. The receipt should carry the source URL, the terms quote + date above, and the slice SHA-256.

## Terms files saved

- `terms/open-ny-terms-of-use.pdf` + `.txt` — OPEN-NY Terms of Use (PDF, LAST MODIFIED March 8, 2013)
- `terms/chicago-data-terms-of-use.html` — City of Chicago Data Terms of Use
- `terms/courtlistener-bulk-data.html` — Free Law Project bulk data page (Public Domain Mark)
- `provenance/ny-assessment-view.json`, `provenance/chicago-crashes-view.json` — Socrata view metadata
- `provenance/candidates/seattle-traffic-counts-view.json` — candidate metadata
- `provenance/courtlistener-dockets-download.jsonl` — 2026-12-15 batch2 download record


## Added 2026-12-30 by #2177 — 3 more free US sources staged, 1 source skipped

Read date 2026-12-30 NZDT (2026-12-29 ~23:50–23:59 UTC). Each new source has its terms saved verbatim under `terms/`, an exact quote, a licence record in `licence-records.jsonl` and a staged small sample under `raw/` with provenance under `provenance/`. The `/srv/warehouse/datasets/recordseal/` tree could not be written from this lane's workspace sandbox, so the committed register lives at `apps/recordseal/register/`; the existing first three sources were copied from the warehouse staging tree unchanged.

| id | family | slice rows | slice bytes | total rows | licence / terms | verdict |
|---|---|---:|---:|---:|---|---|
| openfda-food-enforcement | federal-health | 100 | 109,040 | 29,717 | openFDA Terms of Service — public domain / CC0 1.0 | approved for staging |
| sec-edgar-submissions | federal-corporate-registry | 1 entity / 1,000 recent filings | 163,474 | one entity | U.S. Gov work (17 USC 105) + SEC developer terms | approved for staging |
| ofac-sdn-list | sanctions | 100 | 17,624 | 19,636 | U.S. Gov work (17 USC 105) — public domain | approved for staging |
| ebrp-tax-roll | property | — | — | 4,019,268 (inventory) | data.brla.gov Terms of Service | **skipped — forbids automated access/data mining and commercial use** |

### 4. openFDA Food Enforcement Reports

- URL: https://open.fda.gov/apis/food/enforcement/ — API: `https://api.fda.gov/food/enforcement.json?limit=100`
- Slice: `raw/openfda-food-enforcement-slice-100.json`, 100 records, 109,040 bytes, sha256 `66c1a16ba3c4593a0af70bd3506c13d8d751308ea2618858da2d3e1853527c98` (full hash in `provenance/openfda-food-enforcement.json`).
- `meta.results.total` = 29,717; fields union recorded in `manifest.jsonl`.
- Terms: `terms/openfda-terms.html` — "Unless otherwise noted, the content, data, documentation, code, and related materials on openFDA are public domain and made available with a Creative Commons CC0 1.0 Universal dedication." and "You can copy, modify, distribute, and perform the work, even for commercial purposes, all without asking permission."
- Caveat in the same terms: some data may not be public domain when marked by a warning; these records carry no such warning.
- Licence record: `openfda-food-enforcement-cc0-2026-12-30`; verdict `approved_for_staging_cc0_public_domain`; permits commercial use, redistribution and derivative works; no attribution required.
- Free: yes (no key, no account).

### 5. SEC EDGAR company submissions (CIK 0000320193, Apple Inc.)

- URL: https://www.sec.gov/edgar/search/ — API: `https://data.sec.gov/submissions/CIK0000320193.json`
- Slice: `raw/sec-edgar-submissions-cik0000320193.json`, 1 entity, 1,000 recent filings in `filings.recent`, 163,474 bytes, sha256 `221a81c10669d7a810d5ced67d05a99b87751a0ea497564b2c52ac51786ee0b6` (full hash in `provenance/sec-edgar-submissions.json`).
- Terms: `terms/sec-developer-resources.html` and `terms/sec-webmaster-faq.html` — "Current guidelines limit each user to a total of no more than 10 requests per second, regardless of the number of machines used to submit requests." and "We allow scripted access to sec.gov content ... Please declare your user agent in request headers". The request declared `User-Agent: RecordsealDataStaging/1.0 (lane@example.com)` and made one request.
- U.S. Government work basis saved as `terms/17usc105-govinfo.html`: "Copyright protection under this title is not available for any work of the United States Government".
- Licence record: `sec-edgar-submissions-usgov-2026-12-30`; verdict `approved_for_staging_us_gov_work_with_developer_terms`; permits commercial use, redistribution and derivative works; developer-access terms flagged. This sample is submissions metadata only, not the third-party contents of filings.
- Free: yes (no key, no account).

### 6. OFAC Specially Designated Nationals (SDN) List

- URL: https://ofac.treasury.gov/sanctions-list-service — download: `https://www.treasury.gov/ofac/downloads/sdn.csv`
- Slice: `raw/ofac-sdn-slice-100.csv`, first 100 rows of the current 19,636-row SDN.CSV (full 5,873,521 bytes, sha256 recorded in `provenance/ofac-sdn-list.json`), 17,624 bytes, slice sha256 `cc62558a2827230f4436af927b2a9caca5766d83468720626beb135d78965a29`. `Last-Modified` response header: Fri, 18 Dec 2026 16:32:31 GMT. Redirect resolved to the OFAC Published S3 bucket; the signed query string is not stored.
- Terms: `terms/ofac-sanctions-list-service.html` and `terms/17usc105-govinfo.html` — "Copyright protection under this title is not available for any work of the United States Government"; SLS provides the sanctions list data "ready for immediate download".
- Licence record: `ofac-sdn-usgov-2026-12-30`; verdict `approved_for_staging_us_gov_work_public_domain`; permits commercial use, redistribution and derivative works; no attribution required.
- Free: yes (no key, no account).

### Skipped — EBRP Tax Roll (East Baton Rouge Parish, Louisiana)

- Dataset: https://data.brla.gov/d/myfc-nh6n — Socrata metadata `license` says "Public Domain", which conflicts with the site Terms of Service.
- Terms: `terms/brla-terms-of-service.html`, https://data.brla.gov/terms-of-service — grants "informational, non-commercial and personal use only" and excludes "any resale or commercial use ... use of any data mining, robots or similar data gathering or extraction methods; downloading (other than the page caching) of any portion of the Site ...".
- Licence record: `ebrp-tax-roll-skipped-2026-12-30`; verdict `skipped_forbidden_automated_access_and_commercial_reuse`; status `skipped`; permits all false; flags `AUTOMATED_ACCESS_FORBIDDEN`, `COMMERCIAL_REUSE_FORBIDDEN`, `TERMS_CONFLICT`.
- **No raw sample was fetched or staged.** Metadata snapshot saved at `provenance/ebrp-tax-roll-view.json`.

### New terms and provenance files

- Terms: `terms/openfda-terms.html`, `terms/sec-developer-resources.html`, `terms/sec-webmaster-faq.html`, `terms/ofac-sanctions-list-service.html`, `terms/17usc105-govinfo.html`, `terms/brla-terms-of-service.html`
- Provenance: `provenance/openfda-food-enforcement.json`, `provenance/sec-edgar-submissions.json`, `provenance/ofac-sdn-list.json`, `provenance/ebrp-tax-roll-skip.json`, `provenance/ebrp-tax-roll-view.json`; `provenance/raw-manifest.json` extended.
- Verify with `node apps/recordseal/register/check.mjs`.
