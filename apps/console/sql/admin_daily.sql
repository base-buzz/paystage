-- admin_daily — one row per UTC day per metric, written by the hourly loop tick (#1328).
--
-- Applied BY HAND like every file in this directory: the app never executes DDL, and `supabase/` stays
-- untracked (`scripts/check-migrations-private.mjs`). Paste this into the private migration stream, or
-- run `psql "$SUPABASE_DB" -f apps/console/sql/admin_daily.sql`.
--
-- **Not a second source of truth.** Every metric is a snapshot of the reader the admin already trusts,
-- and the metric name says which one:
--
--   queue.state.<state>          loop API /telemetry · queue[] — `loop.items` grouped by state; the same
--                                query behind the Queue tab's "Open items by state" panel.
--   queue.oldest_claim_minutes   loop API /telemetry · merge_health.lanes.oldest_claim_minutes — the
--                                age of the oldest live claim (`loop.items` taken rows with an unexpired
--                                lease). Omitted on a day with no live claim: no claim is not zero minutes.
--   property.traffic.<domain>    `public.events` rows in the UTC day, grouped by property. The same
--                                `events` reader as the Traffic tab's window total (all four provenance
--                                labels, page views included); the six properties sum to that total.
--
-- The hourly loop tick calls `select public.admin_daily_capture();` (or
-- `with-secret supabase node scripts/admin-daily.mjs`). It snapshots the current UTC day and upserts
-- it, replacing today's queue-state rows so a state that emptied does not leave a ghost behind.
-- Historical days are not invented from today's state: only per-property traffic can be backfilled,
-- because `public.events` keeps the per-request rows while `loop.items` keeps only today's state.
--
-- Service role only. RLS on with no policy means anon/authenticated reads see zero rows; the two
-- functions are SECURITY DEFINER so the loop tick can read `loop.items` without exposing the loop
-- schema through PostgREST.

create table if not exists public.admin_daily (
  day          date             not null,
  metric       text             not null,
  value        double precision not null,
  captured_at  timestamptz      not null default now(),
  constraint admin_daily_day_metric_key primary key (day, metric)
);

create index if not exists admin_daily_day_idx on public.admin_daily (day desc);

comment on table public.admin_daily is
  'One row per UTC day per metric for admin chart series that cannot be derived from today''s state (#1328). Metrics: queue.state.<state>, queue.oldest_claim_minutes, property.traffic.<domain>. Service role only.';

alter table public.admin_daily enable row level security;

revoke all on public.admin_daily from anon, authenticated, public;
grant select, insert, update, delete on public.admin_daily to service_role;

-- Per-property traffic for a range of UTC days. Idempotent: every property is upserted for every day,
-- and a readable day with no event is a measured 0 (the six property rows share one stored procedure).
create or replace function public.admin_daily_capture_traffic(p_from date, p_to date)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_days integer;
begin
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'admin_daily_capture_traffic: invalid range %..%', p_from, p_to;
  end if;
  v_days := (p_to - p_from) + 1;
  if v_days > 90 then
    raise exception 'admin_daily_capture_traffic: range % days exceeds the 90-day backfill cap', v_days;
  end if;

  insert into public.admin_daily (day, metric, value, captured_at)
  select g.day::date,
         'property.traffic.' || p.property,
         coalesce(c.n, 0)::double precision,
         v_now
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as g(day)
    cross join (
      values ('402board.com'), ('paystage.xyz'), ('vouchguard.app'),
             ('intel402.xyz'), ('the402pump.fun'), ('mint402.xyz')
    ) as p(property)
    left join (
      select (e.ts at time zone 'UTC')::date as day,
             case
               when lower(e.tool) like 'intel402%' then 'intel402.xyz'
               when lower(e.tool) like 'vouchguard%' then 'vouchguard.app'
               when lower(e.tool) like 'mint%' then 'mint402.xyz'
               when lower(e.tool) like '402board%' or lower(e.tool) like 'board%' then '402board.com'
               when lower(e.tool) like 'arena%' or lower(e.tool) like 'the402pump%' or lower(e.tool) like 'pump%' then 'the402pump.fun'
               when lower(e.tool) like 'evaluate%' or lower(e.tool) like 'paid/%'
                 or lower(e.tool) like 'mcp%' or lower(e.tool) like 'x402%' or lower(e.tool) like 'guard%'
                 or lower(e.tool) like 'paystage%' or lower(e.tool) like 'mandate%' or lower(e.tool) like 'pass%'
                 or lower(e.tool) like 'verify%' or lower(e.tool) like 'receipt%'
                 or lower(e.tool) in ('nz_entity', 'screen', 'view') then 'paystage.xyz'
               -- apps/hosted is paystage.xyz and is the only writer to events for our API; an
               -- unrecognised tool stays attributed to it rather than in an unlabelled bucket.
               else 'paystage.xyz'
             end as property,
             count(*)::int as n
        from public.events e
       where e.ts >= (p_from::timestamp at time zone 'UTC')
         and e.ts < ((p_to + 1)::timestamp at time zone 'UTC')
       group by 1, 2
    ) c on c.day = g.day::date and c.property = p.property
  on conflict (day, metric) do update
    set value = excluded.value,
        captured_at = excluded.captured_at;

  return v_days * 6;
