-- RecordSeal licence-check register (Supabase, public.recordseal_license_checks).
--
-- Hand-applied, like every file under apps/*/sql/ (tracked schema under
-- supabase/migrations/ is forbidden by scripts/check-migrations-private.mjs).
-- Apply to the PayStage Supabase project:
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f apps/recordseal/sql/002_license_checks.sql
--
-- The rows are loaded from apps/recordseal/sql/licence_checks.jsonl by
-- `node apps/recordseal/sql/load-license-checks.mjs` (idempotent upsert).
--
-- Design notes (Recordseal plan §3.2, §4, §6; docs/specs/recordseal-nz-practice.md §4):
--   * One row per source/dataset/licence version. `licence_id` is the stable text id
--     copied into every receipt's compact `licence_check` and into recordseal_receipts;
--     a terms change appends a new row with a new version/licence_id.
--   * The row is the authority for the licence gate: status = 'approved' is the only
--     state that permits a saleable receipt. practice_only, approved_for_staging,
--     staged_flagged_review, skipped, needs_review, expired, failed and unclear all
--     fail closed in the API gate.
--   * `terms_sha256` is the SHA-256 of the saved verbatim terms file; `terms_snapshot`
--     holds the saved exact quote(s). `automated_access_verdict` records whether the
--     terms permit automated access (allowed / allowed_with_conditions / flagged_clause /
--     forbidden / unknown).
--   * Service-role only: RLS is enabled with NO policy, and anon/authenticated/public
--     have no privileges. The service role bypasses RLS; every other role reads zero
--     rows. The register is never publicly readable.

create table if not exists public.recordseal_license_checks (
  licence_id              text        primary key,
  source_id               text        not null check (btrim(source_id) <> ''),
  source_name             text        not null check (btrim(source_name) <> ''),
  dataset                 text        not null check (btrim(dataset) <> ''),
  source_class            text        not null check (btrim(source_class) <> ''),
  jurisdiction            text,
  source_url              text        check (source_url is null or source_url ~ '^https?://'),
  licence_name            text        not null check (btrim(licence_name) <> ''),
  version                 text        not null check (btrim(version) <> ''),
  terms_url               text        check (terms_url is null or terms_url ~ '^https?://'),
  terms_sha256            text        check (terms_sha256 is null or terms_sha256 ~ '^[0-9a-f]{64}$'),
  terms_snapshot          text,
  terms_file              text,
  terms_date_read         text,
  automated_access_verdict text       not null
                                      check (automated_access_verdict in ('allowed', 'allowed_with_conditions', 'flagged_clause', 'forbidden', 'unknown')),
  automated_access_notes  text,
  commercial_use          boolean,
  redistribution          boolean,
  derivative              boolean,
  attribution_required    boolean     not null default false,
  attribution_text        text,
  fees                    jsonb       not null default '{}'::jsonb check (jsonb_typeof(fees) = 'object'),
  findings                jsonb       not null default '[]'::jsonb check (jsonb_typeof(findings) = 'array'),
  final_decision          text,
  verdict                 text,
  status                  text        not null
                                      check (status in ('approved', 'practice_only', 'approved_for_staging', 'staged_flagged_review', 'skipped', 'needs_review', 'expired', 'failed', 'unclear')),
  review_status           text,
  flags                   jsonb       not null default '[]'::jsonb check (jsonb_typeof(flags) = 'array'),
  obligations             jsonb       not null default '[]'::jsonb check (jsonb_typeof(obligations) = 'array'),
  notes                   text,
  privacy_flags           jsonb       not null default '{}'::jsonb check (jsonb_typeof(privacy_flags) = 'object'),
  credit_reporting_flags  jsonb       not null default '{}'::jsonb check (jsonb_typeof(credit_reporting_flags) = 'object'),
  decided_by              text,
  decided_at              date,
  checked_at              timestamptz not null,
  review_at               timestamptz,
  expiry_at               timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),

  -- One row per source/dataset/licence version. A terms change appends a new row.
  constraint recordseal_license_checks_source_version_key unique (source_id, version),

  -- Every non-practice row must carry the terms URL and terms SHA-256; practice rows
  -- are explicitly unverified until the terms are read and saved.
  constraint recordseal_license_checks_terms_required
    check (status = 'practice_only' or (terms_url is not null and terms_sha256 is not null)),

  -- An approved (saleable) row requires a terms hash, URL, saved snapshot, version,
  -- commercial-use and redistribution permission, and valid review/expiry dates.
  constraint recordseal_license_checks_approved_complete
    check (
      status <> 'approved' or (
        terms_url is not null
        and terms_sha256 is not null
        and terms_snapshot is not null
        and btrim(version) <> ''
        and commercial_use is true
        and redistribution is true
        and review_at is not null
        and expiry_at is not null
        and expiry_at > review_at
        and automated_access_verdict in ('allowed', 'allowed_with_conditions')
      )
    ),

  -- Attribution text is mandatory when attribution is required.
  constraint recordseal_license_checks_attribution_text
    check (attribution_required = false or (attribution_text is not null and btrim(attribution_text) <> '')),

  -- A skipped source must not claim commercial use or redistribution.
  constraint recordseal_license_checks_skipped_not_permitted
    check (status <> 'skipped' or (commercial_use is false and redistribution is false))
);

comment on table public.recordseal_license_checks is
  'RecordSeal licence-check register: one row per source/dataset/licence version with terms URL, terms SHA-256, automated-access verdict, permits, status and review/expiry dates. Service role only (RLS on, no policy).';
comment on column public.recordseal_license_checks.licence_id is
  'Stable text row id copied into every receipt licence_check and recordseal_receipts; a terms change appends a new row with a new version/licence_id.';
comment on column public.recordseal_license_checks.terms_sha256 is
  'SHA-256 of the saved verbatim terms file; a change puts the source back into review and blocks it.';
comment on column public.recordseal_license_checks.terms_snapshot is
  'Saved exact terms quote(s) from the verbatim terms file.';
comment on column public.recordseal_license_checks.automated_access_verdict is
  'Automated-access verdict from the terms: allowed, allowed_with_conditions, flagged_clause, forbidden, or unknown (terms not read).';
comment on column public.recordseal_license_checks.status is
  'approved is the only state that permits a saleable receipt; practice_only, approved_for_staging, staged_flagged_review, skipped, needs_review, expired, failed and unclear fail closed.';
comment on column public.recordseal_license_checks.checked_at is
  'When the licence row was checked/decided (date-level precision for the initial register).';
comment on column public.recordseal_license_checks.review_at is
  'Next review due; required with expiry_at for an approved row.';
comment on column public.recordseal_license_checks.expiry_at is
  'Licence expiry; required with review_at for an approved row.';

create index if not exists recordseal_license_checks_source_idx
  on public.recordseal_license_checks (source_id, version desc);
create index if not exists recordseal_license_checks_status_idx
  on public.recordseal_license_checks (status);
create index if not exists recordseal_license_checks_automated_access_idx
  on public.recordseal_license_checks (automated_access_verdict);

-- Service-role only. RLS on with no policy means anon/authenticated reads see zero rows;
-- the service role bypasses RLS. Deliberately no policy.
alter table public.recordseal_license_checks enable row level security;

revoke all on table public.recordseal_license_checks from anon, authenticated, public;
grant select, insert, update, delete on table public.recordseal_license_checks to service_role;

-- Make PostgREST see the new table immediately.
notify pgrst, 'reload schema';
