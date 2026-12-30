# Recordseal local graph schema

The local entity graph, source catalog, immutable raw records and ingest job state
for Recordseal. It lives in the **Z440 `opsloop` Postgres** under schema
`recordseal`, not in Supabase and not in the public repo's Supabase migrations.
Bulk source data stays on `/srv/warehouse` as partitioned Parquet for DuckDB;
Postgres holds the catalog, identifiers, graph and job state (Recordseal plan
§3.1, §5, §6).

## Apply

`001_graph.sql` is idempotent and additive: it creates the `recordseal` schema
and its tables, and touches nothing in `public` or `loop`.

```sh
psql "postgresql://postgres@127.0.0.1:5432/opsloop" -v ON_ERROR_STOP=1 \
  -f apps/recordseal/sql/001_graph.sql
```

Verify the tables are present:

```sh
psql "postgresql://postgres@127.0.0.1:5432/opsloop" -c \
  "select table_name from information_schema.tables where table_schema='recordseal' order by 1;"
```

Expected: `dirty_outbox`, `edges`, `entities`, `entity_aliases`,
`entity_identifiers`, `ingest_jobs`, `raw_records`, `source_catalog`,
`source_versions`.

## Tables

| Table | What it holds | Key links and rules |
|---|---|---|
| `recordseal.source_catalog` | One row per source/dataset: id, name, class, jurisdiction, URL/location, update schedule, licence record id, promotion status. | `promotion_status = 'promoted'` requires a `licence_record_id`. |
| `recordseal.source_versions` | Immutable snapshot/version metadata for a source: `version`, `retrieved_at`, `raw_sha256`, storage location, size/count, `is_complete_snapshot`, `status`, `last_seen_at`. | Unique `(source_id, version)`. Ingestion appends; an unchanged checksum is skipped. Absence from an upload updates neither evidence nor deletion; missing rows are deletions only for a complete snapshot. |
| `recordseal.raw_records` | Immutable raw record or reference to a bulk raw file: source, version, `native_id`, source URL, retrieval time, `raw_sha256`, `licence_record_id`, payload/storage location, `promoted_at`. | Unique `(source_version_id, native_id)`. `promoted_at` may only be set when `licence_record_id` is present. |
| `recordseal.entities` | Canonical resolved entities: `jurisdiction`, `entity_type`, `canonical_name`, `normalised_name`, `status`, cached `identifiers`, timestamps. | Names are not unique: ambiguous candidates stay separate. `entity_identifiers` is the join authority. |
| `recordseal.entity_identifiers` | Exact identifier joins: entity, scheme, value, jurisdiction. | Unique `(scheme, value, jurisdiction)`: one exact identifier maps to at most one entity. Ambiguous candidates are not inserted here. |
| `recordseal.entity_aliases` | Former names and filing variants: alias, normalised alias, type, source, raw record, confidence (0..1). | Unique `(entity_id, normalised_alias, alias_type)`. |
| `recordseal.edges` | Entity relationships: source entity, nullable target entity, type, status, effective/expiry dates, mandatory `raw_record_id`, `match_method`, `match_confidence`, coverage limitation, attributes. | `target_entity_id` is null for an unresolved candidate (never auto-merged). No self-loops. Every edge traces to a raw record. |
| `recordseal.dirty_outbox` | Changed entity ids and reason so answers and receipts are rebuilt from facts, plus attempts, error and processed timestamp. | Partial index on pending (`processed_at is null`) rows. |
| `recordseal.ingest_jobs` | Bounded retryable job queue: source, optional source version, job type, status, priority, attempts/max_attempts, run-after, lock fields, timestamps, error, payload. | A job that exhausts `max_attempts` stays `failed` with its `error` recorded. |

## Licence records and cross-database keying

The licence authority is `recordseal_license_checks` in Supabase (plan §6), which
is a separate database. `licence_record_id` is therefore a text id
(`recordseal_license_checks.licence_id`) with **no foreign key** on the local
side. The blocking rule still applies: no source, version or raw record is
promoted without naming its licence record, and the ingestion/receipt path fails
closed unless the licence row is approved with matching terms hash.

## Provenance and immutability rules encoded here

- Raw records and source versions are append-only; ingestion writes a new version
  and a new `raw_records` row, never an in-place rewrite.
- Every edge carries `raw_record_id`; every promoted record carries
  `licence_record_id`.
- `match_confidence` and alias `confidence` are statements about the match, not
  about whether the sources are complete.
- Bulk rows are not stored in Postgres; `storage_location` points at the
  warehouse files.

## Not in this schema

- `recordseal_license_checks` and `recordseal_receipts` live in Supabase
  (product tables, service-role only), not here.
- No data is inserted by this migration; the catalog starts empty and sources are
  added by inventory/ingest work.
