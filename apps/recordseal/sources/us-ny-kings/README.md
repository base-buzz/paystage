# RecordSeal source module — Kings County, NY (Brooklyn)

Row #2203. Parses NYC Open Data ACRIS parcel + deed records for Kings County
(Brooklyn) into the RecordSeal record shape with provenance fields, and
normalises names, addresses, parcel identifiers and document fields.

- Jurisdiction: `US-NY-Kings` · county FIPS `36047` · ACRIS borough `3` · PLUTO `BK`
- Source id: `nyc-acris-kings`
- Datasets (Socrata API, no login):
  - ACRIS Real Property Master `bnx9-e6tj` (documents: deeds, mortgages, …)
  - ACRIS Real Property Legals `8h5j-fqxa` (borough/block/lot per document)
  - ACRIS Real Property Parties `636b-3b5g` (grantor/grantee names + addresses)
  - PLUTO `64uk-42ks` (parcel attributes)

## Files

| Path | What |
|---|---|
| `source.json` | Source definition: ids, jurisdiction, FIPS, dataset URLs, licence status |
| `normaliser.mjs` | Pure normalisers: party names, addresses, BBL/block/lot, dates, amounts, doc/party codes |
| `parser.mjs` | CSV/JSON parsing, record assembly, provenance hashes, Kings filtering |
| `index.mjs` | Re-exports |
| `extract.mjs` | CLI: print fixture records as JSONL (`--summary` for counts) |
| `catalogue.jsonl` | One catalogue row in `recordseal.catalogue` / `catalogue.v1.schema.json` shape |
| `fixtures/` | Real sample rows fetched 2026-12-30 + `manifest.json` with file SHA-256 and queries |
| `tests/kings.test.mjs` | Fixture + normaliser + catalogue tests (Node built-in runner, offline) |

## Record shape

Each parsed record is one JSON object; the provenance keys match the columns of
`recordseal.raw_records` (#2163) so a loader can map the fields directly:

```json
{
  "schema": "recordseal.record.v1",
  "source_id": "nyc-acris-kings",
  "source_class": "property",
  "jurisdiction": "US-NY-Kings",
  "source_version": "nyc-acris-kings@2026-12-30",
  "entity_type": "parcel | deed",
  "native_id": "3056720056 | 2026110200200001",
  "source_url": "https://data.cityofnewyork.us/d/...",
  "source_dataset_id": "bnx9-e6tj | 64uk-42ks",
  "retrieved_at": "2026-12-30T04:55:17Z",
  "raw_sha256": "<64 lowercase hex>",
  "licence_record_id": null,
  "content_type": "application/json",
  "storage_location": null,
  "payload": { "...": "raw source row(s), unchanged" },
  "normalised": { "...": "normalised fields" }
}
```

- **Parcel records** (`entity_type: "parcel"`) are one per PLUTO row with a
  Brooklyn BBL. `native_id` is the 10-digit BBL; `normalised` carries BBL parts,
  borough, address, owner name, zoning/land-use and assessment numbers.
- **Deed records** (`entity_type: "deed"`) are one per ACRIS Master document
  that has at least one Kings legal row. `native_id` is the ACRIS document id.
  `payload` is `{ master, legals, parties }` with the original rows; `normalised`
  carries the document header, all King parcel links (including condo unit),
  normalised parties (role `grantor`/`grantee`, canonical name, address) and
  `owners`.
- **Kings filter uses ACRIS Legals `borough = "3"`**, not Master
  `recorded_borough`: a document recorded in another borough can convey a
  Kings parcel, and a document recorded in Kings can convey property in the
  Bronx/Queens. Non-Kings rows are reported in `skipped` (reason
  `no-kings-legal-row`), never silently mixed in.
- `raw_sha256` is SHA-256 of the canonical JSON (object keys sorted) of the raw
  source row (`parcel`) or raw `{ master, legals, parties }` bundle (`deed`).
  This is deterministic for JSON or CSV input and verifiable from `payload`.
- `licence_record_id` is `null` until a licence-check register row exists for
  this source; the catalogue entry records `licence_status: "terms_not_read"`.

## Normalisation

`normalisePartyName`: uppercases and collapses whitespace; reverses
`LAST, FIRST MIDDLE` person names to `FIRST MIDDLE LAST`; detects organisation
and trust suffixes; emits a lowercase alphanumeric `normalised_name`.
`normaliseAddress`: formats and lowercases street/city/state/ZIP, expands
standard street suffixes (`STREET`→`st`, `AVENUE`→`ave`, …) and returns a
5-digit ZIP. `normaliseBblParts` / `normaliseBbl`: 10-digit NYC BBL
(borough + 5-digit block + 4-digit lot). `normaliseDate`: ISO `YYYY-MM-DD`.
`normaliseAmount`: non-negative USD number rounded to cents. `normaliseDocType`
and `normalisePartyType` map ACRIS codes with the raw code kept.

## Usage and tests

```sh
node --test apps/recordseal/sources/us-ny-kings/tests/kings.test.mjs
node apps/recordseal/sources/us-ny-kings/extract.mjs --summary
```

From a loader:

```js
import { parseKingsCounty } from "./apps/recordseal/sources/us-ny-kings/index.mjs";

const { records, skipped, summary } = parseKingsCounty({
  master: masterRows,   // array, JSON text, or CSV text
  legals: legalRows,
  parties: partyRows,
  pluto: plutoRows,
});
```

## Licence / coverage caveats

- NYC Open Data Terms of Use apply (`https://opendata.cityofnewyork.us/terms-conditions/`).
  Socrata metadata for the four datasets has no `license` field (null) and the
  terms page returned a redirect/403 from the build environment on 2026-12-30,
  so `licence_status` is `terms_not_read`; no licence record is approved.
- Attribution recorded in dataset metadata: Department of Finance (DOF) for
  ACRIS, Department of City Planning (DCP) for PLUTO.
- Fixtures are real rows, not a staged snapshot (`staged_status:
  "candidate_not_staged"`). Row counts on 2026-12-30: ACRIS Legals borough 3
  = 7,508,323; ACRIS Master `recorded_borough='3'` = 4,338,229; PLUTO `BK` =
  276,050.
- ACRIS updates monthly, PLUTO quarterly (Socrata metadata). Catalogue
  `update_frequency` records the monthly ACRIS cadence.
