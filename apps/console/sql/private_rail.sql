-- private_rail: the separated records behind the private payment rail (#1287).
--
-- The privacy property is structural in this schema, not a promise in a comment:
--
--   * `private_rail_deposits` records the USDC payment that bought an issuance (tx, payer, amount, time). It has NO
--     column for a token, proof, nullifier or secret, so it cannot be joined to a redemption.
--   * `private_rail_spends` records each redeemed token's nullifier (a hash), rail, endpoint slug and time. It has NO
--     column for tx, payer, deposit id, issuance id or IP, so redemption cannot be linked to the deposit.
--
-- A join across the two tables is possible only on time and endpoint slug, which is the residual timing correlation the
-- privacy page and the position note state explicitly. Both tables are service-role only: RLS on, no policy.

create table if not exists public.private_rail_deposits (
  deposit_id uuid primary key,
  rail text not null check (rail in ('privacy-pass', 'cashu')),
  endpoint_slug text,
  amount_micro_usd bigint not null check (amount_micro_usd > 0),
  transaction text,
  payer text,
  issued_at timestamptz not null default now()
);

create table if not exists public.private_rail_spends (
  nullifier text primary key,
  rail text not null check (rail in ('privacy-pass', 'cashu')),
  endpoint_slug text not null,
  redeemed_at timestamptz not null default now()
);

alter table public.private_rail_deposits enable row level security;
alter table public.private_rail_spends enable row level security;

comment on table public.private_rail_deposits is
  'Deposit side of the private rail (#1287): tx/payer/amount only. No token hash, nullifier or secret column exists.';
comment on table public.private_rail_spends is
  'Redemption side of the private rail (#1287): nullifier/rail/endpoint/time only. No tx, payer, deposit id or IP column exists; replay is refused by the primary key.';
