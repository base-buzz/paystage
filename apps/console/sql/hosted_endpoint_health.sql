-- hosted_endpoint_health: the observations behind each minted endpoint's published uptime (#1242).
--
-- One row per slug, upserted by `recordHostedEndpointOutcome` on every `/api/hosted/<slug>` call and seeded by a
-- successful first challenge at mint. `apps/console/src/lib/mint/hosted-health.ts` reads these totals beside each
-- endpoint in the discovery document. A missing row is `uptime_pct: null` (no observation yet), never 100%.
--
-- An observed call is a success when the endpoint answered its contract: a readable 402 challenge, or a handler
-- answer below 400. A 5xx, an upstream failure or a malformed request is a failure and is counted in `checks` only.
--
-- Read and written by the service role only: RLS on, no policy, no anon access. Paste into the private migration
-- stream like the other files in this directory.

create table if not exists public.hosted_endpoint_health (
  slug text primary key references public.hosted_endpoints (slug) on delete cascade,
  checks integer not null default 0 check (checks >= 0),
  successes integer not null default 0 check (successes >= 0 and successes <= checks),
  last_checked_at timestamptz,
  last_success_at timestamptz,
  last_status integer
);

alter table public.hosted_endpoint_health enable row level security;

comment on table public.hosted_endpoint_health is
  'Per-endpoint call observations for hosted endpoints (#1242): checks, successes, last checked/successful times. Read by discovery; never a ranking.';
comment on column public.hosted_endpoint_health.successes is
  'Calls where the endpoint answered its contract: a readable 402 challenge or a handler answer below 400.';
