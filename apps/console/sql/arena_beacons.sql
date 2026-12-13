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
-- opening entry added in #718 — the server's issued_at and signature. #1070 adds agent_key and wallet for the
-- per-key/per-wallet entry cap. The daily beacon leaves the last two nullable columns null.
-- NOT stored: IP address, user agent, email, request id. The handle is not any of those, and the beacon verifier
-- refuses values shaped like a wallet, an email or an IP literal.

create table if not exists public.arena_beacons (
  id          bigint generated always as identity primary key,
  player      text        not null,
  day         date        not null,
  points      integer     not null check (points >= 0 and points <= 10000),
  nonce       text        not null,
  issued_at   timestamptz,
  signature   text,
  -- #1070: the cap identity and (for a minted key) the wallet behind it. `agent_key` is a server-derived bucket
  -- (`wallet:<address>` or `source:<sha256>`); `wallet` is only present for a wallet key. Neither is an IP address.
  agent_key   text,
  wallet      text,
  created_at  timestamptz not null default now(),
  constraint arena_beacons_player_nonce_key unique (player, nonce),
  constraint arena_beacons_player_day_key   unique (player, day)
);

-- #1070: the per-key entry cap counts rows by `agent_key` inside the rolling window. The index makes that count a
-- bounded scan instead of a table scan; it is not a unique constraint because the cap is a window count, not a key.
create index if not exists arena_beacons_agent_key_created_at_idx
  on public.arena_beacons (agent_key, created_at);

-- Service role only. RLS on with no policy means anon/authenticated reads see zero rows.
alter table public.arena_beacons enable row level security;
