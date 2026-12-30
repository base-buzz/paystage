-- RecordSeal catalogue manifest schema (Z440 opsloop Postgres, schema `recordseal`).
--
-- One row per source per county/jurisdiction. The catalogue is the public-facing
-- map of what RecordSeal can source; it is separate from the internal graph
-- catalog (`recordseal.source_catalog`, #2163) because it carries the public
-- access/terms/staging facts and FIPS jurisdiction keys.
--
-- Apply once to the local opsloop database (idempotent):
--
--   psql "postgresql://postgres@127.0.0.1:5432/opsloop" -v ON_ERROR_STOP=1 \
--     -f apps/recordseal/catalog/001_catalogue.sql
--
-- Rows are loaded from manifest.jsonl by `node apps/recordseal/catalog/load.mjs`
-- and validated by `node apps/recordseal/catalog/check.mjs`.
--
-- Field notes:
--   * fips is a 2-digit state FIPS or 5-digit county FIPS; null when no single
--     code applies (federal/national sources, multi-county cities). fips_note
--     explains the null and multi-county cases.
--   * crawlable_without_login is an ACCESS fact (public, no account/login);
--     licence restrictions live in licence_status/licence_summary. A source
--     whose terms forbid automated access is still login-free but flagged.
--   * snapshot_sha256 is the SHA-256 of the staged snapshot file (full source
--     where staged, otherwise the slice). It is nullable for candidates and for
--     multi-file directories, where snapshot_note says why.
--   * last_fetched is the time the staged snapshot (or slice) was retrieved.
--   * licence_status values:
--       approved_for_staging   - terms read and a licence record approved it
--       staged_flagged_review  - terms read; a clause needs case-by-case review
--       skipped_terms_conflict - terms forbid automated access/commercial reuse
--       citable_not_reviewed   - licence evidence saved but no register record yet
--       terms_not_read         - no terms page captured
--       licence_unknown        - no licence metadata/terms found
--       unresolved             - metadata conflict or JS-rendered terms unread

create schema if not exists recordseal;

comment on schema recordseal is
  'Recordseal local entity graph, source catalog, immutable raw records and ingest job state (Z440 opsloop Postgres).';

create table if not exists recordseal.catalogue (
  source_id                 text        not null,
  jurisdiction              text        not null,
  jurisdiction_level        text        not null
                                        check (jurisdiction_level in ('state', 'county', 'city', 'federal')),
  fips                      text
                                        check (fips is null or fips ~ '^[0-9]{2}([0-9]{3})?$'),
  fips_level                text
                                        check (fips_level is null or fips_level in ('state', 'county')),
  fips_note                 text,
  category                  text        not null
                                        check (category in ('property', 'court', 'traffic', 'municipal', 'sanctions', 'health', 'corporate_registry', 'employment')),
  source_name               text        not null,
  url                       text        not null
                                        check (url ~ '^https?://'),
  access_method             text        not null
                                        check (access_method in ('socrata-api', 'http-bulk', 'api', 'archive-org-bulk', 'portal-download')),
  format                    text        not null
                                        check (format in ('csv', 'csv.bz2', 'json', 'tgz', 'zip', 'sql', 'text')),
  update_frequency          text        not null
                                        check (update_frequency in ('annual', 'quarterly', 'monthly', 'weekly', 'daily', 'irregular', 'unknown')),
  terms_url                 text        not null
                                        check (terms_url ~ '^https?://'),
  licence_summary           text        not null
                                        check (length(btrim(licence_summary)) > 0),
  licence_status            text        not null
                                        check (licence_status in ('approved_for_staging', 'staged_flagged_review', 'skipped_terms_conflict', 'citable_not_reviewed', 'terms_not_read', 'licence_unknown', 'unresolved')),
  crawlable_without_login   boolean     not null,
  staged_status             text        not null
                                        check (staged_status in ('staged', 'slice_staged', 'candidate_not_staged', 'skipped')),
  row_count                 bigint
                                        check (row_count is null or row_count >= 0),
  row_count_note            text,
  last_fetched              timestamptz not null,
  snapshot_sha256           text
                                        check (snapshot_sha256 is null or snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  snapshot_path             text,
  snapshot_bytes            bigint
                                        check (snapshot_bytes is null or snapshot_bytes >= 0),
  slice_path                text,
  slice_sha256              text
                                        check (slice_sha256 is null or slice_sha256 ~ '^[0-9a-f]{64}$'),
  slice_rows                integer
                                        check (slice_rows is null or slice_rows >= 0),
  snapshot_note             text,
  provenance                text        not null
                                        check (length(btrim(provenance)) > 0),
  notes                     text,
  updated_at                timestamptz not null default now(),
  primary key (source_id, jurisdiction),
  constraint catalogue_fips_pair
    check ((fips is null) = (fips_level is null)),
  constraint catalogue_staged_has_hash_or_note
    check (staged_status not in ('staged', 'slice_staged') or snapshot_sha256 is not null or snapshot_note is not null),
  constraint catalogue_skipped_is_conflict
    check (staged_status <> 'skipped' or licence_status = 'skipped_terms_conflict')
);

comment on table recordseal.catalogue is
  'RecordSeal public catalogue manifest: one row per source per county/jurisdiction with access, terms, staging, row count, fetch date and snapshot hash.';
comment on column recordseal.catalogue.source_id is
  'Stable source slug; unique per jurisdiction (primary key is source_id + jurisdiction).';
comment on column recordseal.catalogue.jurisdiction is
  'Human jurisdiction label, e.g. New York State, Cook County, Illinois, United States (federal).';
comment on column recordseal.catalogue.fips is
  '2-digit state or 5-digit county FIPS; null when no single code applies (see fips_note).';
comment on column recordseal.catalogue.category is
  'Catalogue category: property, court, traffic, municipal, sanctions, health, corporate_registry, employment.';
comment on column recordseal.catalogue.staged_status is
  'staged (full snapshot), slice_staged (sample/slice only), candidate_not_staged, or skipped (terms conflict).';
comment on column recordseal.catalogue.snapshot_sha256 is
  'SHA-256 of the staged snapshot file (full source where staged, else the slice); null for candidates/multi-file directories with snapshot_note.';
comment on column recordseal.catalogue.last_fetched is
  'Time the staged snapshot or slice was retrieved (UTC).';
comment on column recordseal.catalogue.crawlable_without_login is
  'True when the public source can be fetched without an account/login; licence restrictions are in licence_status/licence_summary.';

create index if not exists catalogue_by_fips
  on recordseal.catalogue (fips);
create index if not exists catalogue_by_category
  on recordseal.catalogue (category);
create index if not exists catalogue_by_staged_status
  on recordseal.catalogue (staged_status);
create index if not exists catalogue_by_source
  on recordseal.catalogue (source_id);
