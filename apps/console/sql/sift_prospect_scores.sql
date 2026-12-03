-- Sift dashboard: the operator's prospect scores (#668).
--
-- One row per prospect host. The row is written only by POST /api/sift/prospects/:host/score,
-- through `upsertRow` in apps/console/src/lib/supabase.ts, after the SIWE session gate in
-- apps/console/src/lib/sift-auth.ts has passed.
--
-- Paste this into the private migration stream. `scripts/check-migrations-private.mjs` keeps
-- `supabase/` out of the tracked tree; this copy is the operator's source of truth.
--
-- RLS is on with no policy: the table is readable and writable only by the service role. A browser
-- never talks to this table directly, and an anon key cannot read the operator's judgements.

create table if not exists public.sift_prospect_scores (
  host text primary key,
  score smallint not null check (score between 0 and 5),
  updated_at timestamptz not null default now(),
  updated_by text not null
);

comment on table public.sift_prospect_scores is
  'Private Sift prospect scores (#668). One row per host; a missing row means unscored, never zero.';

alter table public.sift_prospect_scores enable row level security;

-- Deliberately no policy. The service role bypasses RLS; every other role reads zero rows.
