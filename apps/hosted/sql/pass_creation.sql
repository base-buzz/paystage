-- Pass creation (#1069): issuer keys and minted pass artifacts.
--
-- APPLY THIS FILE BY HAND. Like pass_registrations.sql it is deliberately not under
-- supabase/migrations/ (scripts/check-migrations-private.mjs forbids tracked schema there).
--
-- Two tables, because the two facts have different lifetimes:
--   * pass_issuer_keys — a business's bearer key, stored only as SHA-256 so a dump leaks no usable
--     credential. `revoked_at` is checked on every mint, which is what makes revocation take effect
--     without a deploy. The plaintext key is shown once by bin/pass-issuer-key.mjs.
--   * pass_artifacts — one signed .pkpass per (pass type, serial), base64 so the bytes round-trip
--     exactly (the manifest hashes and the signature depend on it). The pass web service's
--     GET /v1/passes/:passTypeId/:serial reads this table through the same service role.
--
-- Both are service-role only. No anon grant: an issuer list or an unissued pass is not public.

create table if not exists public.pass_issuer_keys (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  -- The principal this key may mint for. Null is a rendering key that may present any verified
  -- mandate; a bound key is refused when the mandate names someone else.
  principal  text,
  key_sha256 text not null unique check (key_sha256 ~ '^[0-9a-f]{64}$'),
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

comment on table public.pass_issuer_keys is
  'One business issuer key per row. key_sha256 is the SHA-256 of the bearer token; the token is never stored. principal binds it to one mandate principal.';
comment on column public.pass_issuer_keys.principal is
  'The mandate principal this key may mint for. Null = not bound (any verified mandate).';
comment on column public.pass_issuer_keys.revoked_at is
  'Set by bin/pass-issuer-key.mjs revoke. The mint route checks it on every request, so revocation needs no deploy.';

create table if not exists public.pass_artifacts (
  pass_type_identifier text not null,
  serial_number        text not null,
  issuer_key_id        uuid references public.pass_issuer_keys (id) on delete set null,
  holder_sha256        text not null check (holder_sha256 ~ '^[0-9a-f]{64}$'),
  bytes_b64            text not null,
  content_type         text not null default 'application/vnd.apple.pkpass',
  created_at           timestamptz not null default now(),
  last_modified        timestamptz not null default now(),
  primary key (pass_type_identifier, serial_number)
);

comment on table public.pass_artifacts is
  'One minted .pkpass per pass type and serial. bytes_b64 is the exact signed archive; the pass web service serves it by serial.';
comment on column public.pass_artifacts.holder_sha256 is
  'sha256(<salt>:<lower-cased holder address>). The address itself is never stored; it exists only between the request and the mail relay.';

create index if not exists pass_artifacts_by_issuer
  on public.pass_artifacts (issuer_key_id, created_at desc);

alter table public.pass_issuer_keys enable row level security;
alter table public.pass_artifacts enable row level security;

revoke all on public.pass_issuer_keys from anon, authenticated;
revoke all on public.pass_artifacts from anon, authenticated;
grant select, insert, update, delete on public.pass_issuer_keys to service_role;
grant select, insert, update, delete on public.pass_artifacts to service_role;
