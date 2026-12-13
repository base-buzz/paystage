-- The per-pass Apple Wallet web-service token (#1038)
--
-- APPLY THIS FILE BY HAND. It is additive and safe to run before or after deploying the code: existing rows
-- keep a null token, and the verifier refuses a null/short token with 401 rather than treating it as open.
--
-- The token is minted by `issuePass` in `apps/vouchguard/src/lib/passes.ts` for every new row and read only by
-- `apps/hosted/src/pass-record-store.ts` with the Supabase service role. It is a credential:
--   * never select it on a user-JWT path,
--   * never log it or return it in an API body,
--   * never commit a fixture containing one.
--
-- Do NOT backfill with a shared value. A row without a token is a pass whose device cannot authenticate; that is
-- the honest state until it is reissued, and a shared token would authenticate every pass at once.

alter table public.vouchguard_passes
  add column if not exists authentication_token text;

comment on column public.vouchguard_passes.authentication_token is
  'Per-pass Apple Wallet web-service credential (#1038). Minted at issue time; >=16 chars; compared in constant time. Never log or return it, and never backfill a shared value.';
