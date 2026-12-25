-- Append-only spend ledger behind the rolling cap (#1179).
--
-- One row per purchase the spend route accepted under a mandate serial. `amount` is atomic USDC
-- (6 decimals) as text, matching the mandate evaluator's MandateSpend shape; the rolling total is
-- computed over rows newer than the mandate's window cutoff on every spend call.
--
-- Apply before enabling the spend route on a deployment; without this table the spend route answers
-- 503 mandate_spend_store_unavailable rather than assuming zero spend.
create table if not exists public.mandate_spends (
  id bigint generated always as identity primary key,
  serial text not null,
  amount text not null,
  payee text,
  at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists mandate_spends_serial_at_idx
  on public.mandate_spends (serial, at desc);

-- Only the service role reads or writes this table; no anon or authenticated grants are added here.
alter table public.mandate_spends enable row level security;
revoke all on table public.mandate_spends from anon, authenticated;
