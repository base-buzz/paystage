# RecordSeal source module — Bronx County, NY (The Bronx), ACRIS

Row #2205. Parses NYC Open Data ACRIS real-property parcel + deed records for
the Bronx (ACRIS borough code `2`, county FIPS `36005`) into the RecordSeal raw
record shape, normalises them into canonical parcel/deed records with
provenance and answer-contract facts, and carries a catalogue entry.

## Datasets

| Key | Socrata id | What |
|---|---|---|
| `master` | `bnx9-e6tj` | ACRIS - Real Property Master: document id, CRFN, doc type, dates, amount, recorded borough |
| `legals` | `8h5j-fqxa` | ACRIS - Real Property Legals: borough, block, lot, easement/air-rights flags, property type, address |
| `parties` | `636b-3b5g` | ACRIS - Real Property Parties: party type (`1` grantor, `2` grantee), name, address |
| `remarks` | `9p4w-7npp` | ACRIS - Real Property Remarks (optional) |

All four are public Socrata resources on `data.cityofnewyork.us`, no login.
The Socrata metadata for `bnx9-e6tj` records `Update Frequency: Monthly` and
`Agency: Department of Finance (DOF)`; it has no `license` field. The master
`recorded_borough` is where the document was recorded; the legals `borough` is
where the property is. The module filters on the **property** borough, so a
Manhattan-recorded deed for a Bronx parcel is included (kept whole, original
`recorded_borough` preserved) and a Manhattan-only document is skipped.

## Files

| Path | What |
|---|---|
| `source.js` | Source id, jurisdiction, dataset URLs, borough/party code maps |
| `parse.js` | ACRIS rows -> RecordSeal raw record shape with provenance |
| `normalise.js` | Raw record -> canonical parcel/deed record, facts, identifiers, provenance |
| `catalogue.js` / `catalogue.json` | Catalogue entry matching the `catalogue.v1` row shape (row #2182) |
| `fixtures/acris-bronx-deeds-2026-12-30.json` | Real 6-document ACRIS slice fetched 2026-12-30T06:40:26Z |
| `tests/acris.test.mjs` | Offline fixture tests |

## Record shape

`parseAcrisBundle(fixture)` groups rows by `document_id` and returns one raw
record per ACRIS document:

```json
{
  "id": "us-ny-bronx-acris:2026112000792001",
  "source_id": "us-ny-bronx-acris",
  "source_class": "property",
  "source_version": "us-ny-bronx-acris@2026-12-30",
  "native_id": "2026112000792001",
  "source_url": "https://data.cityofnewyork.us/resource/bnx9-e6tj.json?document_id=2026112000792001",
  "retrieved_at": "2026-12-30T06:40:26Z",
  "raw_sha256": "<sha256 of canonical JSON payload>",
  "licence_record_id": null,
  "content_type": "application/json",
  "storage_location": null,
  "payload": { "master": {}, "legals": [], "parties": [], "remarks": [] },
  "promoted_at": null
}
```

`raw_sha256` is the SHA-256 of the key-sorted canonical JSON of `payload`, so
the same source rows always hash to the same value. `licence_record_id` is
`null` until a `recordseal_license_checks` row exists for ACRIS: staging is
allowed, promotion is not (`recordseal.raw_records` requires a licence record
before `promoted_at` may be set).

`normaliseAcrisRecord(raw)` returns:

- `document` — `document_id`, `crfn`, `doc_type`, `document_date` (`YYYY-MM-DD`),
  `recorded_datetime` / `modified_date` (UTC ISO), `document_amount` (number or
  null), `percent_transferred`, `recorded_borough`, reel fields;
- `parcels[]` and `parcel` (first) — `borough_code`, `borough`, `county`,
  `county_fips`, `block`, `lot`, `bbl` (1-digit borough + 5-digit block +
  4-digit lot), easement/air-rights flags, `property_type`, normalised address;
- `parties[]` — `party_type`, `role` (`grantor`/`grantee`), `name`,
  `normalised_name`, normalised address;
- `facts[]` — answer-contract facts (`name`, `value`, `source_class`,
  `retrieved_at`, `match_confidence: 1`), no verdict;
- `identifiers[]` — `acris_document_id`, `acris_crfn`, `bbl`;
- `provenance` — copied from the raw record (`source_id`, `source_version`,
  `native_id`, `source_url`, `retrieved_at`, `raw_sha256`,
  `licence_record_id`, `content_type`, `storage_location`).

## Fixture and licence status

The fixture is a real slice fetched 2026-12-30T06:40:26Z from the Socrata
resource API: 6 master rows, 10 legal rows, 23 party rows, 0 remark rows.
Three are `DEED` documents recorded in the Bronx; one `DEED` and one `AGMT`
were recorded in Manhattan but carry Bronx legal parcels (kept by the property
borough filter); one `DEED` is Manhattan-only and is skipped (still parseable
with `{ borough: null }`).

Licence is **not reviewed**: the NYC Open Data terms page redirected to
`https://www.nyc.gov/opendata` and returned HTTP 403 from this environment on
2026-12-30, and the ACRIS Socrata metadata has no `license` field (attribution:
Department of Finance (DOF)). The catalogue entry therefore records
`licence_status: "terms_not_read"` and `staged_status: "slice_staged"`. No full
snapshot is staged.

## Run

```sh
cd apps/recordseal/sources/us-ny-bronx
npm test
# or from the repo root:
node --test apps/recordseal/sources/us-ny-bronx/tests/*.test.mjs
```
