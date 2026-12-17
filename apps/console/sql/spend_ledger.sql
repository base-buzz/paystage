-- spend_ledger — the dashboard's one read into `loop.spend` (#1216).
--
-- Applied BY HAND, like every file in this directory: the app never executes DDL, and `supabase/` stays
-- untracked (`scripts/check-migrations-private.mjs`). Paste this into the private migration stream.
--
-- **Why a view instead of exposing `loop`.** The `loop` schema is deliberately unexposed through
-- PostgREST (docs/decisions.md), so the console cannot select `loop.spend` with the service key. This view
-- is the narrow door: it names the columns the Spend tab renders and nothing else, and the revokes keep
-- anon and authenticated out even if the project grants default privileges on new public objects.
--
-- **`usd` stays nullable.** The view must not coalesce it: null is "recorded, price unknown", and a view
-- that turns it into 0 would move the defect into the database where the panel cannot see it.

create or replace view public.spend_ledger as
select id,
       at,
       provider,
       model,
       tokens_in,
       tokens_out,
       usd,
       source,
       session_id,
       row_id,
       note,
       pricing_source,
       pricing_read_at
  from loop.spend;

comment on view public.spend_ledger is
  'Dashboard read of loop.spend (#1216). usd null = recorded unpriced; usd 0 = quoted free. Service role only.';

revoke all on public.spend_ledger from anon, authenticated;
grant select on public.spend_ledger to service_role;
