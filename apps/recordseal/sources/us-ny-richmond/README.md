# RecordSeal source module — Richmond County, NY (Staten Island)

Row #2206. Parses NYC Open Data ACRIS parcel + deed/document records for
Richmond County (Staten Island) into the RecordSeal record shape with
provenance fields, and normalises names, addresses, parcel identifiers and
document fields.

- Jurisdiction: `US-NY-Richmond` · county FIPS `36085` · ACRIS borough `5` · PLUTO `SI`
- Source id: `nyc-acris-richmond`
- Datasets (Socrata API, no login):
  - ACRIS Real Property Master `bnx9-e6tj` (documents: deeds, mortgages, RPTT, …)
  - ACRIS Real Property Legals `8h5j-fqxa` (borough/block/lot per document)
  - ACRIS Real Property Parties `636b-3b5g` (grantor/grantee names + addresses)
  - PLUTO `64uk-42ks` (parcel attributes)

## Files

| Path | What |
|---|---|
| `source.json` | Source definition: ids, jurisdiction, FIPS, dataset URLs, licence status |
| `normaliser.mjs` | Pure normalisers: party names, addresses, BBL/block/lot, dates, amounts, doc/party codes |
| `parser.mjs` | CSV/JSON parsing, record assembly, provenance hashes, Richmond filtering |
| `index.mjs` | Re-exports |
| `extract.mjs` | CLI: print fixture records as JSONL (`--summary` for counts) |
| `catalogue.jsonl` | One catalogue row in `recordseal.catalogue` / `catalogue.v1.schema.json` shape |
| `fixtures/` | Real sample rows fetched 2026-12-30 + `manifest.json` with file SHA-256 and queries |
| `tests/richmond.test.mjs` | Fixture + normaliser + catalogue tests (Node built-in runner, offline) |

## Record shape

