-- admin_attention — the ATTENTION → response ledger (#1848).
--
-- Applied BY HAND like every file in this directory: the app never executes DDL.
--   psql "$SUPABASE_DB" -f apps/console/sql/admin_attention.sql
--
-- One row is an **attention event**: the classified reason, the one action chosen for it
-- (row | job | cos), and the result. The console raises the event when the overview is rendered
-- (`apps/console/src/lib/admin-attention-store.ts`); the host-side responder
-- (`scripts/attention-response.mjs`) applies the action and writes `row_id`/`row_state` or
-- `job_ok` back. The Now tab links the row from the same row, so "the card says a row was filed"
-- and "the row exists" cannot drift apart.
--
-- Reasons are deduped by `dedupe_key` while open, so a persistent quiet surface files one row, not
-- one per page view. `status` is the lifecycle: pending → filed (row) · done (job) · queued (cos)
-- · failed (an action the host could not apply; the error is kept).
--
-- Service role only. RLS on with no policy means anon/authenticated read zero rows.

create table if not exists public.admin_attention (
  id            bigserial    primary key,
  dedupe_key    text         not null,
  class         text         not null check (class in ('config_missing', 'source_stale', 'true_quiet', 'incident')),
  action        text         not null check (action in ('row', 'job', 'cos')),
  surface       text,
  summary       text         not null,
  title         text,
  source        text,
  done_when     text,
  property      text,
  message       text,
  job           text,
  job_ok        boolean,
  row_id        bigint,
  row_state     text,
  error         text,
  status        text         not null default 'pending' check (status in ('pending', 'filed', 'done', 'queued', 'failed', 'deduped')),
  recorded_at   timestamptz  not null default now()
);

create index if not exists admin_attention_key_idx on public.admin_attention (dedupe_key, recorded_at desc);
create index if not exists admin_attention_recorded_idx on public.admin_attention (recorded_at desc);
-- At most one open (not failed) response per dedupe key: the surface-dedupe rule enforced by the store.
create unique index if not exists admin_attention_open_key
  on public.admin_attention (dedupe_key)
  where status in ('pending', 'filed', 'done', 'queued', 'deduped');

comment on table public.admin_attention is
  'ATTENTION → response ledger (#1848): one classified reason, one action (row/job/cos), the result; the Now tab links row_id+row_state. Service role only.';

alter table public.admin_attention enable row level security;

revoke all on public.admin_attention from anon, authenticated, public;
grant select, insert, update, delete on public.admin_attention to service_role;
grant usage, select on sequence public.admin_attention_id_seq to service_role;
