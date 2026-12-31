# RecordSeal catalogue manifest

Row #2182. The catalogue is the public-facing map of what RecordSeal can source:
**one row per source per county/jurisdiction**, with the access, terms, staging,
row-count, fetch-date and snapshot-hash facts.

| Path | What |
|---|---|
| `001_catalogue.sql` | `recordseal.catalogue` table (Z440 `opsloop` Postgres, schema `recordseal`), idempotent, with constraints/indexes and column comments |
| `manifest.jsonl` | The catalogue rows, one JSON object per line; mirrors the table |
| `catalogue.v1.schema.json` | JSON Schema (draft 2020-12) for a manifest row |
| `check.mjs` | Schema check: validates `manifest.jsonl` against the JSON Schema, checks the SQL columns, uniqueness, and cross-checks the staging tree; `--db` also compares `recordseal.catalogue` |
| `load.mjs` | Applies `001_catalogue.sql` and loads `manifest.jsonl` into `recordseal.catalogue` (idempotent truncate + insert in one transaction) |
| `emit-api-catalog.mjs` | Writes the Worker-bundled mirror `../api/src/routes/catalog.manifest.json` served by `GET /v1/catalog`; run after editing `manifest.jsonl` |

## Fields

Every row carries all listed fields:

| Field | Meaning |
|---|---|
| `source_id` | Stable source slug; the primary key is `(source_id, jurisdiction)` so a source can have one row per county/jurisdiction |
| `jurisdiction` | Human jurisdiction label |
| `jurisdiction_level` | `state` / `county` / `city` / `federal` |
| `fips` | 2-digit state FIPS or 5-digit county FIPS; `null` when no single code applies (federal/national sources, multi-county cities) — explained in `fips_note` |
| `category` | `property` / `court` / `traffic` / `municipal` / `sanctions` / `health` / `corporate_registry` / `employment` |
| `url` | Primary dataset/API URL |
| `access_method` | `socrata-api` / `http-bulk` / `api` / `archive-org-bulk` / `portal-download` |
| `format` | `csv` / `csv.bz2` / `json` / `tgz` / `zip` / `sql` / `text` |
| `update_frequency` | `annual` / `quarterly` / `monthly` / `weekly` / `daily` / `irregular` / `unknown` (only set where the staging metadata records it; otherwise `unknown`) |
| `terms_url` | Terms/licence page URL (the dataset/portal page when no terms page was captured) |
| `licence_summary` | One-line licence summary, including flags/conflicts |
| `licence_status` | `approved_for_staging` / `staged_flagged_review` / `skipped_terms_conflict` / `citable_not_reviewed` / `terms_not_read` / `licence_unknown` / `unresolved` |
| `crawlable_without_login` | `true` when the public source can be fetched without an account/login; licence restrictions live in `licence_status`/`licence_summary` |
| `staged_status` | `staged` (full snapshot) / `slice_staged` (sample or slice only) / `candidate_not_staged` / `skipped` (terms conflict) |
| `row_count` | Dataset/snapshot row count where known; `null` with `row_count_note` otherwise |
| `last_fetched` | UTC time the staged snapshot or slice was retrieved |
| `snapshot_sha256` | SHA-256 of the staged snapshot file (full source where staged, else the slice); `null` for candidates and multi-file directories, with `snapshot_note` saying why |

Extra provenance columns: `source_name`, `fips_level`, `fips_note`, `row_count_note`,
`snapshot_path`, `snapshot_bytes`, `slice_path`, `slice_sha256`, `slice_rows`,
`snapshot_note`, `provenance`, `notes`.

## Current rows (28)

- **20 sources from `/srv/warehouse/datasets/recordseal/inventory.jsonl`** (the
  existing staging pass): 4 property (OH, NY, Cook, EBRP), 12 court (federal
  dockets, 4 PACER archive dumps, 6 CourtListener bulk snapshots/citations),
  1 municipal (`nyc-311`), 3 traffic (Chicago crashes slice, NYC automated
  traffic counts candidate, Seattle traffic counts candidate).
- **8 sources from `/srv/warehouse/datasets/us-profile-2026-12-29/`** (the
  research/profile pass): openFDA food and drug enforcement, ClinicalTrials.gov
  sample, SEC company tickers, SEC EDGAR 2024 Q4 form index, OFAC SDN and
  SDN addresses, BLS QCEW county sample.
- The three staged RecordSeal sources (`ny-property-assessment-rolls`,
  `chicago-traffic-crashes`, `courtlistener-dockets-2026-09-30`) are the
  inventory rows with slice hashes from `/srv/warehouse/datasets/recordseal/manifest.jsonl`.
- `ebrp-tax-roll` is recorded with its staged file hash but `licence_status =
  skipped_terms_conflict` (data.brla.gov terms forbid automated access and
  commercial use; Socrata metadata says Public Domain — conflict recorded by
  register #2177).
- County-level expansion (first 25 metro counties) is row #2186; this manifest
  holds one row per source per jurisdiction currently staged/researched.

## Apply, load, check

```sh
# apply the table only
psql "postgresql://postgres@127.0.0.1:5432/opsloop" -v ON_ERROR_STOP=1 \
  -f apps/recordseal/catalog/001_catalogue.sql

# apply + load manifest.jsonl (idempotent)
node apps/recordseal/catalog/load.mjs

# schema check (offline + staging cross-check when /srv/warehouse is present)
node apps/recordseal/catalog/check.mjs

# schema check including the Postgres table
node apps/recordseal/catalog/check.mjs --db
```

`load.mjs` and `check.mjs` use `LOOP_DB_URL` if set, otherwise the local
`postgresql://postgres@127.0.0.1:5432/opsloop`.

## Provenance and caveats

- Hashes for the batch1 files come from `dataset-hunt/downloads.jsonl` and
  `hdd-verify.json` (verified on the HDD 2026-12-15). Hashes for the batch2
  CourtListener files were computed from the staged files on 2026-12-30.
- `pacer-cofc` `download.json` says `failed` with 0 bytes, but the 24.1 GB
  `cofc.tgz` is present and `hdd-verify.json` records a matching SHA-256; the
  catalogue uses the verified file hash.
- `federal-court-dockets` is a directory of 16 yearly zips (the composite zip
  is corrupt); each zip's MD5 matched archive.org metadata, so
  `snapshot_sha256` is `null` with `snapshot_note`.
- `chicago-traffic-crashes` has only a 500-row slice staged; the snapshot hash
  is the slice hash and `snapshot_note` says the full dataset is not staged.
- `update_frequency` is only set where the saved Socrata metadata records it
  (NY annual, Chicago daily, Seattle daily; SEC form index quarterly, BLS QCEW
  quarterly); everything else is `unknown` rather than guessed.
- `terms_url` falls back to the dataset/portal page when no terms page was
  captured; `licence_status` says `terms_not_read` / `licence_unknown` /
  `unresolved` in those cases.
- `ofac-sdn` and `ofac-sdn-add` are the us-profile snapshots whose CSVs end
  with a trailing `0x1A` DOS EOF marker; `row_count` counts data records only
  (19,635 and 25,284). The source `raw-manifest.json` line counts include the
  marker (19,636 and 25,285); the us-profile parquet for `ofac-sdn-add`
  actually holds 25,284 rows (25,283 records plus the marker row).
