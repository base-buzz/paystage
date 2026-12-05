-- Apple Wallet pass registration store (#719)
--
-- APPLY THIS FILE BY HAND. It is deliberately not under supabase/migrations/: this repository forbids
-- tracked schema there (scripts/check-migrations-private.mjs enforces it). Apply it with the Supabase SQL
-- editor or `psql` against the project, then set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the Worker
-- (the pass web service reuses the same bindings as the mandate store).
--
-- One row per (device, pass type, serial): the device's push token and the tag the web service compares
-- to Wallet's `passesUpdatedSince` and to the `Last-Modified` header. A `push_token` is a device
-- credential; it is never logged and never leaves the server except to APNs.

create table if not exists public.pass_registrations (
  device_library_identifier text        not null,
  pass_type_identifier      text        not null,
  serial_number             text        not null,
  push_token                text        not null,
  updated_tag               text        not null,
  updated_at                timestamptz not null default now(),
  created_at                timestamptz not null default now(),
  primary key (device_library_identifier, pass_type_identifier, serial_number)
);

comment on table public.pass_registrations is
  'One Apple Wallet device subscription to one pass serial. The triple is the key; re-registration refreshes the push token and tag.';
comment on column public.pass_registrations.updated_tag is
  'The opaque tag Wallet sends back as passesUpdatedSince. ISO 8601 in this implementation.';
comment on column public.pass_registrations.push_token is
  'The APNs device token. A credential: never log it, never return it from the route, never commit a fixture containing it.';

create index if not exists pass_registrations_by_pass
  on public.pass_registrations (pass_type_identifier, serial_number);

create index if not exists pass_registrations_by_device
  on public.pass_registrations (device_library_identifier, pass_type_identifier, updated_tag);

-- Service-role only. The Worker reads and writes with the service-role key, which bypasses RLS; an anon
-- key cannot enumerate which devices subscribe to which passes.
alter table public.pass_registrations enable row level security;
