-- marketplace_listings — the data marketplace directory (#1172).
--
-- One row per seller host, written only by POST /api/market/list (and the legacy /api/board/submit)
-- after the live gate passes: a readable x402 402 with a positive price, a network, and a payee
-- that resolves to a seller address. A refused submission writes `listed = false` with its reason,
-- so the directory can never keep showing a resource whose last probe failed the gate.
--
-- The marketplace takes no custody: `payee` is the seller's own address from the 402 challenge,
-- and buyer payments settle there directly. No buyer funds, balances or escrow exist in this table
-- or anywhere else in the marketplace.
--
-- Applied BY HAND. Paste this into the private migration stream; the app never executes DDL.
-- RLS is on with no policy: the service role writes and the server-side directory reads. A browser
-- never talks to this table directly.

create table if not exists public.marketplace_listings (
  host            text        primary key,
  listed          boolean     not null default true,
  reason          text,
  resource        text,
  origin          text,
  method          text        not null default 'GET',
  payee           text,
  network         text,
  asset           text,
  scheme          text,
  price_atomic    text,
  price_usd       text,
  challenge_bytes integer,
  discovery       jsonb       not null default '[]'::jsonb,
  probed_at       timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table public.marketplace_listings is
  '402board data marketplace listings (#1172). A listing is gated on a live 402 with a resolvable payee; the seller''s own payee takes the money and 402board takes no custody.';

create index if not exists marketplace_listings_listed_probed_at_idx
  on public.marketplace_listings (listed, probed_at desc);

alter table public.marketplace_listings enable row level security;
