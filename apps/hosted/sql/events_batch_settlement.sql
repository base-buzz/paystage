-- Batch-settlement settlement statement (#1283).
-- A batch-settlement call is settled by a cumulative voucher against a channel, not a per-call
-- transaction. These columns travel beside the exact-scheme tx_hash and never replace it.
alter table public.events add column if not exists channel_id text;
alter table public.events add column if not exists settlement_kind text;
alter table public.events add column if not exists settlement_statement text;
