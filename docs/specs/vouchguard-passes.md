# `vouchguard_passes` (#607)

**This file describes the deployed table, verified against project `dtfvyvhziduhkkazpblb` on 2026-12-12.** The lane does
not apply migrations; the operator applies the DDL to the project the Worker already talks to.

One row is one pass issued by one signed-in user. The dashboard reads `where owner_id = <session user>` and does not link
to, scan or infer any other tenant's rows.

## Deployed schema

The table was deployed with `owner_email_hash` (not `owner_email`) and without `pass_bytes`. The app asked for the names
in an earlier draft, and PostgREST answered the read with `400 · 42703 · column vouchguard_passes.owner_email does not
exist` and the insert with `400 · PGRST204 · Could not find the 'owner_email' column … in the schema cache`. The column
list in `lib/passes.ts` now matches this table exactly; `apps/vouchguard/tests/passes-store.test.ts` fails if it drifts.

```sql
-- The pass a signed-in user issued. `owner_id` is the Supabase auth user id; it is the tenant key and nothing else is.
create table if not exists public.vouchguard_passes (
  id                uuid primary key,
  owner_id          uuid not null references auth.users (id) on delete cascade,
  -- SHA-256 hex over `<salt>:<lower-cased address>`. The address is never stored, here or anywhere else.
  owner_email_hash  text not null,
  max_per_call_usdc numeric(20, 6),
  max_per_day_usdc  numeric(20, 6),
  expires_at        timestamptz,
  payees            text[],
  created_at        timestamptz not null default now(),
  revoked_at        timestamptz
);

create index if not exists vouchguard_passes_owner_created_idx
  on public.vouchguard_passes (owner_id, created_at desc);
```

## Row-level security

The Worker uses the **anon key plus the user's access token** — never a service-role key on a public path (the app
refuses one by name). So RLS is the barrier, and the policies are deliberately the minimum: a user can read and insert
their own rows, and nothing else. There is no update or delete policy yet: revoke is a signed statement that this lane
does not implement, and a blanket update policy would let a revoked row be un-revoked by its owner.

```sql
alter table public.vouchguard_passes enable row level security;

create policy "vouchguard_passes_select_own"
  on public.vouchguard_passes for select
  to authenticated
  using (owner_id = (select auth.uid()));

create policy "vouchguard_passes_insert_own"
  on public.vouchguard_passes for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

-- No policy for anon: signed-out reads and writes get zero rows, not an error that could be mistaken for an empty list.
revoke all on public.vouchguard_passes from anon;
grant select, insert on public.vouchguard_passes to authenticated;
```

### Why the app filters twice anyway

`listPasses` sends `owner_id=eq.<session user>` **and** keeps only rows whose `owner_id` equals the session user. The
first is the policy; the second is the floor under a misconfigured policy, a proxy that drops the query string, or a
service key that should never have been used. The test `a second user's pass is absent from the first user's list` drives
the second layer with a fake store that returns both rows.

## Email hashing

`owner_email_hash` is `sha256(<salt>:<address>)`, computed with WebCrypto in `lib/auth.ts → hashEmail`. The salt is
`VOUCHGUARD_EMAIL_SALT`, falling back to the `SURVEY_IP_SALT` this Worker is already deployed with. With neither set,
issuing fails by name (`email-hash-unavailable`) rather than writing an address in the clear.

## Configuration

The auth code reads, in order:

| Value | Names accepted (first non-empty wins) |
|---|---|
| Project URL | `VOUCHGUARD_SUPABASE_URL`, `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `SURVEY_SUPABASE_URL` |
| Anon key | `VOUCHGUARD_SUPABASE_ANON_KEY`, `SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SURVEY_SUPABASE_ANON_KEY` |
| Email-hash salt | `VOUCHGUARD_EMAIL_SALT`, `SURVEY_IP_SALT` |

The fallbacks mean the deployment needs **no new secret**: the brand site's existing three are reused. A service-role key
is refused (`readAuthConfig` returns `null`), because it would make every RLS policy irrelevant.

## The magic-link email template

`GET /api/auth/callback` accepts the server-side `token_hash` form Supabase documents, because the token is exchanged on
the server and never touches the page:

```
{{ .SiteURL }}/api/auth/callback?token_hash={{ .TokenHash }}&type=email
```

It also accepts `?token=…&email=…` for a project whose template still uses the OTP token. The PKCE `?code=` flow is **not**
accepted: it needs a code verifier stored at request time, and pretending to support it would fail after the click. The
callback's failure page names which parameter was missing.

## Operator steps (config, not code)

These are dashboard settings on the existing Supabase project; they need no new secret and no spend.

1. Authentication → Providers → Email: enabled (it already is if `/ask`'s project sends mail).
2. Authentication → URL Configuration → Redirect URLs: add `https://vouchguard.app/api/auth/callback`.
3. Authentication → Email Templates → Magic Link: point the link at
   `{{ .SiteURL }}/api/auth/callback?token_hash={{ .TokenHash }}&type=email` so the callback gets a server-side token.
   A project that keeps the default template still works through the `?token=…&email=…` path only when the address is on
   the link; otherwise the callback says `missing-email` and asks for a new link.

## The `.pkpass` (#1036)

`apps/vouchguard` now depends on `@paystage/pass` and builds the card **in the download route's request path**:
`GET /dashboard/passes/<serial>/pkpass` reuses `getPass` (and therefore `listPasses`) for the owner check, maps the row
to a `PassRecord`, and asks the package for a `storeCard`. No `pass_bytes` column is needed: the row is the source, and a
fresh card is built on demand, so a revoked row is emitted with `voided: true` and the row's own `expires_at` is the
`expirationDate`.

