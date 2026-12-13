-- competitors — the curated watchtower registry, its immutable snapshots, and the change feed (#1182).
--
-- Applied BY HAND. This file is committed so a reviewer can see the shape, not so a deploy runs it: the app never
-- executes DDL. It is deliberately NOT under `supabase/migrations/`, because the operator decided on 2026-11-28 that
-- schema migrations are not published in this repository, and `scripts/check-migrations-private.mjs` fails CI if any
-- path under `supabase/` is tracked. Paste this into the private migration stream instead.
--
-- Three tables, one rule each:
--
--   competitors            the hand-seeded registry (cap 30, three tiers, the properties each one overlaps).
--   competitor_snapshots    an immutable capture: url, sha256 of the bytes, fetched_at, a short excerpt, and the
--                           semantic fragments the scanner extracted (needed to diff the NEXT capture). A unique
--                           (competitor_id, url, sha256) is the de-duplication: re-fetching unchanged bytes inserts
--                           nothing. UPDATE and DELETE are revoked from every client role and a trigger rejects them
--                           even for the service role, so a snapshot cannot be rewritten in place.
--   competitor_changes      an appended event only: field, before, after, classification A|B|C, the evidence URL and
--                           the snapshot sha it came from. Never updated; a correction is a new row on a later snapshot.
--
-- Grading carried in `classification`:
--   A  a dependency, tag or changelog we fetched ourselves.
--   B  their own notes (pricing block, endpoints, spec/version page we fetched).
--   C  a third party's statement — stored unverified and never asserted as fact in copy.

create table if not exists public.competitors (
  id          text        primary key,
  host        text        not null,
  name        text        not null,
  tier        smallint    not null check (tier between 1 and 3),
  cadences    text[]      not null default '{}',
  owned_by    text,
  properties  text[]      not null default '{}',
  active      boolean     not null default true,
  created_at  timestamptz not null default now()
);

comment on table public.competitors is
  'Hand-seeded competitor registry (#1182). Tier 1 measured sellers, tier 2 facilitators/discovery, tier 3 x402 Foundation roster (membership changes only). The scanner refuses a registry above 30 active rows.';

create table if not exists public.competitor_snapshots (
  id            bigint generated always as identity primary key,
  competitor_id text        not null references public.competitors(id) on delete restrict,
  url           text        not null,
  sha256        text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  fetched_at    timestamptz not null,
  excerpt       text        not null,
  fragments     jsonb       not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  constraint competitor_snapshots_identity unique (competitor_id, url, sha256)
);

comment on table public.competitor_snapshots is
  'Immutable fetch evidence (#1182): one row per (competitor, url, sha256). Same sha inserts nothing; changed bytes insert a new row. No UPDATE path exists.';

create table if not exists public.competitor_changes (
  id             bigint generated always as identity primary key,
  competitor_id  text        not null references public.competitors(id) on delete restrict,
  field          text        not null,
  before         text,
  after          text,
  classification text        not null check (classification in ('A', 'B', 'C')),
  -- C is a third party's statement: stored explicitly unverified so no reader has to infer it from the grade.
  unverified     boolean     generated always as (classification = 'C') stored,
  evidence_url   text        not null,
  snapshot_sha   text        not null check (snapshot_sha ~ '^[0-9a-f]{64}$'),
  seen_at        timestamptz not null,
  created_at     timestamptz not null default now(),
  -- Re-running the same fetch must not append the same event twice. A later snapshot is a new sha,
  -- so a genuine re-occurrence still appends.
  constraint competitor_changes_identity unique (competitor_id, field, snapshot_sha)
);

comment on table public.competitor_changes is
  'Append-only change events (#1182). field/before/after/classification, the evidence URL and the snapshot sha. A correction is a later event, never a patch.';

create index if not exists competitor_changes_competitor_seen_idx
  on public.competitor_changes (competitor_id, seen_at desc);

create index if not exists competitor_changes_classification_idx
  on public.competitor_changes (classification);

create index if not exists competitor_changes_seen_idx
  on public.competitor_changes (seen_at desc);

create index if not exists competitor_snapshots_competitor_fetched_idx
  on public.competitor_snapshots (competitor_id, fetched_at desc);

-- Service role only. RLS on with no policy means anon/authenticated reads see zero rows.
alter table public.competitors enable row level security;
alter table public.competitor_snapshots enable row level security;
alter table public.competitor_changes enable row level security;

-- Snapshot immutability is enforced twice: privileges (the REST surface cannot PATCH/DELETE) and a trigger (even the
-- table owner cannot rewrite a capture). "Never updates one" must not depend on the scanner remembering.
revoke update, delete on public.competitor_snapshots from anon, authenticated, service_role;
revoke update, delete on public.competitor_changes from anon, authenticated, service_role;

create or replace function public.competitor_snapshots_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'competitor_snapshots is append-only (#1182): % is not allowed', tg_op;
end;
$$;

drop trigger if exists competitor_snapshots_no_update on public.competitor_snapshots;
create trigger competitor_snapshots_no_update
  before update or delete on public.competitor_snapshots
  for each row execute function public.competitor_snapshots_immutable();

create or replace function public.competitor_changes_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'competitor_changes is append-only (#1182): % is not allowed', tg_op;
end;
$$;

drop trigger if exists competitor_changes_no_update on public.competitor_changes;
create trigger competitor_changes_no_update
  before update or delete on public.competitor_changes
  for each row execute function public.competitor_changes_append_only();
