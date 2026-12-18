-- mint_reports: the named queue behind mint402's illegal-content and abuse report path (#1258).
--
-- One row per report. Written only by POST /api/mint/report through `insertRow` in
-- apps/console/src/lib/supabase.ts, and read by operators through GET /api/admin/mint/reports. The public policy page
-- publishes the queue name, the response window and that a named operator makes the decision.
--
-- RLS is on with no policy: reports can include a reporter's contact details, so the service role is the only reader.
-- The named queue is `mint402-abuse`; `status` starts `open` and `response_due_at` records the published window
-- (4 hours for illegal-content, 72 hours for everything else).

create table if not exists public.mint_reports (
  id uuid primary key,
  created_at timestamptz not null default now(),
  queue text not null,
  category text not null check (category in ('illegal-content', 'copyright', 'other')),
  endpoint_ref text not null,
  endpoint_slug text,
  detail text not null,
  reporter_contact text,
  content_hash text check (content_hash is null or content_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'open' check (status in ('open', 'triaged', 'closed')),
  response_hours integer not null check (response_hours > 0),
  response_due_at timestamptz not null,
  decision text,
  decided_by text,
  decided_at timestamptz
);

create index if not exists mint_reports_open_idx on public.mint_reports (status, created_at);
create index if not exists mint_reports_slug_idx on public.mint_reports (endpoint_slug);

alter table public.mint_reports enable row level security;

comment on table public.mint_reports is
  'Named abuse/illegal-content queue for mint402 (#1258). One report per row; the policy page publishes the queue and response time.';
