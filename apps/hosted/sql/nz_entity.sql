-- MBIE-derived NZ entity record — storage
--
-- APPLY THIS FILE BY HAND. It is deliberately not under supabase/migrations/: this
-- repository forbids tracked schema there (operator decision, 2026-11-28;
-- scripts/check-migrations-private.mjs enforces it). Apply it with the Supabase SQL
-- editor or `psql` against the project, then set SUPABASE_URL and
-- SUPABASE_SERVICE_ROLE_KEY on the Worker.
--
-- The endpoint serves the newest `nz_entity_versions` row. Ingestion writes a new
-- version per pull and records what changed in `nz_entity_diff`. Nothing here is
-- written on the request path.
--
-- This is UNPUBLISHED infrastructure. Do not expose it publicly until the release
-- gate in docs/nz-entity-unpublished.md is satisfied.

create extension if not exists pgcrypto;

-- One immutable row per (nzbn, version). `record` is the normaliser's output,
-- including `freshness` and `licence`; it is never edited in place.
create table if not exists public.nz_entity_versions (
  nzbn            text        not null,
  version         bigint      not null check (version > 0),
  source_version  text,
  verified_at     timestamptz not null,
  payload_sha256  text        not null,
  record          jsonb       not null,
  created_at      timestamptz not null default now(),
  primary key (nzbn, version)
);

comment on table public.nz_entity_versions is
  'Immutable normalised MBIE-derived entity records. The endpoint reads the newest version; ingestion appends.';
comment on column public.nz_entity_versions.source_version is
  'The MBIE last-updated/version value the record was derived from; null when the source supplied none.';
comment on column public.nz_entity_versions.verified_at is
  'When ingestion read the source. Every non-null field in `record` is traceable to this read.';

create index if not exists nz_entity_versions_latest
  on public.nz_entity_versions (nzbn, version desc);

-- The diff log: which fields changed between two stored versions. This is the history
-- the plan says cannot be scraped, and it is the audit trail for a derived field.
create table if not exists public.nz_entity_diff (
  id              bigint      generated always as identity primary key,
  nzbn            text        not null,
  from_version    bigint,
  to_version      bigint      not null,
  source_version  text,
  changed_fields  text[]      not null,
  diff            jsonb       not null,
  created_at      timestamptz not null default now()
);

comment on table public.nz_entity_diff is
  'One row per ingested version that changed a field. A first version has from_version null and the changed fields of a new record.';

create index if not exists nz_entity_diff_by_nzbn
  on public.nz_entity_diff (nzbn, to_version desc);

-- One row per scheduled pull, so a silent ingestion stop is visible rather than
-- inferred from stale records.
create table if not exists public.nz_entity_ingest_runs (
  id             bigint      generated always as identity primary key,
  started_at     timestamptz not null,
  finished_at    timestamptz,
  nzbn_count     integer     not null default 0,
  changed_count  integer     not null default 0,
  error          text
);

comment on table public.nz_entity_ingest_runs is
  'Scheduled-pull audit. An error is recorded as text; a failed run must not look like a run that found no changes.';

-- Service-role only. RLS with no policies means an anon key cannot read the records;
-- the Worker uses the service-role key, which bypasses RLS. This is deliberate: the
-- product is a paid surface, not a public table.
alter table public.nz_entity_versions enable row level security;
alter table public.nz_entity_diff enable row level security;
alter table public.nz_entity_ingest_runs enable row level security;
