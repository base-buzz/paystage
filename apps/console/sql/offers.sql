-- Property offers (#1635): click and conversion counts for the per-property offer panel.
--
-- APPLY THIS FILE BY HAND. It is deliberately not under `supabase/migrations/`: this repository
-- forbids tracked schema there (scripts/check-migrations-private.mjs). Paste it into the private
-- migration stream, then configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the console.
--
-- The offers themselves are the read-only generated mirror of `docs/state/offers.json`
-- (`apps/console/src/lib/offers.generated.json`): title, what is given, what is asked in return,
-- price or free, who it is for, a label and a disclosure. A featured seller is recorded only as a
-- placement in that record referencing a recorded `featured_slot` offer on the same property; the
-- reader refuses any `featured` seller without one (`placementProblems` in offers.ts).
--
-- This table counts clicks and conversions per offer. It is deliberately NOT `public.events`: an
-- offer is not a settlement and never enters a market number.
--
-- RLS is enabled with no policy, so an anon key reads and writes nothing; the console uses the
-- service-role key through apps/console/src/lib/supabase.ts.

create table if not exists public.offer_events (
  id              bigint      generated always as identity primary key,
  offer_id        text        not null check (char_length(offer_id) between 3 and 64),
  property        text        not null check (property in (
                    'paystage.xyz', '402board.com', 'intel402.xyz',
                    'the402pump.fun', 'vouchguard.app', 'mint402.xyz'
                  )),
  kind            text        not null check (kind in ('click', 'conversion')),
  occurred_at     timestamptz not null default now(),
  recorded_at     timestamptz not null default now(),
  key_prefix      text        check (key_prefix is null or key_prefix ~ '^psk_[0-9a-f]{8}$'),
  session_account boolean     not null default false
);

comment on table public.offer_events is
  'One row per offer click or conversion (#1635), counted per offer_id. Never a market number and never a settlement.';
comment on column public.offer_events.offer_id is
  'The recorded offer id from docs/state/offers.json (offers.generated.json); an unknown id is refused by the route.';
comment on column public.offer_events.kind is
  'click or conversion — the two counts the dashboard shows per offer.';
comment on column public.offer_events.key_prefix is
  'Displayed prefix of the API key that recorded the event, or null for a SIWE session. Never the whole key.';

create index if not exists offer_events_by_offer_kind
  on public.offer_events (offer_id, kind, occurred_at desc);

create index if not exists offer_events_by_property
  on public.offer_events (property, occurred_at desc);

alter table public.offer_events enable row level security;
