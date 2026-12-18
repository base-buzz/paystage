-- mint402 dataset snapshots (#1279).
--
-- A dataset mint stores the exact source body it inspected at mint (not a re-fetch), so later paid reads see stable
-- bytes and can advance through them with `?offset=` / `?range=`. The paid handler is `snapshot:<mint id>`; this table
-- is read and written only by the service role (RLS on, no policy).
--
-- The largest tier the storage holds is 10 MB = 10,485,760 bytes. The check constraint below is the database half of
-- that cap; `DATASET_MAX_BYTES` in apps/console/src/lib/mint/tier.ts is the application half, and a larger source is
-- refused before it is minted. The body is base64 in a text column so binary datasets survive the PostgREST JSON round
-- trip.
--
-- Paste this into the private migration stream, like the other files in this directory.

create table if not exists public.mint_snapshots (
  id text primary key check (id ~ '^[a-z0-9-]{1,64}$'),
  created_at timestamptz not null default now(),
  content_type text,
  rows integer check (rows is null or rows >= 0),
  bytes integer not null check (bytes > 0 and bytes <= 10485760),
  body_base64 text not null
);

alter table public.mint_snapshots enable row level security;

comment on table public.mint_snapshots is
  'Dataset snapshots captured at mint402 mint time (#1279); served in 64 KB range reads after settlement. Largest tier: 10 MB (10,485,760 bytes).';
comment on column public.mint_snapshots.body_base64 is
  'The exact source body captured at mint, base64-encoded; not a re-fetch of the live upstream.';
