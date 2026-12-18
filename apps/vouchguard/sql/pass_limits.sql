-- #1079: the operator envelope's extra limits on an issued VouchGuard pass.
--
-- Hand-applied, like apps/hosted/sql/pass_registrations.sql. The app is deployed before this file is
-- applied; a read that selects a column the project does not have answers PostgREST 42703, which the
-- dashboard prints as machine detail instead of a generic failure. Apply this once to the VouchGuard
-- Supabase project the Worker already talks to (dtfvyvhziduhkkazpblb).
--
-- No new table: the pass row is the source of limits, and settlements are read from public.events.

alter table public.vouchguard_passes
  add column if not exists max_total_usdc numeric(20, 6);

alter table public.vouchguard_passes
  add column if not exists allowed_networks text[];

-- The dashboard's cap-lowering and revoke controls write owner-scoped PATCHes. Both are restricted to
-- the row's owner, and neither can change owner_id: the policy's USING and WITH CHECK name the session.
drop policy if exists "vouchguard_passes_update_own" on public.vouchguard_passes;
create policy "vouchguard_passes_update_own"
  on public.vouchguard_passes for update
  to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

grant update on public.vouchguard_passes to authenticated;
