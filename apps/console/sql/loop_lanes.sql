-- #1744: the Lanes table's source — every `loop.items` row currently taken.
--
-- `loop.items` is not exposed on PostgREST (the loop schema stays closed), so the admin cannot list the
-- taken rows directly. This view exposes only what the Lanes table shows: the row id, title, repo, who
-- holds it, when it was taken and when the lease expires. It is restricted to `state = 'taken'`; a closed
-- or queued row is not a lane. Applied by the Master; until it exists the admin reports `view_missing`.
--
--   psql "$SUPABASE_DB" -f apps/console/sql/loop_lanes.sql
create or replace view public.loop_lanes as
select
  i.row_id as id,
  i.title as title,
  i.repo as repo,
  i.taken_by as taken_by,
  i.taken_at as taken_at,
  i.lease_expires_at as lease_expires_at
from loop.items i
where i.state = 'taken';

comment on view public.loop_lanes is
  'Admin Lanes table source (#1744): loop.items rows in state taken, read-only. Applied by the Master; absent = view_missing in the admin.';

grant select on public.loop_lanes to anon, authenticated, service_role;
