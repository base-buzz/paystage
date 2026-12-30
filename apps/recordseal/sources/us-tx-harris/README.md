# RecordSeal source module — Harris County, TX

Row #2211. Parses Harris County parcel and deed sources into the RecordSeal raw
and normalised record shapes with provenance fields, exposes a normaliser, and
ships a `catalogue.v1` entry plus an offline fixture test.

- Jurisdiction: Harris County, Texas · county FIPS `48201` · timezone `America/Chicago`
- Parcel source id: `us-tx-harris-hcad-parcel` (Harris Central Appraisal District)
- Deed source id: `us-tx-harris-clerk-deed` (Harris County Clerk real property index)
- Source class / category: `property`

## Sources

| Component | Status | What it gives |
|---|---|---|
| Harris Central Appraisal District (HCAD) Public Data — 2026 Real Property `Real_acct_owner.zip` (`download.hcad.org/data/CAMA/2026/`) | public zip, no login | `real_acct.txt` (1,626,862 rows), `owners.txt` (1,912,290), `deeds.txt` (2,559,974), `parcel_tieback.txt` (288,667), `permits.txt`, `real_neighborhood_code.txt`; account, situs address, legal description, state class, areas/acreage, values, dates, deed linkage |
| HCAD public ArcGIS `public/public_base_s/MapServer` layer 14 "Parcel" | public MapServer, no login | parcel geometry cross-reference (`HCAD_NUM`, `LOWPARCELID`, `SiteNumber`, `StatedArea`, `Acreage`, `Stacked`); `maxRecordCount` 2000 |
| Harris County Clerk Real Property Search (`cclerk.hctx.net/applications/websearch/RP.aspx`) | public ASP.NET form, no login; **no public bulk feed** | file number (`RP-YYYY-NNNNNN`), file date, instrument type (`DEED`, `W/D`, `D/T`, `P/A`, `NOTICE`, `REL`, `ASSGN`, ...), vol/page, pages, film code, grantor/grantee/trustee names, legal description (subdivision, section, lot, block, unit, abstract, outlot, tract, reserve, comment) |

HCAD's 2026 certification flag is `Y` (last updated December 27, 2026) and the
2026 zip was downloaded 2026-12-30 (212,637,612 bytes, SHA-256
`16aa14d6233b071feed39633088f1aa3e8087c31c208c0d91ed2326c20a607f4`). The zip
was fetched to `/tmp` only; no full snapshot is staged under `/srv/warehouse`.

### Deed coverage

HCAD's `deeds.txt` links an account to a **date of sale**, `clerk_yr`,
`clerk_id` (the County Clerk file number) and `deed_id` — no grantor/grantee or
instrument label. The Harris County Clerk's online real property search returns
the instrument rows themselves, but there is no public bulk feed. The Clerk's
real property page (read 2026-12-30) says:

> "Bulk Data Sales For bulk data sales or to inquire about FTP access, contact
> the Data Sales desk at datasales@cco.hctx.net or call 713-274-6390."

and warns:

> "In accordance with state law, information has been redacted from certain
> instruments in the database and the online database does not constitute the
> official repository of real property records and may not reflect the complete
> or unaltered contents of those records as maintained in the official real
> property records."

Images are available from 11/1/1960; page images are not fetched or OCR'd by
this module. Every normalised record carries that limitation in
`coverage_limitation` and `provenance.coverage_limitation`.

## Files

