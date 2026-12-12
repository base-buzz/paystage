-- #991 — "paystage -> 402board per week", from the store.
--
-- Both values are declared by our own pages in the event call (apps/console/src/lib/pageview.ts), never read from a
-- `Referer` header. A row exists for a landing view only when the page supplied the labels; older rows and rows from
-- writers that do not declare them have `referrer` and `destination` null and are excluded by the WHERE clause.
--
-- Grouped by the UTC week in which the event was written. Week one is the earliest event in the window; the query has
-- no date bound of its own, so a caller adds `and ts >= now() - interval '90 days'` when a window is wanted.
select
  (date_trunc('week', ts at time zone 'UTC'))::date as week_start,
  count(*)::int as referrals
from public.events
where referrer = 'paystage.xyz'
  and destination = '402board.com'
group by 1
order by 1 desc;
