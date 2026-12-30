# RecordSeal source module — San Diego County, CA

Row #2208. Parses San Diego County Assessor/Recorder/County Clerk (ARCC)
parcel data into the RecordSeal raw and normalised record shapes with
provenance fields, exposes a normaliser for APNs, situs addresses, Assessor
dates, improvement characteristics, assessed values and last-recorded document
references, and ships a `catalogue.v1` entry plus an offline fixture test.

- Jurisdiction: San Diego County, California · county FIPS `06073`
- Source id: `us-ca-sandiego-assessor-parcel-lines`
- Source class / category: `property`
- Dataset: **ARCC Appraisal Map — Parcel Lines**, County of San Diego
  ArcGIS REST service `ARCC/apprmapr`, layer `2`, public MapServer,
  **1,087,797** parcel polygons (queried 2026-12-30T10:08Z,
  `returnCountOnly=true`).

## Sources and coverage

| Component | Status | What it gives |
|---|---|---|
| County of San Diego ARCC Appraisal Map, layer 2 "Parcel Lines" (`ARCC/apprmapr`) | public ArcGIS REST API, no login | APN/APN_8/PARCELID, situs address, legal description, acreage, land-use/assessment codes, improvements (year effective, living area, bedrooms, baths code, pool, garage/carport), assessed land/improvement/total values, and last-recorded document reference (`DOCTYPE`, `DOCNMBR`, `DOCDATE`, `TRANUM`) |
| San Diego County Recorder Online Official Record Search (`arcc-acclaim.sdcounty.ca.gov`) | online name-search app; **no APN search online**, host returned HTTP 403 to automated requests | not a bulk feed; APN search removed 2024-12-09 under Assembly Bill 1785 (in-person kiosks only) |

The ARCC recording page (read 2026-12-30) says:

- "Effective December 9, 2024, due to California state law (Assembly Bill 1785)
  - California Public Records Act, the Assessor Parcel Number (APN) search
  functionality is no longer available in our online Official Record Search."
- "APN searches remain available only at our in-person kiosks conveniently
  located at our five offices across the County of San Diego."

There is therefore **no public bulk recorder feed** in this source. Deed coverage
is the Assessor parcel layer's last recorded document reference: document type
code (`DOCTYPE`, carried raw and not mapped to a label), document number
(`DOCNMBR`) and recording date (`DOCDATE`, MMDDYY), with no grantor/grantee,
instrument-type label or lien detail. Every normalised record carries that
limitation in `coverage_limitation` and `provenance.coverage_limitation`.

## Privacy and AB 1785

The SanGIS download-data page (read 2026-12-30) states:

> "Due to the impacts of California Assembly Bill AB1785, SanGIS is no longer
> able to publish parcel owner name and address information in any publicly
> accessible online location."

The ARCC service currently still returns `OWN_NAME1..3`, `OWN_ADDR1..4` and
`OWN_ZIP`. This module **never emits them**:

- the committed fixture was queried with an `outFields` list that excludes all
  `OWN_*` fields, and the fixture records those exclusions;
- `parseParcelFeature` strips any `OWN_*` keys before hashing and storing a raw
  payload, so `raw_sha256` is identical whether or not an input row carried
  them;
- the normaliser reads none of those fields and emits no owner facts.

The layer still exposes those fields, which is flagged for licence/privacy
review in the catalogue before promotion.

## Files