The four secrets are `APPLE_PASS_P12_BASE64`, `APPLE_PASS_P12_PASSWORD`, `APPLE_PASS_TYPE_ID` and `APPLE_TEAM_ID`; the
exact `wrangler secret put` / `.dev.vars` names are in `apps/vouchguard/README.md`. Apple's WWDR G4 intermediate is
embedded in the package (public certificate, pinned fingerprints), not set as a secret. If any secret is absent the route
answers `503` naming it and the page keeps saying `card=unavailable` with that reason.

## What this block does not do

- It does not create the Supabase project, enable email auth, or set an SMTP sender; those already exist.
- It does not implement revoke or refresh of a stored card; `revoked_at` exists and a revoked row downloads as a voided
  pass, but there is no PassKit web service pushing an update to an already-installed card (#1038 owns that decision).

- It does not issue a `.pkpass`. `apps/vouchguard` does not depend on `@paystage/pass` and has no Apple Pass Type ID
  certificate, so `buildPkpass` in `lib/passes.ts` returns `null` and the dashboard says the row is real while the card
  is not. Wiring it in means adding that package to this app and a certificate binding; no schema change is needed
  (`pass_bytes` is already there).
- It does not implement revoke or refresh of `pass_bytes`; `revoked_at` exists so a later revoke statement has a home.

## Wallet owner binding and the SIWE lookup (#1091)

SIWE signs an address in, and a session is only created for a wallet that **owns a pass**. That needs two facts the
#607 schema did not have: which wallet owns a row, and a way for an unauthenticated sign-in route to ask "does this
wallet own one?" without a service key or a public table read.

The owner wallet is stored **beside** `owner_id`, not instead of it, as the row's decision records. A wallet owner is
CAIP-10 on Base — `eip155:8453:0x…` — because the pass is Base-scoped and a bare address elsewhere could be ambiguous.
`issuePass` widens a bare `0x…` from the form to that CAIP-10 id and omits the column when the form leaves it empty.

**This is an additive migration and it has not been run.** Apply it to the project the Worker already talks to before
turning wallet sign-in on. It does not change an existing row, so the magic-link path keeps working while it is pending:
`issuePass` omits `owner_wallet` when the form leaves it empty, and the email pass list does not select the column.

```sql
-- The wallet that owns the pass. Null for email-only passes and for every row issued before this migration.
alter table public.vouchguard_passes
  add column if not exists owner_wallet text
  check (owner_wallet is null or owner_wallet ~ '^eip155:8453:0x[0-9a-f]{40}$');

create index if not exists vouchguard_passes_owner_wallet_idx
  on public.vouchguard_passes (owner_wallet)
  where owner_wallet is not null;

-- The sign-in gate. One CAIP-10 account in, one boolean out: no row, no cap, no payee list.
-- `security definer` because the caller is `anon` and has no JWT. `search_path` is pinned so the function cannot be
-- redirected by a caller's schema. Only a live row counts: a revoked or expired pass is not a way in.
create or replace function public.vouchguard_wallet_owns_pass(owner_wallet text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.vouchguard_passes p
    where p.owner_wallet = lower(owner_wallet)
      and p.revoked_at is null
      and p.expires_at > now()
  );
$$;

revoke all on function public.vouchguard_wallet_owns_pass(text) from public;
grant execute on function public.vouchguard_wallet_owns_pass(text) to anon, authenticated;

-- The wallet session's read. Returns only rows whose owner_wallet is the argument; the app filters again by the same
-- CAIP-10 id, the same two-layer rule the email list applies to owner_id.
create or replace function public.vouchguard_passes_for_owner_wallet(owner_wallet text)
returns setof public.vouchguard_passes
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select *
  from public.vouchguard_passes p
  where p.owner_wallet = lower(owner_wallet)
  order by p.created_at desc;
$$;

revoke all on function public.vouchguard_passes_for_owner_wallet(text) from public;
grant execute on function public.vouchguard_passes_for_owner_wallet(text) to anon, authenticated;
```

**What the two functions disclose.** They answer "does this wallet own a live pass" and return that owner's own rows.
That is the minimum a wallet door has to reveal in order to exist, and it is strictly less than granting `anon` `select`
on the table. A wallet with no pass gets `false` and an explicit empty state, never a row.

**What is still unverified.** The DDL above has not been applied or exercised against a live project from this lane, and
the functions' grants have not been read back from `pg_proc`. The application side is tested against a fake PostgREST
(a boolean for the gate, rows for the read); the SQL is a reviewed proposal for the operator, not a tested deployment.

### Configuration for wallet sign-in

| Value | Name | Behaviour when missing |
|---|---|---|
| Sealing key for the VouchGuard nonce and wallet session | `VOUCHGUARD_SIWE_SESSION_SECRET` | `/api/siwe/nonce` answers 503 `wallet-sign-in-not-configured`; the sign-in page hides the wallet door and says why. Magic link is unaffected. |

VouchGuard's wallet cookies are its own names: `vg_siwe_nonce` (sealed, 300 s, cleared after one use) and
`vg_siwe_session` (sealed, `Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`). The email door keeps `vg_session`. The two
cookies cannot overwrite each other, sign-out clears both, and `lib/session-refresh.ts` never refreshes a wallet session
because there is nothing to refresh and its lifetime is the cookie's.
