# RecordSeal source module — Broward County, FL (Broward Property Appraiser parcel + clerk)

Row #2215. Parses the Broward County Property Appraiser parcel tax roll
published through Broward County's public ArcGIS Online organisation, keeps
each parcel's BCPA owner, situs address, legal description, valuation,
building characteristics and up to five recorded sale/deed entries (with
Clerk Official Records book/page references), and emits the RecordSeal raw and
normalised record shapes with provenance.

| Path | What |
|---|---|
| `catalogue-entry.json` | Catalogue row matching `apps/recordseal/catalog/catalogue.v1.schema.json` |
| `licence.json` | Licence reference id used by raw records; status `terms_not_read` |
| `src/parser.mjs` | Reads ArcGIS FeatureSet JSON (or attribute rows), keys by BCPA FOLIO, hashes raw payloads |
| `src/normaliser.mjs` | Normalises parcel, owner, situs address, legal, valuations, building, sales/deeds, identifiers and provenance |
| `src/index.mjs` | Re-exports the parser and normaliser |
| `fixtures/broward-parcels.json` | Real parcel rows fetched 2026-12-30 (6 parcels: 5 with sales, 1 with none) |
| `tests/source.test.mjs` | Fixture tests with `node:test` |

## Source

The layer is `QAlertBCPA_Parcel_TaxRoll` layer 3 in the BCPA/bcGIS ArcGIS
Feature Service (`services.arcgis.com/JMAJrTsHNLrSsWf5`), item
`21bf4b9fd62f45d6a8df52bbaa1815f3`, maintained by the BCPA GIS Team and public
(`access: public`). It is queryable without login; `returnCountOnly=true`
reported 781,388 parcel rows on 2026-12-30, and the item was last modified
2026-08-04.

The Broward Clerk's Official Records search (`officialrecords.broward.org`)
returned a Cloudflare challenge HTTP 403 to the lane fetch and is **not**
fetched by this module. The deed linkage comes from the tax roll's own sale
columns: `SALE_DATE_n`, `DEED_TYPE_n`, `STAMP_AMOUNT_n`, `BOOK_n`, `PAGE_n`
(and `SALE_VERn`, `SALEn_QUAL_CODE`, `SALEn_CIN`), where `BOOK_n`/`PAGE_n` are
the Clerk Official Records book/page of the recorded instrument. BCPA stores
`0` for "no book/page recorded"; the normaliser maps that to `null`.

## Shapes

Raw record (compatible with `recordseal.raw_records`):

```js
{
  id: "us-fl-broward-bcpa:474132021470",
  source_id: "us-fl-broward-bcpa",
  source_class: "property",
  source_version: "us-fl-broward-bcpa@2026-12-30",
  native_id: "474132021470",            // BCPA FOLIO
  source_url: "https://services.arcgis.com/.../QAlertBCPA_Parcel_TaxRoll/FeatureServer/3",
  retrieved_at: "2026-12-30T18:40:00Z",
  raw_sha256: "<sha256 of canonical JSON of { parcel: <attributes> }>",
  licence_record_id: "us-fl-broward-bcpa-arcgis-2026-12-30",
  payload: { parcel: { FOLIO, NAME_LINE_1, ..., SALE_DATE_1, BOOK_1, PAGE_1, ... } }
}
```

Normalised record:

```js
{
  record_id, native_id, source_id, source_class, source_version,
  jurisdiction: "US-FL-Broward",
  jurisdiction_name: "Broward County, Florida",
  fips: "12011",
  record_type: "deed" | "other" | "unknown", // from the latest recorded sale's deed type
  folio, parcel_no, folio_number, global_id, parcel_type,
  use: { code, type, market_area, millage_code, comb_split },
  owner: {
    name_lines, name, normalised_name,
    mailing_address: { line1, line2, city, state, zip, zip4 },
    normalised_address
  },
  situs_address: {
    street_number, street_number_end, direction, post_direction,
    street_name, street_type, unit, city_code, zip, normalised
  },
  legal_description: { lines: ["..."], text },
  valuations: {
    just_land_value, just_building_value, just_other_value, just_value
  },
  building: {
    year_built, total_sq_footage, adjusted_sq_footage, units,
    use_code, class, quality
  },
  sales: [{
    sequence, sale_date, deed_type, record_type, stamp_amount,
    book, page, clerk_reference, verification, qualification_code, cin
  }],
  latest_sale: {...} | null,
  clerk_references: [{ sequence, sale_date, deed_type, book, page, reference }],
  bcpa_record_url,
  identifiers: [
    { scheme: "bcpa_folio", value: "..." },
    { scheme: "bcpa_parcel_no", value: "..." },
    { scheme: "bcpa_global_id", value: "..." },
    { scheme: "clerk_book_page", value: "45898/1136" }
  ],
  provenance: {
    source_id, source_version, source_url, retrieved_at, raw_sha256,
    licence_record_id, dataset_id, layer_id, source_row_sha256
  }
}
```

`record_type` maps only the common warranty/special-warranty/quitclaim/tax
deed codes (`WD`, `SWD`, `QCD`, `TD`) to `"deed"`; every other BCPA code
(`SW*`, `QC*`, `DRR`, `ACD`, `EAS`, ...) is kept raw in `deed_type` and
classified `"other"`, and a parcel with no recorded sale is `"unknown"`.
BCPA date columns are epoch milliseconds and are read in UTC as `YYYY-MM-DD`.
`raw_sha256` is deterministic under input row ordering (records are keyed and
sorted by FOLIO).

## Licence and staging status

The catalogue entry is `staged_status: "candidate_not_staged"` and
`licence_status: "terms_not_read"`: the ArcGIS item says `licenseInfo` None
and no readable terms page was captured (`www.bcpa.net` refused connections;
`officialrecords.broward.org` returned a Cloudflare challenge HTTP 403 to the
2026-12-30 lane fetch). No full Broward snapshot is staged; the fixture is a
six-parcel real API sample, not a production load. Do not promote records
until the Broward County/BCPA terms are captured and approved in the licence
register.

## Use and checks

```js
import { parseBrowardParcels, normaliseBrowardBundle } from "./src/index.mjs";

const parsed = parseBrowardParcels(featureSetJson, {
  retrievedAt: "2026-12-30T18:40:00Z",
});
const records = normaliseBrowardBundle(featureSetJson);
```

```sh
node --test apps/recordseal/sources/us-fl-broward/tests/*.test.mjs
```
