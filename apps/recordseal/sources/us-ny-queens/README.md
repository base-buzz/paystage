# RecordSeal source module — Queens County, NY (ACRIS)

Row #2204. Parses NYC Open Data ACRIS real-property document rows for Queens
County (ACRIS borough code 4), joins the four linked datasets by `document_id`,
and emits the RecordSeal raw and normalised record shapes with provenance.

| Path | What |
|---|---|
| `catalogue-entry.json` | Catalogue row matching `apps/recordseal/catalog/catalogue.v1.schema.json` |
| `licence.json` | Licence reference id used by raw records; status `terms_not_read` |
| `src/parser.mjs` | Reads ACRIS JSON rows, selects Queens records, joins by `document_id`, hashes raw payloads |
| `src/normaliser.mjs` | Normalises deed facts, parcels/BBLs, parties, identifiers and provenance |
| `src/index.mjs` | Re-exports the parser and normaliser |
| `fixtures/queens-acris.json` | Real ACRIS sample rows fetched 2026-12-30 (4 Queens records + 1 Manhattan-only control) |
| `tests/source.test.mjs` | Fixture tests with `node:test` |

## ACRIS datasets

All four are Socrata resources on `data.cityofnewyork.us`, public and crawlable
without login, updated monthly, joined on `document_id`.

| Dataset | Socrata id | Used for |
|---|---|---|
| Real Property Master | `bnx9-e6tj` | borough, doc type, dates, amount, percent transferred, CRFN |
| Real Property Legals | `8h5j-fqxa` | borough, block, lot, unit, street, property type |
| Real Property Parties | `636b-3b5g` | party name, type code, address |
| Real Property Remarks | `9p4w-7npp` | free-text remarks |

Queens is borough `4`. A document is in scope when its master row has
`recorded_borough = 4` **or** any legal row has `borough = 4`; cross-borough
documents are kept whole so a Queens parcel is never detached from its deed.
The Manhattan-only control document is dropped.

## Shapes

Raw record (compatible with `recordseal.raw_records` / the resolve fixture):

```js
{
  id: "us-ny-queens-acris:2026102900914001",
  source_id: "us-ny-queens-acris",
  source_class: "property",
  source_version: "us-ny-queens-acris@2026-12-30",
  native_id: "2026102900914001",          // ACRIS document_id
  source_url: "https://data.cityofnewyork.us/resource/bnx9-e6tj.json",
  retrieved_at: "2026-12-30T00:00:00Z",
  raw_sha256: "<sha256 of canonical JSON of { master, legals, parties, remarks }>",
  licence_record_id: "us-ny-queens-acris-nyc-open-data-2026-12-30",
  payload: { master, legals, parties, remarks }
}
```

Normalised record:

```js
{
  record_id, native_id, source_id, source_class, source_version,
  jurisdiction: "US-NY-Queens",
  jurisdiction_name: "Queens County, New York",
  fips: "36081",
  record_type: "deed" | "mortgage" | "release" | "assignment" | "other" | "unknown",
  doc_type, document_id, crfn,
  document_date, recorded_date, modified_date, good_through_date, // YYYY-MM-DD or null
  document_amount, percent_transferred,
  recorded_borough, recorded_borough_name,
  parcels: [{ bbl: "4-10997-0009", bbl_compact: "4109970009", borough, block, lot, ... }],
  parties: [{ name, normalised_name, party_type, address, normalised_address }],
  remarks: [{ record_type, sequence_number, text }],
  identifiers: [
    { scheme: "acris_document_id", value: "..." },
    { scheme: "crfn", value: "..." },
    { scheme: "bbl", value: "4109970009" }
  ],
  provenance: {
    source_id, source_version, source_url, retrieved_at, raw_sha256,
    licence_record_id, dataset_ids,
    source_row_sha256: { master, legals: [], parties: [], remarks: [] }
  }
}
```

BBL is assembled as 1-digit borough + 5-digit block + 4-digit lot. Party type
codes are kept as ACRIS codes, not interpreted. `raw_sha256` is deterministic
under input row ordering; component arrays are sorted before hashing.

## Licence and staging status

The catalogue entry is `staged_status: "candidate_not_staged"` and
`licence_status: "terms_not_read"`: the NYC Open Data Terms of Use page
returned HTTP 403 to the lane fetch on 2026-12-30, and no full Queens snapshot
is staged. The fixture is a small real API sample, not a production load. Do
not promote records until the terms are captured and approved in the licence
register.

## Use and checks

```js
import { parseAcrisBundle, normaliseAcrisBundle } from "./src/index.mjs";

const parsed = parseAcrisBundle({ master, legals, parties, remarks }, {
  retrievedAt: "2026-12-30T00:00:00Z",
});
const records = normaliseAcrisBundle({ master, legals, parties, remarks });
```

```sh
node --test apps/recordseal/sources/us-ny-queens/tests/*.test.mjs
```
