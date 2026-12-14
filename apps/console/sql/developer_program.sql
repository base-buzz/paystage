-- Developer program: SIWE membership and app records (#1171).
--
-- APPLY THIS FILE BY HAND. It is deliberately not under `supabase/migrations/`: this repository
-- forbids tracked schema there (scripts/check-migrations-private.mjs). Paste it into the private
-- migration stream, then configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the console.
--
-- Membership is stored server-side against the wallet address, not only in the sealed session
-- cookie. There is no contact field and no password column: SIWE is the only identity.
--
-- RLS is enabled with no policy on both tables, so an anon key reads and writes nothing; the console
-- uses the service-role key through apps/console/src/lib/supabase.ts.

create table if not exists public.developer_members (
  address     text        primary key check (address ~ '^0x[0-9a-f]{40}$'),
  created_at  timestamptz not null default now()
);

comment on table public.developer_members is
  'Developer program membership (#1171). One row per wallet address that signed in and joined.';

create table if not exists public.developer_apps (
  id          text        primary key check (id ~ '^[0-9a-f]{24}$'),
  address     text        not null references public.developer_members(address) on update cascade,
  property    text        not null check (property in (
                'paystage.xyz', '402board.com', 'intel402.xyz',
                'the402pump.fun', 'vouchguard.app', 'mint402.xyz'
              )),
  name        text        not null check (char_length(name) between 1 and 60),
  key_prefix  text        not null,
  key_hash    text        not null unique,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);

comment on table public.developer_apps is
  'The caller''s app records (#1171), scoped to one property each. A row is never deleted; revocation sets revoked_at.';
comment on column public.developer_apps.key_hash is
  'SHA-256 of the app key. The full key is returned once at creation and is never stored in plaintext.';
comment on column public.developer_apps.key_prefix is
  'The displayed prefix of the app key (psk_ plus the first 8 hex characters), never the whole key.';
comment on column public.developer_apps.revoked_at is
  'When the owner revoked the app; null means active. Revoked rows stay listed with their state.';

create index if not exists developer_apps_by_owner
  on public.developer_apps (address, property, created_at desc);

create index if not exists developer_apps_active
  on public.developer_apps (address, created_at desc)
  where revoked_at is null;

alter table public.developer_members enable row level security;
alter table public.developer_apps enable row level security;
