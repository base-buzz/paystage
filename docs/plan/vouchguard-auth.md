# VouchGuard sign-in (#607)

**What exists.** The VouchGuard dashboard (`apps/vouchguard/src/app/dashboard/*`) is a public shell: the layout renders `<DemoBanner />` on every route, `AccountChip` says "Demo account · not signed in", the "Issue a pass" button is `disabled` with the note "#436", and the settings form is read-only for the same reason. `lib/demo-data.ts` is a fixture file used by the activity page and the pass-detail artwork; `lib/live-passes.ts` reads real mandates over HTTP for the serials configured in `brand.json → demoSerials` and never falls back to a fixture, but it has no notion of a tenant. `apps/console/src/lib/supabase.ts` is the repo's existing Supabase helper — a server-only PostgREST wrapper that prefers `SUPABASE_SERVICE_ROLE_KEY`; VouchGuard is a separate app with its own `package-lock.json` and does not depend on it, so it is a reference for the REST shape, not an import. `@paystage/pass` (the `.pkpass` signer) is a workspace package that now backs the dashboard's download route (#1036); at the time of #607 it was not wired in, and the page said the card was unavailable rather than handing over an unsigned file.

**What I will build.** Supabase Auth magic links through the REST endpoints only (`POST /auth/v1/otp`, `POST /auth/v1/verify`) with the anon key and `fetch`; no new dependency, no new provider, no new credential — the Worker already receives `SURVEY_SUPABASE_URL`/`SURVEY_SUPABASE_ANON_KEY` and `SURVEY_IP_SALT`, and the auth code falls back to those names. `lib/auth.ts` will hold `requestMagicLink(email)`, `verifyMagicLink(email, token)` and `getSession()` (session in an httpOnly, `sameSite=lax` cookie; only the user id, tokens and a salted SHA-256 of the email are ever stored, and no token or address is logged). Two routes — `POST /api/auth/magic-link` and `GET /api/auth/callback` — plus `POST /api/auth/sign-out` for the layout's sign-out form. The dashboard will keep today's signed-out copy verbatim, and when signed in will list only `vouchguard_passes` rows whose `owner_id` is the session's user, with a working "Issue a pass" that writes one row and reports that `.pkpass` signing is unavailable. `docs/specs/vouchguard-passes.md` carries the DDL; I do not run it.

**Decision: Supabase magic link** (alternative: GitHub OAuth). Magic link reuses the database and mail delivery the repo already has and adds no credential; GitHub OAuth adds a provider, a client id/secret and an account-to-tenant mapping. Reversal cost to GitHub OAuth is roughly one day: one callback route, one OAuth exchange, the same session cookie and pass table, and a migration for users who signed in by email — no data loss, because the pass rows key on the Supabase user id either way. Revisit if Supabase's own SMTP rate limit blocks real sign-ups.

## Session persistence (#1256) and wallet sign-in (#1091)

**The defect, confirmed in the code path.** `getSession()` parsed `vg_session`, saw an access token past its
`expires_in`, called `refreshSession(refresh_token)`, and returned the refreshed session. A Server Component cannot write
a cookie, so the refreshed session — including Supabase's **rotated** `refresh_token` — was discarded. Supabase retires
the presented refresh token when it rotates: the next refresh presents a retired token, is refused, and `getSession()`
returns `null`. That is the silent sign-out an hour into a week-long cookie. `tests/session-refresh.test.mjs` reproduces it
with a fake GoTrue that rotates and retires: two reads across one expiry, the second is `null`.

**The fix: refresh-and-persist in middleware.** `src/middleware.ts` calls `lib/session-refresh.ts` before every render. It
refreshes only when the access token is within 30 s of expiry, writes the new access token **and the rotated refresh token**
to `vg_session`, and rewrites the *request* cookie so the page rendered in the same request sees the new session. A
refusal from the auth service clears the cookie (an honest signed-out state); an unreachable service leaves it alone and
retries next request. Middleware rather than a component because a component cannot set a cookie, and rather than a route
handler because a handler only sees the routes it owns — one refresh path beat one per route.

**Wallet sign-in (SIWE, #1091).** The one SIWE implementation now lives in `packages/siwe` and is imported by both the
console and VouchGuard (`apps/console/src/lib/siwe/*` are re-export shims). The primitive is shared; VouchGuard supplies
its own sealed-cookie names and its own HMAC secret. The flow: `GET /api/siwe/nonce` seals a five-minute nonce in
`vg_siwe_nonce` with `VOUCHGUARD_SIWE_SESSION_SECRET`; the shared client builds and signs the SIWE message;
`POST /api/siwe/verify` re-opens the nonce, refuses a spent or expired one, validates domain/chain/nonce/age, recovers
the signer, and asks the pass store whether that wallet owns a live pass (`docs/specs/vouchguard-passes.md`). An owner
gets its own `vg_siwe_session` cookie; a wallet with no pass gets `403 no-pass` and an explicit empty state; the
magic-link routes and `vg_session` are untouched. Every refusal is a named reason — `domain_mismatch`, `message_expired`,
`nonce_already_used`, `signature_invalid` — so the page can say why. `VOUCHGUARD_SIWE_SESSION_SECRET` is the only new
configuration, and its absence closes the wallet door by name without affecting the email door.

**Decision: a shared SIWE package** (alternative: copy the verifier into VouchGuard). A copy is two implementations that
drift silently, and the console's own header says the message must not differ by a word between surfaces. The cost is a
workspace package the deploy workflow already knows how to build (`npm run build` before the app's `npm ci`).
