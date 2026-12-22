-- Payee observations for non-EVM payees (#1734).
--
-- `public.payee_observations` was created for Base-EVM payees (#310) with
--   address text not null check (address ~ '^0x[0-9a-f]{40}$')
-- which refuses every Solana base58 and Stellar G… payee. The non-EVM collector
-- (`bin/payee-collect-non-evm.mjs`) writes the same rows for the same classifier, so the column has to
-- accept the three shapes GET /wallets/:address serves. The check is not dropped: it is widened to the
-- exact shapes the route accepts, so a typo is still refused.
--
-- Apply this to the deployment before the first non-EVM run with --ingest. Without it, that run exits 2
-- with storage_not_configured and writes nothing (the collector's own report says so); it never writes
-- a partial or lower-cased Solana address.
--
-- This file is a record of the DDL, not a published migration: the operator decided migrations stay
-- out of the public repository (2026-11-28), so it lives on disk with the other schema files and is not
-- applied by any workflow in this repo.

alter table public.payee_observations
  drop constraint if exists payee_observations_address_check;

alter table public.payee_observations
  add constraint payee_observations_address_check check (
    -- Base-EVM, lower-cased by the collector.
    address ~ '^0x[0-9a-f]{40}$'
    -- Solana base58 public key, case preserved.
    or address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
    -- Stellar G… public key, case preserved.
    or address ~ '^G[A-Z2-7]{55}$'
  );

comment on column public.payee_observations.address is
  'Payee address: lower-cased 0x… EVM, case-preserved Solana base58, or case-preserved Stellar G… (#1734). The route accepts the same three shapes.';
