# Recordseal staged-US ingest

Loads the three staged US slices under `/srv/warehouse/datasets/recordseal/`
into the Recordseal local graph (`recordseal` schema in the Z440 `opsloop`
Postgres) with per-record provenance and a licence reference.

| source_id | slice | rows | source version | licence_record_id |
|---|---|---:|---|---|
| `ny-property-assessment-rolls` | `raw/ny-property-assessment-slice-1000.csv` | 1,000 | `ny-property-assessment-rolls@2026-12-30` | `ny-property-assessment-rolls-openny-2026-12-30` |
| `chicago-traffic-crashes` | `raw/chicago-traffic-crashes-slice-500.csv` | 500 | `chicago-traffic-crashes@2026-12-30` | `chicago-traffic-crashes-cot-2026-12-30` |
| `courtlistener-dockets-2026-09-30` | `raw/courtlistener-dockets-slice-500.csv` | 500 | `courtlistener-dockets-2026-09-30@2026-12-30` | `courtlistener-dockets-pdm-2026-12-30` |

## Run

The graph schema (`apps/recordseal/sql/001_graph.sql`, row #2163) must already
be applied to `opsloop`. The licence ids are the `recordseal_license_checks`
ids from the US register (row #2177); the register table itself is created in
Supabase by row #2167, so locally `licence_record_id` is the text reference
with no foreign key, as the graph schema specifies. The three rows in
`licences.jsonl` are copied from the register's `licence-records.jsonl` so this
lane is self-contained until the register lands on main.

```sh
# validate staged files, hashes and licence rows only (no DB writes)
node apps/recordseal/ingest/ingest.mjs --dry-run

# load (repeatable; a re-run inserts 0 rows and changes nothing)
node apps/recordseal/ingest/ingest.mjs

# verify the graph rows against the staged slices
node apps/recordseal/ingest/ingest.mjs --verify-only

# unit tests
node --test apps/recordseal/ingest/tests/*.test.mjs
```

Options: `--staged-dir <dir>` (default `/srv/warehouse/datasets/recordseal`),
`--licences <file>` (default `apps/recordseal/ingest/licences.jsonl`),
`--db <url>` (default `LOOP_DB_URL` or `postgresql://postgres@127.0.0.1:5432/opsloop`).

## What is written

- `recordseal.source_catalog`: one row per source, `promotion_status = 'staging'`,
  `licence_record_id` set.
- `recordseal.source_versions`: one row per source version with the slice
  `raw_sha256`, `retrieved_at` from `provenance/raw-manifest.json`,
  `byte_size`, `record_count`, `is_complete_snapshot = false` (these are
  slices, not complete snapshots) and `licence_record_id`.
- `recordseal.raw_records`: one row per CSV data line. `native_id` is
  `swis_code-print_key_code` (NY), `crash_record_id` (Chicago) or `id`
  (CourtListener); `raw_sha256` is the SHA-256 of the exact CSV line bytes;
  `retrieved_at` is the slice retrieval time; `licence_record_id` is the
  source's `recordseal_license_checks` id; `payload` is the parsed row;
  `storage_location` is the staged slice path. `promoted_at` is left null —
  nothing is promoted for publication, sale or a signed receipt until the
  licence row is approved (the NY row carries the automated-access review flag).

## Checks and idempotence

Before any write, the run verifies each slice's SHA-256 and byte size against
`manifest.jsonl` and `provenance/raw-manifest.json`, the row count against the
manifest, each licence row's `terms_sha256` against the saved terms file, and
that the licence permits commercial use and redistribution. It fails closed on
any mismatch.

The load is one transaction per source: `source_catalog`, `source_versions`
and `raw_records` use `ON CONFLICT ... DO NOTHING`, and a `DO` block aborts if
an existing row disagrees with the staged slice's checksum or licence id. A
re-run therefore inserts 0 rows and leaves existing rows untouched.
