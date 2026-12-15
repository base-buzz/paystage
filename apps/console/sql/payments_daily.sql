-- payments_daily — the dashboard's daily aggregate as a materialised view (#1138, plan §8.3).
--
-- **NOT APPLIED.** This file is the operator's source of truth for the private migration stream, like
-- every file in this directory: the app never executes DDL, and `supabase/` stays untracked
-- (`scripts/check-migrations-private.mjs`). It was written and reviewed here, not run against any
-- database. The console reads `public.events` directly until it is applied (see the BFF note below).
--
-- **Why a materialised view and not a cron-filled table** (plan §8.3, accepted): `computed_at` is
-- computed *inside* the view, so the UI reads freshness from the same query as the numbers and a
-- stale card cannot claim to be fresh. A plain table refreshed by a cron freezes silently.
--
-- **pg_cron is refused.** We already have a scheduler that records proof; a second, silent one
-- re-creates the failure of a schedule that disagrees with the thing it schedules. The hourly proof
-- job refreshes this view, and the absence of its proof event is itself the alarm.
--
-- **The refresh statement the hourly job runs:**
--     refresh materialized view concurrently public.payments_daily;
-- CONCURRENTLY needs the unique index below; without it Postgres refuses the statement.
--
-- **The BFF does not read this view yet.** `GET /api/admin/overview` currently reads a bounded,
-- narrow select over `public.events` (PostgREST refuses aggregate functions on the deployed REST
-- surface — `PGRST123`). When this view is applied, the reader swaps to it; the payload already
-- carries `computed_at` per card, so the contract does not change.

create materialized view if not exists public.payments_daily as
select
  (e.ts at time zone 'utc')::date as day,
  count(*) filter (where e.decision = 'pay') as calls,
  count(*) filter (where e.decision = 'settled') as paid_calls,
  count(*) filter (where e.decision = 'do_not_pay') as refusals,
  coalesce(sum(e.amount_usdc) filter (where e.decision = 'settled'), 0)::numeric as usdc,
  count(distinct e.payer) filter (where e.decision = 'settled') as distinct_payers,
  percentile_cont(0.5) within group (order by e.latency_ms)
    filter (where e.decision = 'settled') as p50_latency,
  date_trunc('minute', now()) as computed_at
from public.events e
group by 1
with data;

-- Required by REFRESH MATERIALIZED VIEW CONCURRENTLY.
create unique index if not exists payments_daily_day_key on public.payments_daily (day);

comment on materialized view public.payments_daily is
  'Daily payments aggregate for admin.paystage.xyz (#1138). computed_at is the refresh instant, inside the view. Refreshed by the hourly proof job, never pg_cron.';

-- The view is readable only by the service role, exactly like the loop views.
revoke all on public.payments_daily from anon, authenticated;
grant select on public.payments_daily to service_role;