Each parsed record is one JSON object; the provenance keys match the columns of
`recordseal.raw_records` (#2163) so a loader can map the fields directly:

```json
{
  "schema": "recordseal.record.v1",
  "source_id": "nyc-acris-richmond",
  "source_class": "property",
  "jurisdiction": "US-NY-Richmond",
  "source_version": "nyc-acris-richmond@2026-12-30",
  "entity_type": "parcel | deed",
  "native_id": "5005250020 | 2026112300079001",
  "source_url": "https://data.cityofnewyork.us/d/...",
  "source_dataset_id": "bnx9-e6tj | 64uk-42ks",
  "retrieved_at": "2026-12-30T06:41:59Z",
  "raw_sha256": "<64 lowercase hex>",
  "licence_record_id": null,
  "content_type": "application/json",
  "storage_location": null,
  "payload": { "...": "raw source row(s), unchanged" },
  "normalised": { "...": "normalised fields" }
}
```

- **Parcel records** (`entity_type: "parcel"`) are one per PLUTO row with a
  Staten Island BBL (`borough`/`borocode` 5 or `SI`). `native_id` is the
  10-digit BBL; `normalised` carries BBL parts, borough, address, owner name,
  zoning/land-use and assessment numbers.
- **Deed/document records** (`entity_type: "deed"`) are one per ACRIS Master
  document that has at least one Richmond legal row. `native_id` is the ACRIS
  document id. `payload` is `{ master, legals, parties }` with the original
  rows; `normalised` carries the document header (including the raw ACRIS
  `doc_type_code` and label), all Richmond parcel links, all legal parcels
  (`all_parcels`), normalised parties (role `grantor`/`grantee`, canonical
  name, address) and `owners`.
- **Richmond filter uses ACRIS Legals `borough = "5"`**, not Master
  `recorded_borough`: ACRIS Real Property Master has **zero rows with
  `recorded_borough = "5"`** (count on 2026-12-30: `0`; the field only takes
  values 1-4). Staten Island legal rows in the fetched sample attach to master
  rows recorded under boroughs 1, 2 and 3. Non-Richmond rows are reported in
  `skipped` (`outside-richmond` for PLUTO parcels, `no-richmond-legal-row` /
  `no-legal-rows` for documents), never silently mixed in.
- `raw_sha256` is SHA-256 of the canonical JSON (object keys sorted) of the raw
  source row (`parcel`) or raw `{ master, legals, parties }` bundle (`deed`).
  This is deterministic for JSON or CSV input and verifiable from `payload`.
- `licence_record_id` is `null` until a licence-check register row exists for
  this source; the catalogue entry records `licence_status: "terms_not_read"`.

## Data finding — ACRIS Richmond document types

The fixture is real data fetched 2026-12-30. In the rows sampled for Richmond
legal parcels:

- ACRIS Master has no `recorded_borough = "5"` rows at all; Richmond legal
  rows (borough 5) point at master rows recorded in boroughs 1-3.
- The master `doc_type` attached to Richmond legal rows in the fixture is
  `RPTT` / `RPTT&RET` (real-property transfer-tax returns carrying the
  transfer amount, date, parties and parcel links for Staten Island transfers),
  plus one legacy `MTGE` (2003 mortgage). No Master `DEED` row was found with a
  borough-5 legal row in 2,207 sampled Richmond legal documents across 2000-2026.
  The module therefore keeps all ACRIS document types and preserves the exact
  `doc_type_code`/`doc_type` rather than mislabelling an RPTT as a deed.

## Normalisation

`normalisePartyName`: uppercases and collapses whitespace; reverses
`LAST, FIRST MIDDLE` person names to `FIRST MIDDLE LAST`; detects organisation
and trust suffixes; emits a lowercase alphanumeric `normalised_name`.
`normaliseAddress`: formats and lowercases street/city/state/ZIP, expands
standard street suffixes (`STREET`→`st`, `AVENUE`→`ave`, …) and returns a
5-digit ZIP. `normaliseBblParts` / `normaliseBbl`: 10-digit NYC BBL
(borough + 5-digit block + 4-digit lot). `normaliseDate`: ISO `YYYY-MM-DD`.
`normaliseAmount`: non-negative USD number rounded to cents. `normaliseDocType`
and `normalisePartyType` map ACRIS codes with the raw code kept
(`RPTT`→`rptt`, `RPTT&RET`→`rptt_and_return`, `MTGE`→`mortgage`,
`DEED`→`deed`, …). Legal street numbers `N/A` are treated as absent so
`N/A PAGE AVENUE` normalises to `PAGE AVENUE`.

## Usage and tests

```sh
node --test apps/recordseal/sources/us-ny-richmond/tests/richmond.test.mjs
node apps/recordseal/sources/us-ny-richmond/extract.mjs --summary
```

From a loader:

```js
import { parseRichmondCounty } from "./apps/recordseal/sources/us-ny-richmond/index.mjs";

const { records, skipped, summary } = parseRichmondCounty({
  master: masterRows,   // array, JSON text, or CSV text
  legals: legalRows,
  parties: partyRows,
  pluto: plutoRows,
});
```

## Licence / coverage caveats

- NYC Open Data Terms of Use apply
  (`https://opendata.cityofnewyork.us/terms-conditions/`, redirected to
  `https://www.nyc.gov/opendata` and returned HTTP 403 from the build
  environment on 2026-12-30). Socrata metadata for the four datasets has no
  `license` field (null), so `licence_status` is `terms_not_read`; no licence
  record is approved.
- Attribution recorded in dataset metadata: Department of Finance (DOF) for
  ACRIS, Department of City Planning (DCP) for PLUTO.
- Fixtures are real rows, not a staged snapshot (`staged_status:
  "candidate_not_staged"`). Row counts on 2026-12-30: ACRIS Legals borough 5
  = 211,227; ACRIS Master `recorded_borough='5'` = 0; PLUTO `SI` = 125,884.
- ACRIS updates monthly, PLUTO quarterly (Socrata metadata). Catalogue
  `update_frequency` records the monthly ACRIS cadence.