| Path | What |
|---|---|
| `source.js` | Source ids, jurisdiction/FIPS, HCAD zip/dataset facts, GIS layer URL, Clerk quotes and limitation, licence quotes |
| `parse.js` | HCAD TSV rows / account bundles and Clerk search HTML -> RecordSeal raw records, canonical payload hash |
| `normalise.js` | Pure helpers + raw HCAD record -> canonical parcel/valuation/deed record and raw Clerk record -> canonical deed record, facts, identifiers, provenance |
| `index.js` | Public re-exports |
| `catalogue.js` / `catalogue.json` | Catalogue entry in `catalogue.v1` row shape (row #2182) |
| `fixtures/harris-hcad-clerk-2026-12-30-slice.json` | Real slice: 3 HCAD accounts with owners/deeds rows + 3 Clerk DEED result rows (HTML) fetched 2026-12-30 |
| `tests/harris.test.mjs` | Offline fixture, normaliser, provenance, error and catalogue tests |

## Record shape

Raw record (HCAD parcel):

```json
{
  "schema": "recordseal.record.v1",
  "id": "us-tx-harris-hcad-parcel:0010020000001",
  "source_id": "us-tx-harris-hcad-parcel",
  "source_class": "property",
  "source_version": "us-tx-harris-hcad-parcel@2026-12-30",
  "jurisdiction": "US-TX-48201",
  "entity_type": "parcel",
  "native_id": "0010020000001",
  "source_url": "https://download.hcad.org/data/CAMA/2026/Real_acct_owner.zip",
  "source_dataset_id": "hcad-cama-real_acct_owner",
  "retrieved_at": "2026-12-30T14:16:30Z",
  "raw_sha256": "<sha256 of canonical JSON payload>",
  "licence_record_id": null,
  "content_type": "application/json",
  "storage_location": null,
  "payload": { "real_acct": {}, "owners": [], "deeds": [] },
  "promoted_at": null
}
```

Raw record (Clerk deed):

```json
{
  "schema": "recordseal.record.v1",
  "id": "us-tx-harris-clerk-deed:RP-2026-477789",
  "source_id": "us-tx-harris-clerk-deed",
  "source_class": "property",
  "source_version": "us-tx-harris-clerk-deed@2026-12-30",
  "jurisdiction": "US-TX-48201",
  "entity_type": "deed",
  "native_id": "RP-2026-477789",
  "source_url": "https://www.cclerk.hctx.net/applications/websearch/RP.aspx?file_number=RP-2026-477789",
  "source_dataset_id": "harris-clerk-rp-search",
  "retrieved_at": "2026-12-30T14:09:00Z",
  "raw_sha256": "<sha256 of canonical JSON payload>",
  "licence_record_id": null,
  "content_type": "application/json",
  "storage_location": null,
  "payload": { "file_number": "...", "file_date": "...", "instrument_type": "DEED", "parties": [], "legal": {} },
  "promoted_at": null
}
```

`raw_sha256` is the SHA-256 of the key-sorted canonical JSON of `payload`.
`licence_record_id` is `null` until a `recordseal_license_checks` row exists
(#2167): staging is allowed, promotion is not.

`normaliseHcadRecord(raw)` returns:

- `parcel` — `account` (13 digits), `account_formatted` (`000-000-000-0000`),
  `tax_year`, situs address/city/state/zip, `legal_description` and
  `legal_lines`, `state_class`, school district, map facet, key map,
  neighbourhood/market-area codes and descriptions, `acreage`, land/building
  area sqft, `year_improved`, taxing `jurisdictions[]`;
- `owners[]` — `line_number`, `name`, `normalised_name`, `aka`, `percent_owned`
  (owner mailing addresses are in the raw payload but are **not** normalised);
- `valuation` — 2026 and prior-year land/improvement/extra-feature/ag values,
  `assessed_value`, `total_appraised_value`, `total_market_value`, new
  construction, RCN, value status, notice/certified dates;
- `dates` — notice, certified, revision (date + by), new-owner and split dates;
- `deed` — `latest` (latest by date of sale) and `history[]` of HCAD deed
  linkage rows (`deed_id`, `date_of_sale`, `clerk_year`,
  `clerk_file_number`);
- `identifiers[]` — `hcad_account`, `hcad_account_formatted`,
  `harris_clerk_file_number`;
- `facts[]` — answer-contract facts (`name`, `value`, `source_class`,
  `retrieved_at`, `match_confidence: 1`), no verdict;
- `provenance` — copied from the raw record plus `coverage_limitation`.

`normaliseClerkRecord(raw)` returns:

- `document` — `file_number`, `file_date` (`YYYY-MM-DD`) + raw, `instrument_type`,
  `volume`, `page`, `pages`, `film_code`;
- `parties[]` — `role` (`grantor`/`grantee`/`trustee`), `name`,
  `normalised_name`; plus `grantors`, `grantees`, `trustees`;
- `legal_description` — subdivision, section, lot, block, unit, abstract,
  outlot, tract, reserve, comment; and `legal_description_text`;
- `identifiers[]`, `facts[]`, `provenance` with `coverage_limitation`.

## Licence and staging

Terms read 2026-12-30. HCAD's Public Data page says "HCAD's data files are
available to users for import into other applications" and "HCAD does not
provide technical support for the usage of this data." No explicit
commercial-reuse licence text was read in full. The Clerk's real property page
carries the not-official-repository / redaction notice above and directs bulk
data/FTP to the paid Data Sales desk. The catalogue therefore records
`licence_status: "terms_not_read"`, `licence_record_id: null` and
`staged_status: "slice_staged"`.

The committed fixture is a real slice:

- HCAD accounts `0010020000001` (907 Commerce St, F1), `0011750000001` (2017
  Lamar St, X1, 2026 Clerk file `RP-2026-165812`) and `0020720000014` (1700 St
  Charles St, A1, 2019 improvements, 2015 Clerk file `0531351`) with their
  `owners.txt` and `deeds.txt` rows;
- Clerk DEED search-result rows `RP-2026-477789` (SOUTHCREST Sec 4 Lot 13 Blk
  32), `RP-2026-477787` (PINECREST ADDITION Lot 3 Blk 12) and `RP-2026-477779`
  (LAKEWOOD PLACE Lot 1 Blk 2), fetched from the Clerk's RP search on
  2026-12-30.

## Run

```sh
node --test apps/recordseal/sources/us-tx-harris/tests/harris.test.mjs
# or, inside this directory:
npm test
```
