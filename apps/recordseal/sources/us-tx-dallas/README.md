# RecordSeal source module — Dallas County, TX

Row #2212. Parses Dallas Central Appraisal District (DCAD) certified
appraisal-roll data into the RecordSeal raw and normalised record shapes with
provenance fields, exposes a normaliser for DCAD account numbers, situs
addresses, dates, valuation, improvements, land, exemptions and the Assessor's
deed transfer date + recorded reference, and ships a `catalogue.v1` entry plus
an offline fixture test.

- Jurisdiction: Dallas County, Texas · county FIPS `48113`
- Source id: `us-tx-dallas-dcad-certified-appraisal-roll`
- Source class / category: `property`
- Dataset: **2026 Certified Data Files at Certification (Comma Delimited
  07/24/2026)**, DCAD `DCAD2026_CERTIFIED_07232026.zip`
  (193,225,393 bytes, sha256 `a810ee674e6c2473e729d725311c53029c44a25bce70db1d33bdc88f0a14e589`),
  public download from `https://www.dallascad.org/DataProducts.aspx`,
  **806,563** accounts in `ACCOUNT_APPRL_YEAR.CSV` and `ACCOUNT_INFO.CSV`
  (counted 2026-12-30).

## Sources and coverage

| Component | Status | What it gives |
|---|---|---|
| Dallas Central Appraisal District (DCAD) Data Products — 2026 Certified Data Files at Certification | public bulk ZIP download, no login | fourteen relational CSV tables keyed by `ACCOUNT_NUM` (17 chars); joins `ACCOUNT_APPRL_YEAR`, `ACCOUNT_INFO`, `RES_DETAIL`, `RES_ADDL`, `COM_DETAIL`, `LAND`, `ACCT_EXEMPT_VALUE`, `APPLIED_STD_EXEMPT`, `TOTAL_EXEMPTION` and `TAXABLE_OBJECT`: situs address, ownership, legal description, certified values/jurisdictions/exemptions, improvements, land, `DEED_TXFR_DATE` and the `LEGAL4` recorded-document reference |
| Dallas County Clerk — Recording Division (Recorder of Deeds / Official Public Records) | online non-certified search at `https://dallas.tx.publicsearch.us/`; **host returned HTTP 403** (Cloudflare) to automated requests on 2026-12-30; no bulk feed or API | no deed index data in this module |

The County Clerk's recording page says:

- "The County Clerk as Recorder of Deeds/Official Public Records: Texas
  Government Code, Local Government Code, Property Code, Uniform Commercial
  Code, Civil Practice and Remedies Code, Business and Commercial Code"
- "Recording is responsible for recording property deeds and any document
  associated with the deed, such as liens against the property, the transfer
  from one individual to another, probate matters associated with the property
  as well as the release of lien that is file once the mortgage has been paid
  in full."
- "We record approximately 400,000 documents each year."
- "Note: This service is not the same as the Online Public Record Search; the
  Online Public Record Search documents are non-certified."

There is therefore **no bulk recorder feed** in this source. Deed coverage is
limited to the DCAD Assessor fields in `ACCOUNT_INFO`:

- `DEED_TXFR_DATE` — deed transfer date (`MM/DD/YYYY`);
- `LEGAL4` — recorded-document reference string, e.g.
  `INT202100314647 DD10132021 CO-DC` or `VOL95025/1620 DD020195 CO-DALLAS`;
  the module parses instrument prefix, document/volume number, `DD`/`EX` date
  token and county suffix conservatively (the date token is `MMDDYYYY` or
  `MMDDYY`; no date is inferred when it is not a valid calendar date).

Every normalised record carries that limitation in `coverage_limitation` and
`provenance.coverage_limitation`. There is no grantor/grantee, instrument type
label, lien detail or document image in this source.

## Files

