-- pageview_referrer_destination — the two nullable columns that make cross-property referral measurable (#991).
--
-- Applied BY HAND. This file is committed so a reviewer can see the shape, not so a deploy runs it: the app never
-- executes DDL, and no migration in this repo is applied automatically. It is deliberately NOT under
-- `supabase/migrations/`, because the operator decided on 2026-11-28 that schema migrations are not published in
-- this repository, and `scripts/check-migrations-private.mjs` fails CI if any path under `supabase/` is tracked.
-- Paste this into the private migration stream instead. **Applying it is a live-database step for whoever owns that
-- path; this branch does not apply it.**
--
-- Both columns are NULLABLE on purpose: an event that carries neither (every row written before this change, and any
-- caller that does not send the fields) is still a valid row. The application validates values before writing them
-- (`apps/console/src/lib/pageview-contract.ts`): `https://host/path` only, project hosts or the request's own host,
-- at most 500 characters, no query string, no fragment, no credentials. The checks below are a second line of defence
-- for values written by anything that bypasses the application; they accept NULL and the canonical shape only.
--
-- Stored fields on the event: referrer (the page that sent the visitor), destination (the page they landed on).
-- NOT stored: cookie, IP address, user agent (only its class is), query string, fragment, or any visitor identifier.
-- There is no visitor id to join on, and none is needed: an arrival at one property from another is a single row
-- whose two URLs are the edge. See `cross_property_referrals.sql` for the one query that reads them.

alter table public.events
  add column if not exists referrer    text,
  add column if not exists destination text;

alter table public.events
  drop constraint if exists events_referrer_url_check,
  add  constraint events_referrer_url_check
    check (
      referrer is null
      or (
        length(referrer) <= 500
        and referrer ~ '^https://[^[:space:]?#]+$'
      )
    ),
  drop constraint if exists events_destination_url_check,
  add  constraint events_destination_url_check
    check (
      destination is null
      or (
        length(destination) <= 500
        and destination ~ '^https://[^[:space:]?#]+$'
      )
    );

-- The cross-property query filters on "both URLs present" and orders by time. A partial index keeps that read off a
-- full scan without indexing the millions of payment rows that will never carry either column.
create index if not exists events_pageview_referrals_idx
  on public.events (ts desc)
  where referrer is not null and destination is not null;

comment on column public.events.referrer is
  'Page (https origin+path, query/fragment stripped) that sent the visitor to this landing page. Null when absent or not one of the project''s own hosts. #991.';
comment on column public.events.destination is
  'Page (https origin+path, query/fragment stripped) the visitor landed on. Null when absent. #991.';
