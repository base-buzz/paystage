-- registered_endpoints: externally registered (bring-your-own) x402 endpoints.
--
-- A row here records the seller's own endpoint URL, price, payTo, networks and metadata, plus the result of the one
-- probe made at registration. **These routes are not hosted and never proxied by us**: `/api/hosted/<slug>` reads only
-- `public.hosted_endpoints`, so a slug registered here cannot answer through our Worker. The seller's server answers
-- every challenge and serves every paid response.
--
-- Registration is not verification. `probe_status` / `probe_at` record what the endpoint answered on the day it was
-- probed; `probe_matched` says whether its 402 named the registered payTo. The listing prints "probed: answered 402 on
-- <date>" or "not probed", never "verified".
--
-- Paste this into the private migration stream, like the other files in this directory.

create table if not exists public.registered_endpoints (
  slug text primary key check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$'),
  service_name text,
  endpoint_url text not null check (endpoint_url ~* '^https?://'),
  method text not null default 'GET' check (method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
  price_micro_usd bigint not null check (price_micro_usd > 0),
  pay_to text not null,
  networks text[] not null check (cardinality(networks) > 0),
  tags text[] not null default '{}',
  example_url text not null check (example_url ~* '^https?://'),
  description text,
  parameters text,
  response_format text,
  response_example text,
  rate_limit text,
  source_url text,
  -- #1636: the API-key account that registered and manages this endpoint. Null is an unowned legacy row;
  -- a keyed request may only update or delete a row whose account_id matches its own key.
  account_id text,
  created_at timestamptz not null default now(),

  -- The one dated probe. Absence is `null`, not a pass.
  probe_status integer,
  probe_at timestamptz,
  probe_challenged boolean,
  probe_pay_to text,
  probe_network text,
  probe_amount_atomic text,
  probe_matched boolean,
  probe_detail text
);

-- #1636: keep an already-created production table in step with the CREATE above, and index the
-- owner-scoped read the seller management routes use.
alter table public.registered_endpoints add column if not exists account_id text;
create index if not exists registered_endpoints_account_idx
  on public.registered_endpoints (account_id, created_at desc)
  where account_id is not null;

alter table public.registered_endpoints enable row level security;

comment on table public.registered_endpoints is
  'Bring-your-own x402 endpoints registered by sellers (#1296). Recorded and probed only; never served through /api/hosted.';
comment on column public.registered_endpoints.endpoint_url is
  'The seller''s own endpoint URL. The endpoint stays on the seller''s server; we do not proxy it.';
comment on column public.registered_endpoints.probe_status is
  'HTTP status observed on the dated probe; null means no HTTP answer (not probed). A 402 is an observation, not verification.';
comment on column public.registered_endpoints.probe_matched is
  'Whether any accepts[] entry in the probed 402 named the registered payTo.';
comment on column public.registered_endpoints.account_id is
  'API-key account that owns this registration (#1636). The key is identity, not payment: it scopes read/update/delete; the seller''s x402 endpoint receives the payment.';

-- Deliberately no policy. The service role bypasses RLS; every other role reads zero rows.
