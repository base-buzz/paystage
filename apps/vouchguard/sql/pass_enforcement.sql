-- #1319 / #1111 / #997: the pass enforcement fields, mandate link and per-pass spend ledger.
-- Written, not applied by the lane; apply by hand like the other vouchguard SQL files.

alter table public.vouchguard_passes
  add column if not exists max_total_usdc numeric(20, 6)
    check (max_total_usdc is null or max_total_usdc > 0);

alter table public.vouchguard_passes
  add column if not exists allowed_networks text[] not null default '{}';

alter table public.vouchguard_passes
  add column if not exists mandate_serial text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'vouchguard_passes_mandate_serial_shape'
  ) then
    alter table public.vouchguard_passes
      add constraint vouchguard_passes_mandate_serial_shape check (
        mandate_serial is null
        or mandate_serial = 'no-mandate'
        or mandate_serial ~ '^vch_[A-Za-z0-9_-]{22,64}$'
      );
  end if;
end $$;

-- Existing rows are explicitly no-mandate rather than an ambiguous null.
update public.vouchguard_passes
  set mandate_serial = 'no-mandate'
  where mandate_serial is null;

create table if not exists public.vouchguard_pass_ledger (
  id            bigserial primary key,
  pass_id       uuid not null references public.vouchguard_passes (id) on delete cascade,
  at            timestamptz not null,
  amount_atomic numeric(38, 0) not null check (amount_atomic >= 0),
  outcome       text not null check (outcome in ('allowed', 'refused')),
  payee         text,
  network       text,
  asset         text,
  rule          text,
  request_id    text,
  tx            text,
  created_at    timestamptz not null default now()
);

create index if not exists vouchguard_pass_ledger_pass_at_idx
  on public.vouchguard_pass_ledger (pass_id, at asc);

alter table public.vouchguard_pass_ledger enable row level security;

drop policy if exists "vouchguard_pass_ledger_select_own" on public.vouchguard_pass_ledger;
create policy "vouchguard_pass_ledger_select_own"
  on public.vouchguard_pass_ledger for select
  to authenticated
  using (
    exists (
      select 1 from public.vouchguard_passes p
      where p.id = pass_id and p.owner_id = (select auth.uid())
    )
  );

revoke all on public.vouchguard_pass_ledger from anon;
grant select on public.vouchguard_pass_ledger to authenticated;
grant usage, select on sequence public.vouchguard_pass_ledger_id_seq to authenticated;
