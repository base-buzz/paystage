-- mint402: the request row behind a mint receipt (#923).
--
-- One row per mint. Written only by POST /api/mint, through `insertRow` in
-- apps/console/src/lib/supabase.ts, and read only by the server-rendered receipt page.
--
-- The endpoint itself lives in `public.hosted_endpoints` (the same table `/operators` lists): a mint also registers
-- a hosted row, and the receipt calls `/api/hosted/<slug>` live before it prints anything. If that table is missing,
-- registration fails and no mint row is written.
--
-- Paste this into the private migration stream, like the other files in this directory.
--
-- RLS is on with no policy: the table is read and written only by the service role. A browser never talks to it
-- directly, and the receipt page runs on the server so the source URL and payTo are not handed to an anon key.

create table if not exists public.mint_requests (
  id uuid primary key,
  created_at timestamptz not null default now(),

  -- What the server saw when it fetched the source. These are observations, not the submitter's claims.
  source_url text not null,
  final_url text not null,
  status_code integer not null,
  content_type text,
  title text,
  bytes integer not null check (bytes >= 0),

  -- The mint-time terms acceptance (#1258): the wallet that accepted, the exact terms text version/hash, and when.
  -- The source URL is already `source_url` above; all four are recorded on the row, not on a page.
  wallet_address text not null check (wallet_address ~ '^0x[0-9a-f]{40}$'),
  terms_hash text not null check (terms_hash ~ '^[0-9a-f]{64}$'),
  terms_version text not null,
  terms_accepted_at timestamptz not null,

  -- The registered 402 endpoint and where it is listed.
  endpoint_slug text not null unique,
  endpoint_url text not null,
  listing_url text not null,

  -- The price the challenge carries, in millionths of a USDC, and the sentence explaining where it came from.
  price_micro_usd bigint not null check (price_micro_usd > 0),
  price_basis text not null,
  -- The seller's mark on the dataset (#1249): current value or history series.
  data_kind text check (data_kind in ('current', 'history')),
  pay_to text not null,
  -- #1295: whether pay_to was supplied by the seller or is the deployment's default (null on rows minted before it).
  pay_to_source text check (pay_to_source in ('seller', 'default')),
  -- #1287: the private payment rail the seller selected at mint. Null on rows minted before the choice existed or on
  -- rows that use the standard x402 rail. One rail is built: blind-pack (prepaid Privacy Pass tokens).
  private_rail text check (private_rail in ('blind-pack')),
  network text not null,

  -- The first challenge, captured at mint. All three are null when the endpoint did not answer 402: absence is the fact.
  first_challenge_status integer,
  first_challenge_header text,
  first_challenge_at timestamptz,

  constraint mint_requests_challenge_together check (
    (first_challenge_status is null and first_challenge_header is null and first_challenge_at is null)
    or (first_challenge_status = 402 and first_challenge_header is not null and first_challenge_at is not null)
  )
);

-- Existing deployments created the table before #1249; add the column in place. Old rows stay null rather than being
-- retroactively called current.
alter table public.mint_requests add column if not exists data_kind text check (data_kind in ('current', 'history'));
alter table public.mint_requests add column if not exists pay_to_source text check (pay_to_source in ('seller', 'default'));
-- #1287: the blind-token rail choice. Existing rows stay null (standard x402 rail) rather than being retroactively
-- called private; the mint store refuses a private-rail selection when this column is absent.
alter table public.mint_requests add column if not exists private_rail text check (private_rail in ('blind-pack'));

comment on table public.mint_requests is
  'One row per mint402 mint (#923). The receipt page reads this row and then calls the endpoint live; a row is not a receipt.';

-- Existing databases predate the acceptance columns (#1258). Add them in place; new rows always carry them, and a
-- legacy row reads as an honest null rather than a fabricated acceptance.
alter table public.mint_requests add column if not exists wallet_address text;
alter table public.mint_requests add column if not exists terms_hash text;
alter table public.mint_requests add column if not exists terms_version text;
alter table public.mint_requests add column if not exists terms_accepted_at timestamptz;
comment on column public.mint_requests.wallet_address is
  'The seller wallet that accepted the mint402 terms at mint (#1258). Recorded, not verified as an identity (no sign-in yet).';
comment on column public.mint_requests.terms_hash is
  'SHA-256 of the accepted terms text (#1258); `terms_version` names the text and `terms_accepted_at` is the acceptance time.';
comment on column public.mint_requests.private_rail is
  'The private payment rail selected at mint (#1287): blind-pack (prepaid Privacy Pass tokens). Null = standard x402 rail.';

alter table public.mint_requests enable row level security;

-- Deliberately no policy. The service role bypasses RLS; every other role reads zero rows.
