-- Account layer, #1631: the API key is the account; SIWE is the optional owner claim.
--
-- APPLY THIS FILE BY HAND after developer_program.sql. It is deliberately not under
-- `supabase/migrations/`: this repository forbids tracked schema there
-- (scripts/check-migrations-private.mjs). Paste it into the private migration stream, then give
-- the hosted Worker and the console the same SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
--
-- The durable record is an account created with its first key. The key is the credential (only
-- its SHA-256 hash is stored). SIWE is optional: `owner_address` is null until a signed SIWE
-- session claims the key, and is only ever set by that claim. Free allowances count per account;
-- usage rows name the account and the key prefix that made the call.

create table if not exists public.developer_accounts (
  id            text        primary key check (id ~ '^[0-9a-f]{24}$'),
  owner_address text        check (owner_address is null or owner_address ~ '^0x[0-9a-f]{40}$'),
  property      text        not null default 'paystage.xyz' check (property in (
                  'paystage.xyz', '402board.com', 'intel402.xyz',
                  'the402pump.fun', 'vouchguard.app', 'mint402.xyz'
                )),
  name          text        not null default 'api-key' check (char_length(name) between 1 and 60),
  key_prefix    text        not null,
  key_hash      text        not null unique,
  created_at    timestamptz not null default now(),
  claimed_at    timestamptz,
  rotated_at    timestamptz,
  revoked_at    timestamptz,
  check ((owner_address is null) = (claimed_at is null))
);

comment on table public.developer_accounts is
  'API-key accounts (#1631). One row is created with its key, with no session required.';
comment on column public.developer_accounts.owner_address is
  'The wallet that signed a SIWE claim for this account; null for an anonymous key. Never accepted from a request body.';
comment on column public.developer_accounts.key_hash is
  'SHA-256 of the current key. Rotation replaces it and invalidates the old key immediately.';
comment on column public.developer_accounts.key_prefix is
  'Displayed prefix of the current key (psk_ plus the first 8 hex characters), never the whole key.';
comment on column public.developer_accounts.revoked_at is
  'When the holder or owner revoked the account; null means active.';

create index if not exists developer_accounts_by_owner
  on public.developer_accounts (owner_address, created_at desc)
  where owner_address is not null;

create index if not exists developer_accounts_active
  on public.developer_accounts (created_at desc)
  where revoked_at is null;

create table if not exists public.developer_usage (
  id          bigint      generated always as identity primary key,
  account_id  text        not null references public.developer_accounts(id) on delete cascade,
  key_prefix  text        not null,
  path        text        not null,
  method      text        not null,
  status      integer     not null,
  decision    text        not null,
  occurred_at timestamptz not null default now()
);

comment on table public.developer_usage is
  'One row per call made with an API key (#1631), attributed to the account and the key prefix in use at the time. No IP, user agent or email is stored.';

create index if not exists developer_usage_by_account_day
  on public.developer_usage (account_id, occurred_at desc);

alter table public.developer_accounts enable row level security;
alter table public.developer_usage enable row level security;

-- Carry existing #1171 app keys into the account table. Those rows were created only under a
-- signed SIWE session, so the wallet that created one is its claim.
do $$
begin
  if to_regclass('public.developer_apps') is not null then
    insert into public.developer_accounts
      (id, owner_address, property, name, key_prefix, key_hash, created_at, claimed_at, revoked_at)
    select id, address, property, name, key_prefix, key_hash, created_at, created_at, revoked_at
    from public.developer_apps
    on conflict (id) do nothing;
  end if;
end $$;

-- Offers, #1635: one counter row per (offer, account), clicks and conversions kept apart.
-- An offer is never a market number; these counts are per account and are not summed into one.
create table if not exists public.developer_offer_counters (
  offer_id     text        not null,
  account_id   text        not null references public.developer_accounts(id) on delete cascade,
  clicks       integer     not null default 0 check (clicks >= 0),
  conversions  integer     not null default 0 check (conversions >= 0),
  updated_at   timestamptz not null default now(),
  primary key (offer_id, account_id)
);

comment on table public.developer_offer_counters is
  'Per-account offer interest (#1635): clicks and conversions for one offer id, never merged into a rate or a market total.';

alter table public.developer_offer_counters enable row level security;
