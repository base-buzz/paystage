-- arena_beacons — the row a signed daily activity beacon writes.
--
-- Applied BY HAND. This file is committed so a reviewer can see the shape, not so a deploy runs it: the app never
-- executes DDL. It is deliberately NOT under `supabase/migrations/`, because the operator decided on 2026-11-28 that
-- schema migrations are not published in this repository, and `scripts/check-migrations-private.mjs` fails CI if any
-- path under `supabase/` is tracked. Paste this into the private migration stream instead.
--
-- The two unique constraints are the whole replay defence:
--   * `arena_beacons_player_nonce_key` rejects the same signed nonce twice;
--   * `arena_beacons_player_day_key` enforces one activity beacon per player per UTC day.
-- A single INSERT either credits the points or returns 409; no read-then-write check can race.
--
-- Stored fields: player (a player-chosen handle), day (UTC date), points, nonce, created_at, and — for the public
-- opening entry added in #718 — the server's issued_at and signature. The daily beacon leaves the last two null.
-- NOT stored: IP address, user agent, wallet address, email, request id. The handle is not any of those, and the
-- beacon verifier refuses values shaped like a wallet, an email or an IP literal.

create table if not exists public.arena_beacons (
  id          bigint generated always as identity primary key,
  player      text        not null,
  day         date        not null,
  points      integer     not null check (points >= 0 and points <= 10000),
  nonce       text        not null,
  issued_at   timestamptz,
  signature   text,
  created_at  timestamptz not null default now(),
  constraint arena_beacons_player_nonce_key unique (player, nonce),
  constraint arena_beacons_player_day_key   unique (player, day)
);

-- Service role only. RLS on with no policy means anon/authenticated reads see zero rows.
alter table public.arena_beacons enable row level security;