end;
$$;

comment on function public.admin_daily_capture_traffic(date, date) is
  'Writes property.traffic.<domain> rows for UTC days p_from..p_to from public.events (#1328). Idempotent; returns rows touched.';

-- Current-day snapshot: queue state mix, oldest live claim age, and today's per-property traffic.
create or replace function public.admin_daily_capture(p_day date default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_today date := (v_now at time zone 'UTC')::date;
  v_day date := coalesce(p_day, v_today);
  v_oldest double precision;
  v_rows integer;
begin
  if v_day <> v_today then
    raise exception
      'admin_daily_capture snapshots the current UTC day only (%); % is historical — only traffic can be backfilled (admin_daily_capture_traffic)',
      v_today, v_day;
  end if;

  -- Replace today's queue-state rows with this snapshot: a state that just emptied must not keep its
  -- earlier-hour value as a ghost in the same day.
  delete from public.admin_daily
   where day = v_day
     and metric like 'queue.state.%';

  insert into public.admin_daily (day, metric, value, captured_at)
  select v_day,
         'queue.state.' || s.state,
         s.n::double precision,
         v_now
    from (
      select state::text as state, count(*)::int as n
        from loop.items
       group by 1
    ) s
  on conflict (day, metric) do update
    set value = excluded.value,
        captured_at = excluded.captured_at;

  -- The oldest live claim, mirroring merge_health.lanes.oldest_claim_minutes: taken rows with an
  -- unexpired lease. No live claim is undefined, so the row is absent rather than 0.
  select max(extract(epoch from (v_now - i.taken_at)) / 60.0)::double precision
    into v_oldest
    from loop.items i
   where i.state = 'taken'
     and i.taken_at is not null
     and not (i.lease_expires_at is not null and i.lease_expires_at <= v_now);

  delete from public.admin_daily
   where day = v_day
     and metric = 'queue.oldest_claim_minutes';

  if v_oldest is not null then
    insert into public.admin_daily (day, metric, value, captured_at)
    values (v_day, 'queue.oldest_claim_minutes', round(v_oldest::numeric, 1)::double precision, v_now)
    on conflict (day, metric) do update
      set value = excluded.value,
          captured_at = excluded.captured_at;
  end if;

  perform public.admin_daily_capture_traffic(v_day, v_day);

  select count(*)::int into v_rows from public.admin_daily where day = v_day;
  return v_rows;
end;
$$;

comment on function public.admin_daily_capture(date) is
  'Snapshots the current UTC day into admin_daily: queue.state.<state>, queue.oldest_claim_minutes and property.traffic.<domain> (#1328).';

revoke all on function public.admin_daily_capture(date) from anon, authenticated, public;
revoke all on function public.admin_daily_capture_traffic(date, date) from anon, authenticated, public;
grant execute on function public.admin_daily_capture(date) to service_role;
grant execute on function public.admin_daily_capture_traffic(date, date) to service_role;
