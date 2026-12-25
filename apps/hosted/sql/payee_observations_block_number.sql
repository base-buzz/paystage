-- Pinned Base block height for payee observations (#1277).
--
-- APPLY THIS FILE BY HAND. It is deliberately not under supabase/migrations/: this repository forbids
-- tracked schema there (operator decision, 2026-11-28; scripts/check-migrations-private.mjs enforces it).
-- Apply it with the Supabase SQL editor or `psql` against the project, then run `bin/payee-collect.mjs
-- --address <0x…> --ingest` to write rows carrying the height.
--
-- `GET /wallets/:address` keeps working whether or not this column exists (the store selects `*`).
-- `POST /v1/intel402/wallet` refuses to sell an unpinned snapshot with 503 `observation_not_pinned`
-- rather than inventing a height, so no paid answer exists until this column is present and populated.
--
-- The collector pins code, nonce, USDC balance and the first-seen binary search to one height per run
-- and writes it on every observation row from that run. Older rows stay NULL and are excluded from a
-- pinned response; the route names how many rows it excluded.

alter table public.payee_observations
  add column if not exists block_number bigint check (block_number is null or block_number > 0);

comment on column public.payee_observations.block_number is
  'Base block height the observation snapshot was pinned to (#1277). NULL on rows collected before pinned snapshots.';

create index if not exists payee_observations_address_block_idx
  on public.payee_observations (address, block_number desc, observed_at asc, source asc, field asc);
