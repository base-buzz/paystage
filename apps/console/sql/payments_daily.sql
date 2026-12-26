-- payments_daily — the dashboard's daily aggregate as a materialised view (#1138, plan §8.3).
--
-- Applied BY HAND like every file in this directory: the app never executes DDL, and `supabase/` stays
-- untracked (`scripts/check-migrations-private.mjs`).
--
-- **Why a materialised view and not a cron-filled table** (plan §8.3, accepted): `computed_at` is
-- computed *inside* the view, so a card reads freshness from the same query as the numbers and a
-- stale card cannot claim to be fresh. A plain table refreshed by a cron freezes silently.
--
-- **pg_cron is refused.** We already have a scheduler that records proof; a second, silent one
-- re-creates the failure of a schedule that disagrees with the thing it schedules. The hourly proof
-- job runs the refresh below, and the absence of its proof event is itself the alarm.
--
-- **The refresh statement the hourly job runs:**
--     refresh materialized view concurrently public.payments_daily;
-- CONCURRENTLY needs the unique index below; without it Postgres refuses the statement.
--
-- **`usdc_paid` is the `settled` decision, not `pay`.** `pay` is the guard's approval and carries no
-- amount; `settled` is the row that records the transfer. The first definition summed `pay` and
-- every day read 0.000000 USDC while 0.31 USDC had settled in the month — a zero that looked like a
-- measurement.
--
-- If this view exists from an earlier definition, drop and re-run this file: a materialised view
-- cannot be altered in place. It is derived data, so the drop is a rebuild, not a loss.
--
-- **The BFF does not read this view yet.** `GET /api/admin/overview` currently reads a bounded,
-- narrow select over `public.events` (PostgREST refuses aggregate functions on the deployed REST
-- surface — `PGRST123`). When this view is applied, the reader swaps to it; the payload already
-- carries `computed_at` per card, so the contract does not change.

create materialized view if not exists public.payments_daily as
select (e.ts at time zone 'UTC')::date                          as day,
       count(*)::int                                            as calls,
       count(*) filter (where e.decision = 'pay')::int          as paid_calls,
       count(*) filter (where e.decision = 'review')::int       as review_calls,
       count(*) filter (where e.decision = 'do_not_pay')::int   as refusals,
       coalesce(sum(e.amount_usdc) filter (where e.decision = 'settled'), 0)::numeric as usdc_paid,
       count(distinct e.payer) filter (where e.decision = 'settled')::int           as distinct_payers,
       percentile_cont(0.5) within group (order by e.latency_ms)::int             as p50_latency_ms,
       count(*) filter (where e.error_class is not null)::int                      as error_calls,
       now()                                                     as computed_at
  from public.events e
 group by 1;

-- CONCURRENTLY needs a unique index; without one the hourly refresh takes an exclusive lock on a view
-- the dashboard reads, which is how a refresh becomes a page outage.
create unique index if not exists payments_daily_day_idx on public.payments_daily (day);

comment on materialized view public.payments_daily is
  'Per-UTC-day payments aggregate for the admin overview. computed_at is the refresh time, read from the same row as the numbers.';

-- Grants: the console's service role reads the view; the anon key must not see operational aggregates.
revoke all on public.payments_daily from anon, authenticated;
grant select on public.payments_daily to service_role;
