-- Wallet owner for VouchGuard passes (#1091).
--
-- Additive: `owner_wallet` sits beside `owner_id`, never instead of it. Existing rows keep `owner_wallet = null`, so the
-- magic-link path is unchanged while this migration is pending (and after it is applied).
--
-- Applied to project `dtfvyvhziduhkkazpblb` on 2026-12-14 and exercised in a rolled-back transaction:
--   owner wallet owns -> true, other wallet owns -> false
--   owner wallet rows -> 1, other wallet rows -> 0
--
-- **The argument is `$1`, not the bare name.** `lower(owner_wallet)` inside a SQL function resolves to the *column*
-- `public.vouchguard_passes.owner_wallet`, making the predicate `p.owner_wallet = lower(p.owner_wallet)` — true for every
-- row. That turned the boolean gate into "any live pass exists" and the row reader into "return every pass". The first
-- applied version had exactly that defect; `tests/wallet-owner-sql.test.mjs` now fails if it comes back.

alter table public.vouchguard_passes
  add column if not exists owner_wallet text
  check (owner_wallet is null or owner_wallet ~ '^eip155:8453:0x[0-9a-f]{40}$');

create index if not exists vouchguard_passes_owner_wallet_idx
  on public.vouchguard_passes (owner_wallet)
  where owner_wallet is not null;

-- The sign-in gate. One CAIP-10 account in, one boolean out: no row, no cap, no payee list.
-- `security definer` because the caller is `anon` and has no JWT. `search_path` is pinned so the function cannot be
-- redirected by a caller's schema. Only a live row counts: a revoked or expired pass is not a way in.
create or replace function public.vouchguard_wallet_owns_pass(owner_wallet text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.vouchguard_passes p
    where p.owner_wallet = lower($1)
      and p.revoked_at is null
      and p.expires_at > now()
  );
$$;

revoke all on function public.vouchguard_wallet_owns_pass(text) from public;
grant execute on function public.vouchguard_wallet_owns_pass(text) to anon, authenticated;

-- The wallet session's read. Returns only rows whose owner_wallet is the argument; the app filters again by the same
-- CAIP-10 id, the same two-layer rule the email list applies to owner_id.
create or replace function public.vouchguard_passes_for_owner_wallet(owner_wallet text)
returns setof public.vouchguard_passes
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select *
  from public.vouchguard_passes p
  where p.owner_wallet = lower($1)
  order by p.created_at desc;
$$;

revoke all on function public.vouchguard_passes_for_owner_wallet(text) from public;
grant execute on function public.vouchguard_passes_for_owner_wallet(text) to anon, authenticated;
