# RecordSeal source module — Tarrant County, TX

Row #2213. Parses Tarrant Appraisal District (TAD) Open Data `OD_ParcelView`
parcel rows (parcels, appraisal/valuation/improvement facts and the
last-recorded deed reference) into the RecordSeal raw and normalised record
shapes with provenance fields, exposes pure normalisers, and ships a
`catalogue.v1` entry plus an offline fixture test.

- Jurisdiction: Tarrant County, Texas · county FIPS `48439` · timezone
  `America/Chicago`
- Source id: `us-tx-tarrant-tad-parcelview`
- Source class / category: `property`
- Dataset: **TAD Open Data — OD_ParcelView**, TADAdmin ArcGIS Online
  organisation `5S5T6XdxjqI5BK2Y`, item
  `3d4b184d70a049f09761a52c085b28fd`, FeatureServer layer `0`,
  **758,709** rows (queried 2026-12-30T14:04Z, `returnCountOnly=true`;
  rechecked 2026-12-30T14:13Z), **694,426** distinct `TAXPIN` and
  **758,686** distinct `Account_Num`.

## Sources and coverage

| Component | Status | What it gives |
|---|---|---|
| Tarrant Appraisal District Open Data `OD_ParcelView` (`FeatureServer/0`) | public ArcGIS REST API, no login | `TAXPIN`, `PIDN`, `Account_Num`, `Situs_Address`, `LegalDescription`, property class / state use code, TAD map/MAPSCO, appraisal year/date/notice date, county/city/school/special-district codes, improvement characteristics (year built, living area, bedrooms, bathrooms, garage, pool, central heat/air, land/ag acreage), land/improvement/total/appraised values, and the last-recorded deed reference (`Deed_Date`, `DEED_BOOK`, `DEED_PAGE`, `Instrument_No`) |
| Tarrant County Clerk — Official Public Records search (`tarrant.tx.publicsearch.us`) | public web search (Tyler); returned **HTTP 403 Cloudflare challenge** to automated requests on 2026-12-30 | not a bulk feed; no automated record fetch was possible |
| Tarrant County Real Estate Search (`countyfusion.tarrantcounty.com`) | redirects to `/countyweb/login.jsp?countyname=TarrantTX` — requires a login | not an anonymous bulk feed |
| Tarrant County Clerk — Central Library bulk data | **paid** process: pay via the County site, then call 817-884-1069 to complete | not a free public download |
| Tarrant County Tax Deed Card Search (`taxdeed.tarrantcounty.com`) | interactive ASP.NET search by subdivision/abstract/grantee; results are deed-card viewers | not a structured bulk feed |

The County Clerk Real Estate Records page (read 2026-12-30) says:

- "Bulk Data Payments . From this site, please select from the Department
  dropdown, select Central Library-Bulk Data, then enter required information.
  Once payment is made, please contact 817-884-1069 to complete process."

There is therefore **no free public bulk recorder feed** reachable from this
module. Deed coverage is the TAD parcel row's last-recorded deed reference:
`Deed_Date` (recording date), `DEED_BOOK`, `DEED_PAGE` and `Instrument_No`
(zero-padded 7-digit book/page are normalised with all-zero placeholders
rendered as `null`; the raw strings stay on `deed.*_raw`). No grantor/grantee,
instrument-type label or lien detail is available. Every normalised record
carries that limitation in `coverage_limitation` and
`provenance.coverage_limitation`.

## Natural key and duplicate TAXPINs

`OD_ParcelView` is "a database view containing duplicate TaxPins establishing a
one-to-many relationship" (item description). In the live service 758,709 rows
map to 694,426 distinct `TAXPIN`s: e.g. `TAXPIN` `7515C` has 497 rows and
`25415-1-1` has 407. A few `Account_Num` values also repeat (e.g. `747890` has
3 identical rows). Each raw record is therefore keyed by the unique ArcGIS
`OBJECTID` (`native_id`, record id `${SOURCE_ID}:${OBJECTID}`); `TAXPIN`,
compact `PIDN`, `Account_Num` and `OBJECTID` are all carried in
`parcel` / `identifiers[]` / `facts[]`.

## Privacy — owner fields are never stored or emitted

`OD_ParcelView` still returns `Owner_Name`, `Owner_Address`,
`Owner_CityState`, `OWNER_ZIP`, `OWNER_ZIP4` and `Owner_CRRT`. This module
never stores or emits them:

- the committed fixture was queried with an explicit `outFields` list that
  excludes every `Owner_*` / `OWNER_*` field, and the fixture records those
  exclusions;
- `parseParcelFeature` strips any `Owner_*` / `OWNER_*` keys before hashing
  and storing a raw payload, so `raw_sha256` is identical whether or not an
  input row carried them;
- the normaliser reads none of those fields and emits no owner facts.

The service still exposes those fields, which is flagged for licence/privacy
review in the catalogue before promotion.

## Files