| Path | What |
|---|---|
| `source.js` | Source ids, jurisdiction/FIPS, dataset URLs, licence/AB 1785 flags, ARCC recorder limitation quotes |
| `parse.js` | ArcGIS response / fixture / feature -> RecordSeal raw record, canonical payload hash, owner-field stripping |
| `normalise.js` | Pure normalisers + raw record -> canonical parcel/improvements/valuation/deed record, facts, identifiers, provenance |
| `index.js` | Public re-exports and `parseAndNormaliseParcelLines` |
| `catalogue.js` / `catalogue.json` | Catalogue entry in `catalogue.v1` row shape (row #2182) |
| `fixtures/sd-arcc-parcel-lines-2026-12-30-slice.json` | Real 3-row ArcGIS slice (`OBJECTID` 1, 2, 3) fetched 2026-12-30T10:21:54Z with owner fields omitted |
| `tests/sandiego.test.mjs` | Offline fixture, normaliser, provenance, privacy and catalogue tests |

## Record shape

Raw record (compatible with `recordseal.raw_records`):

```json
{
  "schema": "recordseal.record.v1",
  "id": "us-ca-sandiego-assessor-parcel-lines:4982603900",
  "source_id": "us-ca-sandiego-assessor-parcel-lines",
  "source_class": "property",
  "source_version": "us-ca-sandiego-assessor-parcel-lines@2026-12-30",
  "jurisdiction": "US-CA-06073",
  "entity_type": "parcel",
  "native_id": "4982603900",
  "source_url": "https://gis-public.sandiegocounty.gov/arcgis/rest/services/ARCC/apprmapr/MapServer/2/query?where=APN%3D'4982603900'&outFields=*&returnGeometry=false&f=json",
  "source_dataset_id": "ARCC/apprmapr#2",
  "retrieved_at": "2026-12-30T10:21:54Z",
  "raw_sha256": "<64 lowercase hex of canonical JSON of payload>",
  "licence_record_id": null,
  "content_type": "application/json",
  "storage_location": null,
  "payload": { "...raw ArcGIS attributes with OWN_* stripped..." },
  "promoted_at": null
}
```

`raw_sha256` is SHA-256 of the key-sorted canonical JSON of `payload`, so the
same source row hashes identically regardless of JSON key order or whether the
input carried owner fields. `licence_record_id` is `null` until a
`recordseal_license_checks` row exists (#2167); staging is allowed, promotion is
not.

`normaliseParcelRecord(raw)` returns the canonical parcel record:

- `parcel` — `apn` (10 digits), `apn_formatted` (`XXX-XXX-XX-XX`), `apn_8`,
  `parcel_id`, `property_location`, structured `situs` address (`line1`,
  house number/fraction/pre-direction/street/suffix/post-direction/building/
  suite/unit, city, state `CA`, `juris_code`, `zip5`, `zip`, `formatted`),
  `legal_description`, `acreage`, `tax_status`, `is_taxable`,
  `owner_occupied` (flag only; no owner identity), `transfer_number`,
  `assessment_zone`, `land_use_code`, `units`, `submap`, `subname`,
  `nucleus_zone_code`, `nucleus_use_code`, `overlay_juris`, `sub_type`,
  `multi`, and `location` (State Plane California Zone 6, EPSG:2230 feet — not
  lat/lon);
- `improvements` — `year_effective` (2-digit source year resolved to 4 digits),
  `total_living_area`, `bedrooms` (`003` -> 3), `bathrooms` (3-digit code read
  as tenths, `020` -> 2), `addition_area`, `garage_conversion`,
  `garage_stalls`, `carport_stalls`, `pool`, `par_view`, `usable_sq_feet`,
  `quality_class_shape`, nucleus situs range fields;
- `valuation` — `land_value`, `improvement_value`, `total_value` from
  `ASR_LAND`, `ASR_IMPR`, `ASR_TOTAL`;
- `deed` — `recording_date` (`YYYY-MM-DD` or `null`) from the Assessor
  `DOCDATE` MMDDYY field, plus `recording_date_raw`, `document_number`
  (`DOCNMBR`), `document_type_code` (`DOCTYPE`, raw and unmapped), `note`;
- `identifiers[]` — `apn`, `apn_8`, `parcel_id`;
- `facts[]` — answer-contract facts (`name`, `value`, `source_class`,
  `retrieved_at`, `match_confidence: 1`), no verdict or safety/lien-free claim
  and no owner identity;
- `provenance` — copied from the raw record (`source_id`, `source_version`,
  `native_id`, `source_url`, `source_dataset_id`, `retrieved_at`, `raw_sha256`,
  `licence_record_id`, `content_type`, `storage_location`, `promoted_at`) plus
  `coverage_limitation`.

## Licence and staging

The ARCC ParcelQuest disclaimer (read 2026-12-30) says "ARCC does not warrant
that the information should be relied on for any purpose" and that the data
"can and will change without notice". SanGIS publishes its GIS Data End User
Use Agreement and Disclaimer for Data Released to the Public
(https://www.sangis.org/pages/legal) and the AB 1785 notice above. No explicit
commercial-use licence text was read in full, so the catalogue records
`licence_status: "terms_not_read"`; no licence-register row exists yet (#2167),
so `licence_record_id` stays `null`.

Only a 3-row live API slice is committed as a fixture; no full snapshot is
staged under `/srv/warehouse` (`staged_status: "slice_staged"`,
`snapshot_note`). The slice hash, row count, query and excluded owner fields
are recorded in `catalogue.json`.

## Use and tests

```sh
node --test apps/recordseal/sources/us-ca-sandiego/tests/sandiego.test.mjs
# or, inside this directory:
npm test
```

```js
import {
  parseParcelLines,
  normaliseParcelRecord,
  parseAndNormaliseParcelLines,
  CATALOGUE_ENTRY,
} from "./apps/recordseal/sources/us-ca-sandiego/index.js";

const raw = parseParcelLines(arcgisResponse, {
  retrieved_at: "2026-12-30T10:21:54Z",
});
const records = raw.map(normaliseParcelRecord);
// or: const records = parseAndNormaliseParcelLines(fixture);
```
