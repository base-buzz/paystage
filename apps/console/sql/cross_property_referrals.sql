-- cross_property_referrals — the one query that answers "which visitors from paystage later hit another property"
-- (#991).
--
-- Read-only. Nothing here writes, and nothing here needs a column the migration does not add.
--
-- Columns read, and no others: ts, source, tool, decision, referrer, destination.
--
-- How it works, and why no identifier is needed: an arrival at another property from paystage is a **single**
-- landing-page event that carries both URLs. `destination` is the property landed on; `referrer` is the page that
-- sent the visitor. The arrival is therefore the edge — "later" is the arrival itself, which happens after the
-- paystage page by definition. There is no visitor id to join on, none is stored, and the counts below are
-- **arrivals, not unique people** — one person who clicks through five times counts five. Labelled as such.
--
-- `referrer` and `destination` are stored as `https://host/path`, so the host is the part before the first `/`
-- after the scheme. `www.` is stripped before storage by the application, so one property cannot split across two
-- spellings. The `referrer_host <> destination_host` filter drops same-site navigation, which is not a referral.
--
-- Swap the final WHERE for the commented one to get the full referrer × destination matrix (every property, both
-- directions) from the same rows. The paystage question is the narrow form below.

with arrivals as (
  select
    ts,
    split_part(split_part(referrer, '://', 2), '/', 1)    as referrer_host,
    split_part(split_part(destination, '://', 2), '/', 1) as destination_host
  from public.events
  where source = 'landing'
    and tool = 'view'
    and decision = 'view'
    and referrer is not null
    and destination is not null
)
select
  date_trunc('week', ts)::date as week,
  destination_host             as destination,   -- the property that gained the visitor
  count(*)::bigint             as arrivals       -- arrivals, not unique people: there is no visitor id to count
from arrivals
where referrer_host = 'paystage.xyz'
  and destination_host <> 'paystage.xyz'
-- For the full matrix instead, replace the two lines above with:
--   where referrer_host <> destination_host
group by 1, 2
order by week desc, arrivals desc;
