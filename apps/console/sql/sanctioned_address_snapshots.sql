-- Sanctioned-address refresh snapshots (#2112).
--
-- The address screen is data-resident, so the weekly workflow scripts/refresh-sanctioned-addresses.mjs
-- rebuilds packages/preflight/src/sanctioned-address-index.ts from OFAC SDN, EU FSF and the UK Sanctions
-- List and appends one line per successful run to docs/state/sanctions/address-refresh.jsonl. This table
-- is the queryable projection of that line: one row per list per refresh.
--
-- Only successful refreshes are recorded. A list that is unreadable, or an SDN address/entry count that
-- drops below the previous snapshot, aborts the run before either file is written, so there is no row.
-- The UN consolidated list is not fetched (0 addresses on 2026-12-26; the JSONL records unSkipped: true)
-- and therefore has no row here.
--
-- counted: addresses = distinct addresses in the generated index; clauses = Digital Currency Address
-- clauses (the SDN's 521 on 2026-12-26, which R952 reported as "addresses"); entries = SDN entries carrying
-- clauses, or entities carrying addresses for the EU/UK lists.
--
-- The JSONL is the source of truth the workflow compares against; this table is read-only for the service.
-- Paste this into the private migration stream, like the other files in this directory.

create table if not exists public.sanctioned_address_snapshots (
  id          bigint generated always as identity primary key,
  fetched_at  timestamptz not null,
  list        text not null check (list in ('ofac-sdn', 'eu-fsf-consolidated', 'uk-sanctions-list')),
  entries     integer check (entries is null or entries >= 0),
  addresses   integer not null check (addresses >= 0),
  clauses     integer check (clauses is null or clauses >= 0),
  list_date   date not null,
  sha256      text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes       bigint check (bytes is null or bytes > 0),
  source_url  text not null check (source_url ~ '^https://'),
  licence     text not null,
  ok          boolean not null default true,
  unique (fetched_at, list)
);

alter table public.sanctioned_address_snapshots enable row level security;

comment on table public.sanctioned_address_snapshots is
  'Address-list refresh snapshots (#2112), one row per list per successful SDN/EU/UK refresh; mirrors docs/state/sanctions/address-refresh.jsonl. The UN list is not fetched.';
comment on column public.sanctioned_address_snapshots.entries is
  'SDN entries carrying a Digital Currency Address clause, or entities carrying addresses for the EU/UK lists.';
comment on column public.sanctioned_address_snapshots.addresses is
  'Distinct addresses in the generated index for this list (the SDN had 514 on 2026-12-26).';
comment on column public.sanctioned_address_snapshots.clauses is
  'Digital Currency Address clauses (the SDN had 521 on 2026-12-26); null for EU/UK.';
