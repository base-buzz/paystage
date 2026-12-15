-- hosted_endpoints: the registry every hosted 402 endpoint is read from (#923 depends on it).
--
-- `apps/console/src/lib/hosted-registry.ts` selects `slug,price_micro_usd,handler,pay_to,network,created_at`, and
-- `/api/mint` registers a row here when a seller mints. **The table did not exist in the database on 2026-12-14** —
-- the registry code was written against it, the mint flow depends on it, and nothing had created it, so a mint would
-- have failed closed with no explanation. This file is that missing DDL.
--
-- Read and written by the service role only: RLS on, no policy, no anon access. `price_micro_usd` is an integer
-- because a price in micro-dollars must not be a float; `pay_to` is lower-cased on read, so it is stored as given.

create table if not exists public.hosted_endpoints (
  slug text primary key check (slug ~ '^[a-z0-9-]{1,64}$'),
  price_micro_usd bigint not null check (price_micro_usd >= 0),
  handler text not null,
  pay_to text not null,
  network text not null,
  created_at timestamptz not null default now()
);

alter table public.hosted_endpoints enable row level security;

comment on table public.hosted_endpoints is
  'Hosted x402 endpoints: what a slug costs, where it pays, and which handler serves it. Read by /operators and by the mint receipt.';
comment on column public.hosted_endpoints.price_micro_usd is
  'Price in micro-USDC (1e-6). Integer on purpose: a price must not be a float.';