| Path | What |
|---|---|
| `source.js` | Source ids, jurisdiction/FIPS, dataset metadata/hashes, licence disclaimer quotes, County Clerk quotes and limitation |
| `parse.js` | Fixture/bundle/array -> RecordSeal raw record shape, canonical payload hash, row sorting |
| `normalise.js` | Pure normalisers + raw record -> canonical parcel/ownership/improvements/land/valuation/exemptions/deed record, facts, identifiers, provenance |
| `index.js` | Public re-exports and `parseAndNormaliseDcadCertifiedRoll` |
| `catalogue.js` / `catalogue.json` | Catalogue entry in `catalogue.v1` row shape (row #2182) |
| `fixtures/dcad-certified-2026-slice.json` | Real 4-account slice from the DCAD 2026 certified archive (rows for ACCOUNT_NUM `00000100126000000`, `00000195667000000`, `00000820005580000`, `18017500000R00010`) |
| `tests/dallas.test.mjs` | Offline fixture, normaliser, provenance and catalogue tests |

## Record shape

Raw record (compatible with `recordseal.raw_records`):

```json
{
  "schema": "recordseal.record.v1",
  "id": "us-tx-dallas-dcad-certified-appraisal-roll:00000195667000000",
  "source_id": "us-tx-dallas-dcad-certified-appraisal-roll",
  "source_class": "property",
  "source_version": "us-tx-dallas-dcad-certified-appraisal-roll@2026-12-30",
  "jurisdiction": "US-TX-48113",
  "entity_type": "parcel",
  "native_id": "00000195667000000",
  "source_url": "https://www.dallascad.org/AcctDetail.aspx?ID=00000195667000000",
  "source_dataset_id": "dcad-certified-appraisal-roll-2026",
  "retrieved_at": "2026-12-30T14:23:00Z",
  "raw_sha256": "<64 lowercase hex of canonical JSON of payload>",
  "licence_record_id": null,
  "content_type": "application/json",
  "storage_location": null,
  "payload": {
    "account_info": { "...raw ACCOUNT_INFO.CSV row unchanged..." },
    "account_appraisal_year": { "...raw ACCOUNT_APPRL_YEAR.CSV row unchanged..." },
    "res_detail": { "...or null..." },
    "res_addl": [],
    "com_detail": [],
    "land": [],
    "acct_exempt_value": [],
    "applied_std_exempt": [],
    "total_exemption": [],
    "taxable_object": []
  },
  "promoted_at": null
}
```

`raw_sha256` is SHA-256 of the key-sorted canonical JSON of `payload`; related
table array rows are sorted by their canonical JSON so input row order does not
change the hash. `licence_record_id` is `null` until a
`recordseal_license_checks` row exists (#2167) — staging is allowed, promotion
is not.

`normaliseAccountRecord(raw)` returns the canonical parcel record:

- `parcel` — 17-char `account_number`, `appraisal_year`, `division_code` and
  label, `gis_parcel_id`, `mapsco`, `neighborhood_code`, structured `situs`
  address (`line1`, house number/fraction/street/building/unit, city with
  county-suffix split, `TX`, `zip5`, `zip`, `formatted`), `legal_description`
  from `LEGAL1..LEGAL3`, `legal_uid` (`LEGAL5`), `legal_lines`, land-use
  code/description, total `land_area_sqft`, `land[]` components;
- `ownership` — `owner_names[]`, `business_name`, `exclude_owner`, structured
  mailing address (DCAD publishes owner names/addresses as public appraisal
  data; the module carries them as-is);
- `improvements` — `residential` (year built/effective, living area, bedrooms,
  baths, pool/spa/deck, roof, frames, age, depreciation, mobile-home fields),
  `additional[]` (`RES_ADDL`) and `commercial[]` (`COM_DETAIL`);
- `valuation` — improvement, land, total, homestead cap, AG and previous
  market values, revaluation years, jurisdictions and taxable values;
- `exemptions` — `line_items[]` (`ACCT_EXEMPT_VALUE`), `standard[]`
  (`APPLIED_STD_EXEMPT`) and `total_reason`;
- `deed` — `transfer_date` (`YYYY-MM-DD` or `null` from `DEED_TXFR_DATE`),
  `reference` (parsed `LEGAL4`: `raw`, `instrument_type`, `document_number`,
  `date_type`, `recording_date`, `recording_date_raw`, `county`), source fields
  and limitation note;
- `identifiers[]` — `dcad_account`, `gis_parcel_id`, `mapsco`;
- `facts[]` — answer-contract facts (`name`, `value`, `source_class`,
  `retrieved_at`, `match_confidence: 1`), no verdict or safety/lien-free claim;
- `provenance` — copied from the raw record (`source_id`, `source_version`,
  `native_id`, `source_url`, `source_dataset_id`, `retrieved_at`,
  `raw_sha256`, `licence_record_id`, `content_type`, `storage_location`,
  `promoted_at`) plus `coverage_limitation`.

## Licence and staging

DCAD's Data Products page and the archive `DCAD_Certified_READ_ME.rtf` were
read on 2026-12-30. The readme disclaimer says:

> "The DCAD Appraisal Database is provided “as is” without warranty of any
> kind, either expressed or implied, as to the accuracy, thoroughness, value,
> quality, validity, merchantability, suitability, condition, or fitness for a
> particular purpose of the database."

No express commercial-use, redistribution or derivative licence grant was
found. The catalogue therefore records `licence_status: "terms_not_read"` and
`staged_status: "slice_staged"`; no licence-register row exists yet (#2167), so
`licence_record_id` stays `null` and promotion is not allowed. Its
`access_method: "http-bulk"` and `format: "zip"` are `catalogue.v1` enum values
(the ZIP contains the relational CSV tables), and the test validates the entry
against `apps/recordseal/catalog/catalogue.v1.schema.json`.

Only a 4-account slice is committed as a fixture; the full 193 MB archive is
not staged under `/srv/warehouse`. The archive sha256, byte size and account
row count are recorded in `source.js` and `catalogue.json`.

## Use and tests

```sh
node --test apps/recordseal/sources/us-tx-dallas/tests/dallas.test.mjs
# or, inside this directory:
npm test
```

```js
import {
  parseDcadCertifiedRoll,
  normaliseAccountRecord,
  parseAndNormaliseDcadCertifiedRoll,
  CATALOGUE_ENTRY,
} from "./apps/recordseal/sources/us-tx-dallas/index.js";

const raw = parseDcadCertifiedRoll(fixture, {
  retrieved_at: "2026-12-30T14:23:00Z",
});
const records = raw.map(normaliseAccountRecord);
// or: const records = parseAndNormaliseDcadCertifiedRoll(fixture);
```
