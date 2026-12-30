-- Recordseal local graph schema (Z440 opsloop Postgres, schema `recordseal`).
--
-- Hand-applied, like the other SQL under apps/*/sql/ (tracked schema under
-- supabase/migrations/ is forbidden by scripts/check-migrations-private.mjs).
-- Apply once to the local opsloop database:
--
--   psql "postgresql://postgres@127.0.0.1:5432/opsloop" -v ON_ERROR_STOP=1 \
--     -f apps/recordseal/sql/001_graph.sql
--
-- The file is idempotent (`if not exists` everywhere), so re-running it is safe.
-- It is additive only: it creates the `recordseal` schema and its tables, and
-- changes nothing in `public` or `loop`.
--
-- Design notes (Recordseal plan §3.1, §5, §6):
--   * Postgres holds the catalog, job state, identifiers and graph edges; bulk
--     data lives on /srv/warehouse as partitioned Parquet and is reached by
--     DuckDB. `raw_records.payload` is for structured/crawled records; bulk
--     files are referenced by `storage_location`.
--   * The licence authority is `recordseal_license_checks` in Supabase. It is
--     a different database, so `licence_record_id` is a text id with no FK.
--     Nothing is promoted without naming its licence record.
--   * Raw records and source versions are immutable: ingestion appends, it
--     never edits in place. A version absent from an upload is retained; only
--     a complete snapshot may treat missing rows as deletions.
--   * Every edge names the raw record it came from. A null target entity is an
--     unresolved candidate and is never merged automatically.

create schema if not exists recordseal;

comment on schema recordseal is
  'Recordseal local entity graph, source catalog, immutable raw records and ingest job state (Z440 opsloop Postgres).';

-- ---------------------------------------------------------------------------
-- source_catalog: one row per source/dataset. The catalog entry names where the
-- source lives, how often it updates and which licence record covers it.
-- ---------------------------------------------------------------------------
create table if not exists recordseal.source_catalog (
  source_id           text        primary key,
  source_name         text        not null,
  source_class        text        not null,
  jurisdiction        text,
  source_url          text,
  location            text,
  update_schedule     text,
  licence_record_id   text,
  promotion_status    text        not null default 'staging'
                                  check (promotion_status in ('staging', 'promoted', 'blocked')),
  last_seen_at        timestamptz,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint source_catalog_promoted_needs_licence
    check (promotion_status <> 'promoted' or licence_record_id is not null)
);

comment on table recordseal.source_catalog is
  'One row per Recordseal source/dataset: location, update schedule, licence record id and promotion state.';
comment on column recordseal.source_catalog.source_id is
  'Stable source key, e.g. mbie_nzbn_api or mbie_companies_bulk.';
comment on column recordseal.source_catalog.source_class is
  'Answer-contract source class (e.g. property, court, traffic, sanctions, registry, nz-government-open).';
comment on column recordseal.source_catalog.location is
  'Where the source lives: API endpoint, portal URL or /srv/warehouse path.';
comment on column recordseal.source_catalog.licence_record_id is
  'recordseal_license_checks.licence_id in Supabase; no FK because the licence table is in another database.';
comment on column recordseal.source_catalog.promotion_status is
  'staging until the licence row permits promotion; promoted requires a licence_record_id.';

-- ---------------------------------------------------------------------------
-- source_versions: immutable snapshot/version of a source. `last_seen_at` is
-- refreshed when the version is present in an upload; an absent dataset keeps
-- its previous version rather than being treated as deleted.
-- ---------------------------------------------------------------------------
create table if not exists recordseal.source_versions (
  id                    bigint      generated always as identity primary key,
  source_id             text        not null references recordseal.source_catalog (source_id),
  version               text        not null,
  retrieved_at          timestamptz not null,
  source_url            text,
  raw_sha256            text        not null check (raw_sha256 ~ '^[0-9a-f]{64}$'),
  licence_record_id     text,
  storage_location      text,
  byte_size             bigint      check (byte_size is null or byte_size >= 0),
  record_count          bigint      check (record_count is null or record_count >= 0),
  is_complete_snapshot  boolean     not null default true,
  status                text        not null default 'staged'
                                    check (status in ('staged', 'current', 'superseded', 'withdrawn')),
  last_seen_at          timestamptz not null default now(),
  notes                 text,
  created_at            timestamptz not null default now(),
  unique (source_id, version)
);

comment on table recordseal.source_versions is
  'Immutable source snapshot/version metadata. Ingestion appends a new row; an unchanged checksum is skipped.';
comment on column recordseal.source_versions.version is
  'Source-supplied version or derived snapshot id; unique per source.';
comment on column recordseal.source_versions.raw_sha256 is
  'SHA-256 of the raw source file/response, 64 lowercase hex characters.';
comment on column recordseal.source_versions.is_complete_snapshot is
  'True only when the snapshot is a complete view; missing rows are deletions only for complete snapshots.';
comment on column recordseal.source_versions.last_seen_at is
  'Last upload in which this version was present; absence retains the version instead of deleting it.';

create index if not exists source_versions_by_source_retrieved
  on recordseal.source_versions (source_id, retrieved_at desc);
create index if not exists source_versions_last_seen
  on recordseal.source_versions (last_seen_at desc);

-- ---------------------------------------------------------------------------
-- raw_records: immutable raw record with provenance. A record that cannot name
-- its licence record may be staged, but cannot be promoted.
-- ---------------------------------------------------------------------------
create table if not exists recordseal.raw_records (
  id                  bigint      generated always as identity primary key,
  source_id           text        not null references recordseal.source_catalog (source_id),
  source_version_id   bigint      not null references recordseal.source_versions (id),
  native_id           text        not null,
  source_url          text,
  retrieved_at        timestamptz not null,
  raw_sha256          text        not null check (raw_sha256 ~ '^[0-9a-f]{64}$'),
  licence_record_id   text,
  content_type        text,
  storage_location    text,
  payload             jsonb,
  promoted_at         timestamptz,
  created_at          timestamptz not null default now(),
  unique (source_version_id, native_id),
  constraint raw_records_promoted_needs_licence
    check (promoted_at is null or licence_record_id is not null)
);

comment on table recordseal.raw_records is
  'Immutable raw records (or references to bulk raw files) with source, retrieval time, hash and licence record id.';
comment on column recordseal.raw_records.native_id is
  'The source own identifier for this record (e.g. NZBN, parcel id, docket number).';
comment on column recordseal.raw_records.raw_sha256 is
  'SHA-256 of the raw record bytes, 64 lowercase hex characters.';
comment on column recordseal.raw_records.licence_record_id is
  'recordseal_license_checks.licence_id in Supabase; required before promoted_at can be set.';
comment on column recordseal.raw_records.payload is
  'Structured/crawled raw payload; bulk files are referenced by storage_location instead.';
comment on column recordseal.raw_records.promoted_at is
  'Set only after quality and licence checks; null means staging only.';

create index if not exists raw_records_by_source_native
  on recordseal.raw_records (source_id, native_id);
create index if not exists raw_records_by_sha256
  on recordseal.raw_records (raw_sha256);
create index if not exists raw_records_by_licence
  on recordseal.raw_records (licence_record_id);

-- ---------------------------------------------------------------------------
-- entities: canonical resolved entities. Ambiguous candidates stay separate.
-- ---------------------------------------------------------------------------
create table if not exists recordseal.entities (
  id                bigint      generated always as identity primary key,
  jurisdiction      text        not null,
  entity_type       text        not null,
  canonical_name    text        not null,
  normalised_name   text        not null,
  status            text,
  identifiers       jsonb       not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table recordseal.entities is
  'Canonical resolved entities. Entity identifiers are authoritative in entity_identifiers; identifiers is a cached summary.';
comment on column recordseal.entities.entity_type is
  'Answer-contract entity type (parcel, company, entity, address) or a future type.';
comment on column recordseal.entities.normalised_name is
  'Case/punctuation-normalised canonical name used to limit fuzzy candidate comparisons.';
comment on column recordseal.entities.identifiers is
  'Denormalised identifier summary for display; entity_identifiers is the join authority.';

create index if not exists entities_by_jurisdiction_name
  on recordseal.entities (jurisdiction, normalised_name);
create index if not exists entities_by_type_status
  on recordseal.entities (entity_type, status);

-- ---------------------------------------------------------------------------
-- entity_identifiers: exact identifiers are the first join. One exact identifier
-- maps to at most one entity; ambiguous candidates are not inserted here.
-- ---------------------------------------------------------------------------
create table if not exists recordseal.entity_identifiers (
  id            bigint      generated always as identity primary key,
  entity_id     bigint      not null references recordseal.entities (id) on delete cascade,
  scheme        text        not null,
  value         text        not null,
  jurisdiction  text        not null,
  created_at    timestamptz not null default now(),
  unique (scheme, value, jurisdiction)
);

comment on table recordseal.entity_identifiers is
  'Exact entity identifiers (scheme + value + jurisdiction). The first join; an ambiguous match stays unmerged.';
comment on column recordseal.entity_identifiers.scheme is
  'Identifier scheme, e.g. nzbn, company_number, parcel_id, apn, ein, ofac_sdn.';
comment on column recordseal.entity_identifiers.value is
  'Identifier value as supplied/normalised for exact comparison.';

create index if not exists entity_identifiers_by_entity
  on recordseal.entity_identifiers (entity_id);

-- ---------------------------------------------------------------------------
-- entity_aliases: former names and filing variants with source and confidence.
-- ---------------------------------------------------------------------------
create table if not exists recordseal.entity_aliases (
  id                bigint       generated always as identity primary key,
  entity_id         bigint       not null references recordseal.entities (id) on delete cascade,
  alias             text         not null,
  normalised_alias  text         not null,
  alias_type        text         not null default 'former_name'
                                 check (alias_type in ('former_name', 'filing_variant', 'trade_name', 'other')),
  source_id         text         references recordseal.source_catalog (source_id),
  raw_record_id     bigint       references recordseal.raw_records (id),
  confidence        numeric(4,3) not null default 1
                                 check (confidence >= 0 and confidence <= 1),
  created_at        timestamptz  not null default now(),
  unique (entity_id, normalised_alias, alias_type)
);

comment on table recordseal.entity_aliases is
  'Former names and filing variants for an entity, with source and match confidence.';
comment on column recordseal.entity_aliases.confidence is
  'Confidence in the alias match (0..1), not a statement that the source is complete.';

create index if not exists entity_aliases_by_entity
  on recordseal.entity_aliases (entity_id);
create index if not exists entity_aliases_by_normalised
  on recordseal.entity_aliases (normalised_alias);

-- ---------------------------------------------------------------------------
-- edges: relationships between entities. Every edge is traceable to a raw
-- record; target_entity_id is nullable so unresolved candidates stay separate.
-- ---------------------------------------------------------------------------
create table if not exists recordseal.edges (
  id                   bigint       generated always as identity primary key,
  source_entity_id     bigint       not null references recordseal.entities (id) on delete cascade,
  target_entity_id     bigint       references recordseal.entities (id) on delete set null,
  edge_type            text         not null,
  status               text         not null default 'active'
                                    check (status in ('active', 'ended', 'disputed', 'candidate')),
  effective_from       date,
  effective_to         date,
  raw_record_id        bigint       not null references recordseal.raw_records (id),
  match_method         text         not null,
  match_confidence     numeric(4,3) not null check (match_confidence >= 0 and match_confidence <= 1),
  coverage_limitation  text,
  attributes           jsonb        not null default '{}'::jsonb,
  created_at           timestamptz  not null default now(),
  updated_at           timestamptz  not null default now(),
  constraint edges_no_self_loop
    check (target_entity_id is null or target_entity_id <> source_entity_id),
  constraint edges_effective_order
    check (effective_from is null or effective_to is null or effective_to >= effective_from)
);

comment on table recordseal.edges is
  'Entity relationships with match method/confidence, coverage limitation and a mandatory raw record link.';
comment on column recordseal.edges.target_entity_id is
  'Null when the target is an unresolved candidate; candidates are never merged automatically.';
comment on column recordseal.edges.match_method is
  'How the edge was matched, e.g. exact_identifier, normalised_name, fuzzy_name, manual.';
comment on column recordseal.edges.match_confidence is
  'Confidence in the match (0..1), not a statement that the sources are complete.';
comment on column recordseal.edges.coverage_limitation is
  'Visible limitation on what this edge covers, carried into answers/receipts.';

create index if not exists edges_by_source_entity
  on recordseal.edges (source_entity_id);
create index if not exists edges_by_target_entity
  on recordseal.edges (target_entity_id);
create index if not exists edges_by_raw_record
  on recordseal.edges (raw_record_id);
create index if not exists edges_by_type_status
  on recordseal.edges (edge_type, status);

-- ---------------------------------------------------------------------------
-- dirty_outbox: changed entity ids and reason, so answers/receipts are rebuilt
-- from facts rather than edited in place.
-- ---------------------------------------------------------------------------
create table if not exists recordseal.dirty_outbox (
  id            bigint      generated always as identity primary key,
  entity_id     bigint      not null references recordseal.entities (id) on delete cascade,
  reason        text        not null,
  detail        jsonb       not null default '{}'::jsonb,
  attempts      integer     not null default 0 check (attempts >= 0),
  last_error    text,
  created_at    timestamptz not null default now(),
  processed_at  timestamptz
);

comment on table recordseal.dirty_outbox is
  'Changed entity ids and reason; consumers rebuild affected answers and receipts from facts.';

create index if not exists dirty_outbox_by_entity
  on recordseal.dirty_outbox (entity_id);
create index if not exists dirty_outbox_pending
  on recordseal.dirty_outbox (created_at)
  where processed_at is null;

-- ---------------------------------------------------------------------------
-- ingest_jobs: bounded, retryable job queue. A job that exhausts max_attempts
-- stays failed with its error; it is never silently dropped.
-- ---------------------------------------------------------------------------
create table if not exists recordseal.ingest_jobs (
  id                 bigint      generated always as identity primary key,
  source_id          text        not null references recordseal.source_catalog (source_id),
  source_version_id  bigint      references recordseal.source_versions (id),
  job_type           text        not null,
  status             text        not null default 'queued'
                                 check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  priority           integer     not null default 0,
  attempts           integer     not null default 0 check (attempts >= 0),
  max_attempts       integer     not null default 3 check (max_attempts > 0),
  run_after          timestamptz not null default now(),
  locked_by          text,
  locked_at          timestamptz,
  started_at         timestamptz,
  finished_at        timestamptz,
  error              text,
  payload            jsonb       not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

comment on table recordseal.ingest_jobs is
  'Bounded retryable ingest job queue with attempts, max_attempts, locking and error state.';
comment on column recordseal.ingest_jobs.job_type is
  'Job kind, e.g. discover, fetch, normalise, resolve, promote.';
comment on column recordseal.ingest_jobs.max_attempts is
  'Retry ceiling; a job that exhausts it stays failed with error recorded.';

create index if not exists ingest_jobs_ready
  on recordseal.ingest_jobs (status, run_after);
create index if not exists ingest_jobs_by_source
  on recordseal.ingest_jobs (source_id, created_at desc);
