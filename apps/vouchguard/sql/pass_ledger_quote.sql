-- #1904: the 402 quote join on a pass ledger entry.
-- Written, not applied by the lane; apply by hand like the other vouchguard SQL files.
-- The guard writes { amountAtomic, payee, resource, network, asset, scheme, x402Version }
-- here so an allowed or refused attempt joins to the 402 it saw. Without the column the
-- guard's Supabase ledger still records the spend row (no quote join) rather than fail.

alter table public.vouchguard_pass_ledger
  add column if not exists quote jsonb;
