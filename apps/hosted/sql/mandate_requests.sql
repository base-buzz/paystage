-- One-tap standing approval requests (#1179).
--
-- The row is the capability an agent's POST /v1/mandate/request creates and the approval card reads.
-- `record` holds the typed MandateRequestRecord as JSON so the seller board row shown at request time
-- keeps its checked_at date; the id is the approval/revoke handle and is never listed.
--
-- Apply before enabling the approval routes on a deployment; without this table the request routes
-- answer 503 mandate_request_store_unavailable rather than in-memory state that disappears on a
-- restart.
create table if not exists public.mandate_requests (
  id text primary key,
  record jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Only the service role reads or writes this table; no anon or authenticated grants are added here.
alter table public.mandate_requests enable row level security;
revoke all on table public.mandate_requests from anon, authenticated;
