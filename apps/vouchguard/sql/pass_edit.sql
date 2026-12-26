-- #1307: an owner may edit an active pass, and the policy cannot un-revoke a revoked row.
--
-- The live project (dtfvyvhziduhkkazpblb) already has an owner-scoped UPDATE policy applied from
-- apps/vouchguard/sql/pass_limits.sql (#1079): USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid()).
-- That policy also matches a revoked row, so the owner could PATCH revoked_at back to null and un-revoke it.
-- This file replaces it with an active-only policy. Hand-applied by the operator, like pass_limits.sql;
-- the lane does not apply migrations.
--
-- A future revoke (#1306) must write revoked_at through its own statement/RPC; this UPDATE policy only
-- allows edits while the row is active (revoked_at is null) and refuses a new row that is revoked or
-- owned by someone else. There is still no DELETE policy on the table.
drop policy if exists "vouchguard_passes_update_own" on public.vouchguard_passes;
create policy "vouchguard_passes_update_own"
  on public.vouchguard_passes for update
  to authenticated
  using (owner_id = (select auth.uid()) and revoked_at is null)
  with check (owner_id = (select auth.uid()) and revoked_at is null);

grant update on public.vouchguard_passes to authenticated;
