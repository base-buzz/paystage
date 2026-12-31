# RecordSeal source module — Cook County, IL

Row #2210. Parses Cook County parcel/assessment and Recorder of Deeds bulk
rows into the RecordSeal raw and normalised record shapes with provenance
fields, exposes a normaliser for PINs, situs addresses, assessed values and
recorded-document fields, and ships a `catalogue.v1` entry plus an offline
fixture test.

- Jurisdiction: Cook County, Illinois · county FIPS `17031`
- Source id: `us-il-cook-assessor-parcel-recorder`
- Source class / category: `property`
- Assessor: **Cook County Assessor - Assessed Values** (Socrata `uzyt-m557`),
  with optional situs address from **Assessor - Parcel Addresses**
  (`3723-97qp`, owner/mailing fields never emitted)
- Recorder: **Cook County Recorder - Foreclosures, Mortgages, and Quit Claim
  Deeds - 2013 through March 27, 2015** (Socrata `4f2q-h3b7`)

## Sources and coverage

| Component | Dataset | Status | What it gives |
|---|---|---|---|
| Cook County Assessor - Assessed Values | `uzyt-m557` (Socrata, datacatalog.cookcountyil.gov) | public API + staged full CSV, no login | 14-digit PIN, tax year, property class, township code/name, neighborhood, and mailed / certified / Board of Review assessed building, land, total and home-improvement-exemption values (1999-present; 50,671,458 rows; Socrata metadata says data change frequency Bi-weekly) |
| Cook County Assessor - Parcel Addresses | `3723-97qp` | public API, no login | situs property address (`prop_address_*`) plus owner and mailing name/address fields (`mail_address_*`, `owner_address_*`) — the latter are **never emitted**; the fixture omits them and the parser strips them |
| Cook County Recorder - Foreclosures, Mortgages, and Quit Claim Deeds 2013-2015 | `4f2q-h3b7` | public API, no login; Socrata metadata license `Public Domain` | 511,173 rows covering 2013-01-01 through 2015-03-27: PIN (dashed), document number, document type, recording date, execution date, consideration amount, street/city/state/zip and coordinates. No grantor/grantee names or instrument text. Historical only — no current full-county recorder bulk feed is published on the portal (2011/2012 quit claim deed and mortgage extracts also exist as separate datasets). |

A full Assessed Values CSV snapshot (7,387,940,346 bytes, 50,671,458 rows,
sha256 `251610b327fba6132a2c5401b9c3aeeabffaf27d75f7edd3d40b91bacef14cc3`)
is staged at `/srv/warehouse/datasets/batch1/raw/cook-assessor-assessed-values/rows.csv`.
No full snapshot is committed in this repository.

Every normalised record carries the recorder coverage limitation in
`coverage_limitation` and `provenance.coverage_limitation`: recorder bulk is
historical (2013-2015), has no grantor/grantee or instrument text, and is not
a current feed.

## Files

| Path | What |
|---|---|
| `source.js` | Source ids, jurisdiction/FIPS, dataset URLs, terms quotes, recorder coverage limitation |
| `parse.js` | Socrata rows -> RecordSeal raw record, canonical payload hash, owner/mailing field stripping |
| `normalise.js` | Pure normalisers + raw record -> canonical parcel/deed record, facts, identifiers, provenance |
| `index.js` | Public re-exports and `parseAndNormaliseBundle` |
| `catalogue.js` / `catalogue.json` | Catalogue entry in `catalogue.v1` row shape (row #2182) |
| `fixtures/cook-assessor-recorder-2026-12-30-slice.json` | Real 10-row slice fetched 2026-12-30T14:19:47Z: 3 Assessed Values rows (year 2026), 3 Parcel Addresses rows with owner/mailing fields omitted, 4 Recorder rows for the same 3 PINs |
| `tests/cook.test.mjs` | Offline fixture, normaliser, provenance, privacy and catalogue tests |

## Record shape

Raw record (compatible with `recordseal.raw_records`):

```json
{
  "schema": "recordseal.record.v1",
  "id": "us-il-cook-assessor-parcel-recorder:assessor:10362210330000:2026",
  "source_id": "us-il-cook-assessor-parcel-recorder",
  "source_class": "property",
  "source_version": "us-il-cook-assessor-parcel-recorder@2026-12-30",
  "jurisdiction": "US-IL-17031",
  "entity_type": "parcel",
  "native_id": "10362210330000:2026",
  "source_url": "https://datacatalog.cookcountyil.gov/resource/uzyt-m557.json?pin=10362210330000&year=2026",
  "source_dataset_id": "uzyt-m557",
  "retrieved_at": "2026-12-30T14:19:47Z",
  "raw_sha256": "<64 lowercase hex of canonical JSON of payload>",
  "licence_record_id": null,
  "content_type": "application/json",
  "storage_location": null,
  "payload": { "...raw Socrata row, owner/mailing fields stripped for address rows..." },
  "promoted_at": null
}
```

`raw_sha256` is SHA-256 of the key-sorted canonical JSON of `payload`.
`licence_record_id` is `null` until a `recordseal_license_checks` row exists
(#2167); staging is allowed, promotion is not.

`normaliseRecords(rawRecords)` returns canonical records:

- **parcel** (from Assessed Values, with situs address merged from a matching
  Parcel Addresses row for the same PIN + year) — `parcel` with `pin`
  (14 digits), `pin_formatted` (`XX-XX-XXX-XXX-XXXX`), `pin10`, `year`,
  `tax_year`, `property_class`, `township_code`, `township_name`, `nbhd`,
  `row_id`, `property_location`, structured `situs` (`line1`, `city`, `state`,
  `zip5`, `zip`, `formatted`) and `assessed` (`mailed`, `certified`, `board`,
  each with `building`, `land`, `total`, `home_improvement_exemption`);
- **deed** (from Recorder bulk) — `deed` with `document_number`,
  `document_type`, `recorded_date` (`YYYY-MM-DD`), `recorded_date_raw`,
  `execution_date`, `execution_date_raw`, `consideration_amount`, `pin`,
  `pin_formatted`, structured `property_address`, `location` (lat/lon),
  `source_fields` and `note`; `parcel` carries the PIN;
- `identifiers[]` — `pin`/`pin10` for parcels, `document_number`/`pin` for deeds;
- `facts[]` — answer-contract facts (`name`, `value`, `source_class`,
  `retrieved_at`, `match_confidence: 1`), no verdict and no owner/mailing data;
- `provenance` — copied from the raw record plus `coverage_limitation` (and
  `address_provenance` when a situs address was merged).

## Licence and staging

Cook County Terms and Conditions of Use (read 2026-12-30) disclaim liability
and accuracy warranties and provide the data "AS IS"; they do not state an
express commercial-use licence. The Assessor datasets have no Socrata
`license` field; the Recorder bulk datasets carry Socrata metadata license
`Public Domain`. The catalogue records `licence_status: "staged_flagged_review"`
and `staged_status: "slice_staged"`. No licence-register row exists yet
(#2167).

## Use and tests

```sh
node --test apps/recordseal/sources/us-il-cook/tests/cook.test.mjs
# or, inside this directory:
npm test
```

```js
import {
  parseBundle,
  normaliseRecords,
  parseAndNormaliseBundle,
  CATALOGUE_ENTRY,
} from "./apps/recordseal/sources/us-il-cook/index.js";

const raw = parseBundle(fixture, { retrieved_at: "2026-12-30T14:19:47Z" });
const records = normaliseRecords(raw);
// or: const records = parseAndNormaliseBundle(fixture);
```
