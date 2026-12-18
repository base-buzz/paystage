-- mint402: the pre-created takedown register (#1243).
--
-- Apply this BEFORE the first complaint arrives. An empty `mint_takedowns` table is the ready register: a takedown is
-- an INSERT (one row for one endpoint), not a schema change or a scramble in the moment. The row is the suspension:
-- `/api/hosted/<slug>` checks for an active row with that slug, so suspending one endpoint never touches any other.
--
-- Reactive and specific, never a moderation queue or a pre-listing review. The removable artefact is ours (the hosted
-- 402 endpoint, its listing entry, and its receipt challenge); the seller's source URL and data are not touched.
--
-- RLS is on with no policy: the table is read and written only by the service role through the console. A browser
-- never talks to it directly. The public notice for a suspended endpoint is projected (without requester contact or
-- operator notes) by the application, not by granting anon reads on this table.

create table if not exists public.mint_takedowns (
  id uuid primary key,

  -- The one endpoint this record touches. A FK, not a pattern/list: a complaint names one slug.
  endpoint_slug text not null references public.hosted_endpoints(slug) on delete restrict,

  -- Who asked, how, and when. These are facts about the complaint, not a judgement about provenance.
  requested_by text not null check (length(btrim(requested_by)) > 0),
  requester_contact text,
  request_channel text not null check (request_channel in ('host', 'payment_processor', 'registrar', 'complainant', 'other')),
  received_at timestamptz not null,
  demand text not null check (length(btrim(demand)) > 0),
  deadline_at timestamptz,

  -- What we did, what we removed, why, and who acted.
  action text not null check (action in ('suspended', 'declined')),
  reason text not null check (length(btrim(reason)) > 0),
  removed text not null check (length(btrim(removed)) > 0),
  acting_operator text not null check (length(btrim(acting_operator)) > 0),
  acted_at timestamptz not null default now(),

  -- The seller is notified through the receipt page and the notice endpoint; mint collects no email, so the channel
  -- is recorded explicitly rather than assumed. Null only when the complaint was declined and nothing was removed.
  seller_notice text,
  seller_notified_at timestamptz,
  seller_notified_via text check (seller_notified_via in ('receipt_page', 'email', 'other')),

  -- Lifting a suspension is a new fact on the same row, never a delete. The original complaint stays.
  restored_at timestamptz,
  restored_by text,
  restore_reason text,
  notes text,

  constraint mint_takedowns_notice_for_suspension check (
    (
      action = 'suspended'
      and seller_notice is not null and length(btrim(seller_notice)) > 0
      and seller_notified_at is not null
      and seller_notified_via is not null
    )
    or (
      action = 'declined'
      and seller_notice is null
      and seller_notified_at is null
      and seller_notified_via is null
    )
  ),
  constraint mint_takedowns_restore_only_suspension check (
    restored_at is null or action = 'suspended'
  ),
  constraint mint_takedowns_restore_together check (
    (restored_at is null and restored_by is null and restore_reason is null)
    or (restored_at is not null and restored_by is not null and restore_reason is not null and length(btrim(restore_reason)) > 0)
  )
);

comment on table public.mint_takedowns is
  'Pre-created takedown register for mint402 wrapped endpoints (#1243). One insert suspends one endpoint; even a declined complaint is recorded. Applied before the first complaint.';
comment on column public.mint_takedowns.endpoint_slug is
  'The one hosted endpoint this complaint/action touches. Nothing outside this slug is suspended or altered.';
comment on column public.mint_takedowns.requested_by is
  'Who asked (authority, host abuse desk, payment processor, registrar, complainant). Contact details stay in requester_contact and are not published.';
comment on column public.mint_takedowns.removed is
  'What was removed from service for this endpoint: the hosted 402 route, its listing entry, its receipt challenge. The seller source/data is never removed by us.';
comment on column public.mint_takedowns.seller_notice is
  'The notice shown to the seller on /mint/<id> and /api/mint/<id>/notice.';

-- At most one live suspension per endpoint. A second complaint against an already suspended endpoint is recorded as
-- an additional row only after the first is restored, or answered with the existing record rather than a duplicate.
create unique index if not exists mint_takedowns_one_active_per_endpoint
  on public.mint_takedowns (endpoint_slug)
  where action = 'suspended' and restored_at is null;

create index if not exists mint_takedowns_endpoint_received_idx
  on public.mint_takedowns (endpoint_slug, received_at desc);

alter table public.mint_takedowns enable row level security;

-- Deliberately no policy. The service role bypasses RLS; every other role reads zero rows.
