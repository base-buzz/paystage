-- #1306: owner-scoped, terminal revocation for a VouchGuard pass.
--
-- Hand-applied, like the other VouchGuard SQL. The app degrades safely before it is applied: the
-- revoke PATCH tries `revocation_statement`, and when PostgREST answers that the column does not
-- exist it retries `revoked_at` alone, which is the column the scan and .pkpass download already read.
--
-- The statement is signed by the Worker (HMAC-SHA-256 over canonical JSON naming the pass serial,
-- owner and revoke instant) and stored verbatim. The trigger is the database-level half of "a revoke
-- is terminal": even an owner-scoped PATCH from another client cannot move or clear the first
-- revoked_at, or rewrite the statement that explains it.

alter table public.vouchguard_passes
  add column if not exists revocation_statement jsonb;

-- Only the owner may update a row, and the update cannot change the owner. This policy is additive
-- with the rest of the dashboard's writes; if an earlier migration already created it, recreate with
-- the same definition.
drop policy if exists "vouchguard_passes_update_own" on public.vouchguard_passes;
create policy "vouchguard_passes_update_own"
  on public.vouchguard_passes for update
  to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

grant update (revoked_at, revocation_statement) on public.vouchguard_passes to authenticated;

create or replace function public.vouchguard_passes_revocation_terminal()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.revoked_at is not null then
    if new.revoked_at is null or new.revoked_at is distinct from old.revoked_at then
      raise exception 'a revoke is terminal: revoked_at cannot be changed from %', old.revoked_at
        using errcode = '23514';
    end if;
    if new.revocation_statement is distinct from old.revocation_statement then
      raise exception 'a revoke is terminal: revocation_statement cannot be changed'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists vouchguard_passes_revocation_terminal on public.vouchguard_passes;
create trigger vouchguard_passes_revocation_terminal
  before update on public.vouchguard_passes
  for each row execute function public.vouchguard_passes_revocation_terminal();