| Path | What |
|---|---|
| `source.js` | Source ids, jurisdiction/FIPS, dataset URLs, licence flags, County Clerk recorder limitation quotes |
| `parse.js` | ArcGIS response / fixture / feature -> RecordSeal raw record, canonical payload hash, owner-field stripping |
| `normalise.js` | Pure normalisers + raw record -> canonical parcel/appraisal/improvements/valuation/deed record, facts, identifiers, provenance |
| `index.js` | Public re-exports and `parseAndNormaliseParcelRows` |
| `catalogue.js` / `catalogue.json` | Catalogue entry in `catalogue.v1` row shape (row #2182) |
| `fixtures/tad-parcelview-2026-12-30-slice.json` | Real 3-row ArcGIS slice (`OBJECTID` 1, 2, 3) fetched 2026-12-30T14:17:35Z with owner fields omitted |
| `tests/tarrant.test.mjs` | Offline fixture, normaliser, provenance, privacy and catalogue tests |

## Record shape

Raw record (compatible with `recordseal.raw_records`):

```json
{
  "schema": "recordseal.record.v1",
  "id": "us-tx-tarrant-tad-parcelview:1",
  "source_id": "us-tx-tarrant-tad-parcelview",
  "source_class": "property",
  "source_version": "us-tx-tarrant-tad-parcelview@2026-12-30",
  "jurisdiction": "US-TX-48439",
  "entity_type": "parcel",
  "native_id": "1",
  "source_url": "https://services2.arcgis.com/5S5T6XdxjqI5BK2Y/arcgis/rest/services/OD_ParcelView/FeatureServer/0/query?where=OBJECTID%3D1&outFields=*&returnGeometry=false&f=json",
  "source_dataset_id": "3d4b184d70a049f09761a52c085b28fd",
  "retrieved_at": "2026-12-30T14:17:35Z",
  "raw_sha256": "<64 lowercase hex of canonical JSON of payload>",
  "licence_record_id": null,
  "content_type": "application/json",
  "storage_location": null,
  "payload": { "...raw ArcGIS attributes with Owner_*/OWNER_* stripped..." },
  "promoted_at": null
}
```

`raw_sha256` is SHA-256 of the key-sorted canonical JSON of `payload`, so the
same source row hashes identically regardless of JSON key order or whether the
input carried owner fields. `licence_record_id` is `null` until a
`recordseal_license_checks` row exists (#2167); staging is allowed, promotion is
not.

`normaliseParcelRecord(raw)` returns the canonical parcel record:

- `parcel` — `objectid`, `taxpin`, compact `pidn`, `account_num`, `rp`,
  `record_type`, `sequence_no`, `property_class`, `state_use_code`, `tad_map`,
  `mapsco`, `property_location`, structured `situs` (`line1`, `house_number`,
  `street`, `formatted`), `legal_description`, `acres`,
  `calculated_acreage`, county/city/school codes, `special_district_count`,
  `special_district_codes` (`Spec1`–`Spec3`), `special_district_codes_raw`
  (`Spec4`–`Spec5`), `gis_link`, `from_accounts`, `arb_indicator`,
  `overlap_flag`;
- `appraisal` — `year`, `date`, `date_raw`, `notice_date` (epoch-ms rendered in
  America/Chicago), `notice_date_raw`;
- `improvements` — `year_built`, `living_area`, `bedrooms`, `bathrooms`,
  `garage_capacity`, `pool`, `central_heat`, `central_air`, `structure_count`,
  `land_acres`, `land_sqft`, `ag_code`, `ag_acres`, `ag_value`;
- `valuation` — `land_value`, `improvement_value`, `total_value`,
  `appraised_value`;
- `deed` — `recording_date` (`YYYY-MM-DD` or `null`) from `Deed_Date`, plus
  `recording_date_raw`, `deed_book`/`deed_book_raw`,
  `deed_page`/`deed_page_raw`, `instrument_number`, `source_fields`, `note`;
- `identifiers[]` — `taxpin`, `pidn`, `tad_account_num`, `arcgis_objectid`;
- `facts[]` — answer-contract facts (`name`, `value`, `source_class`,
  `retrieved_at`, `match_confidence: 1`), no verdict or safety/lien-free claim
  and no owner identity;
- `provenance` — copied from the raw record (`source_id`, `source_version`,
  `native_id`, `source_url`, `source_dataset_id`, `retrieved_at`,
  `raw_sha256`, `licence_record_id`, `content_type`, `storage_location`,
  `promoted_at`) plus `coverage_limitation`.

## Licence and staging

The `OD_ParcelView` ArcGIS item metadata (read 2026-12-30) carries an
informational-use disclaimer:

> "This product is for informational purposes only and may not have been
> prepared for or be suitable for legal, engineering, or surveying purposes.
> It does not represent an on-the-ground survey and represents only the
> approximate relative location of property boundaries."

It is not an express commercial-use licence. TAD's public website
(`https://www.tad.org/`) returned HTTP 403 (Cloudflare) to automated requests
on 2026-12-30, so TAD's own terms page was not readable. The catalogue
therefore records `licence_status: "terms_not_read"`; no licence-register row
exists yet (#2167), so `licence_record_id` stays `null`.

Only a 3-row live API slice is committed as a fixture; no full snapshot is
staged under `/srv/warehouse` (`staged_status: "slice_staged"`,
`snapshot_note`). The slice hash, row count, query and excluded owner fields
are recorded in `catalogue.json`.

## Use and tests

```sh
node --test apps/recordseal/sources/us-tx-tarrant/tests/tarrant.test.mjs
# or, inside this directory:
npm test
```

```js
import {
  parseParcelRows,
  normaliseParcelRecord,
  parseAndNormaliseParcelRows,
  CATALOGUE_ENTRY,
} from "./apps/recordseal/sources/us-tx-tarrant/index.js";

const raw = parseParcelRows(arcgisResponse, {
  retrieved_at: "2026-12-30T14:17:35Z",
});
const records = raw.map(normaliseParcelRecord);
// or: const records = parseAndNormaliseParcelRows(fixture);
```
