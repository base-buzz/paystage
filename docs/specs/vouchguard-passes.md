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
refuses one by name). So RLS is the barrier, and the policies are deliberately the minimum: a user can read, insert
and — since #1307 — edit only their own rows, and nothing else.

**Reconciled with the live project (2026-12-15).** The deployed project `dtfvyvhziduhkkazpblb` already carries
`vouchguard_passes_update_own`, applied from `apps/vouchguard/sql/pass_limits.sql` (#1079): `USING (owner_id =
auth.uid()) WITH CHECK (owner_id = auth.uid())`. That policy lets the owner's PATCH match a revoked row and set
`revoked_at` back to null — an un-revoke. #1307 replaces it with the active-only policy in
`apps/vouchguard/sql/pass_edit.sql`, which is a hand-applied migration like the others (the lane does not apply it):

```sql
drop policy if exists "vouchguard_passes_update_own" on public.vouchguard_passes;
create policy "vouchguard_passes_update_own"
  on public.vouchguard_passes for update
  to authenticated
  using (owner_id = (select auth.uid()) and revoked_at is null)
  with check (owner_id = (select auth.uid()) and revoked_at is null);

grant update on public.vouchguard_passes to authenticated;
```

The base read/insert policies remain:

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

There is still **no DELETE policy** on the table (SELECT, INSERT and UPDATE only). A future revoke (#1306) must write
`revoked_at` through its own statement/RPC; the UPDATE policy above deliberately refuses an update on a revoked row, so
an edit cannot clear `revoked_at`.

## Editing an active pass (#1307)

`updatePass` in `lib/passes.ts` accepts `max_per_call_usdc`, `max_per_day_usdc`, `expires_at` and `payees` and
validates them with the same `normalisePassFields` issue uses (`normaliseAmount`, `normaliseExpiry`, `normalisePayees`).
The owner comes from the session, never the form. The PATCH is sent with the user's bearer token and names
`id=eq.<id>&owner_id=eq.<user>&revoked_at=is.null&expires_at=gt.<now>`, and its body contains only the four editable
fields — never `owner_id`, `owner_email_hash`, `holder_address` or `revoked_at`. A revoked or expired row is refused by
name before the write; RLS and the URL filter refuse it in the store too. The next `.pkpass` download calls `getPass`
and `buildPkpass`, so it is built from the updated row. Wallet sessions are holders, not `owner_id` owners, and are
refused the edit.

The two nullable columns #1079 added — `max_total_usdc` and `allowed_networks` — are not read or written by this app's
row model yet (issue does not set them), so the edit does not change them.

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
  #1306 owns the revoke path; an edit can never un-revoke a revoked row.
- It does not implement DELETE; there is no DELETE policy on `vouchguard_passes`.

## Wallet holder binding and the SIWE lookup (#1256)

SIWE signs an address in, and a session is only created for an address that **holds a pass**. That needs two facts the
#607 schema did not have: which address holds a row, and a way for an unauthenticated sign-in route to ask "does this
address hold one?" without a service key or a public table read.

**This is an additive migration and it has not been run.** Apply it to the project the Worker already talks to before
turning wallet sign-in on. It does not change an existing row, so the magic-link path keeps working while it is pending:
`issuePass` omits `holder_address` when the form leaves it empty, and the pass list does not select the column.

```sql
-- The wallet that holds the pass. Null for email-only passes and for every row issued before this migration.
alter table public.vouchguard_passes
  add column if not exists holder_address text
  check (holder_address is null or holder_address ~ '^0x[0-9a-f]{40}$');

create index if not exists vouchguard_passes_holder_idx
  on public.vouchguard_passes (holder_address)
  where holder_address is not null;

-- The sign-in gate. One address in, one boolean out: no row, no cap, no payee list.
-- `security definer` because the caller is `anon` and has no JWT; RLS still applies to the function's own reads unless it
-- is the definer, which is the point. `search_path` is pinned so the function cannot be redirected by a caller's schema.
create or replace function public.vouchguard_address_holds_pass(addr text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.vouchguard_passes p
    where p.holder_address = lower(addr)
      and p.revoked_at is null
      and p.expires_at > now()
  );
$$;

revoke all on function public.vouchguard_address_holds_pass(text) from public;
grant execute on function public.vouchguard_address_holds_pass(text) to anon, authenticated;

-- The wallet session's read. Returns only rows whose holder is the argument; the app filters again by the same address.
create or replace function public.vouchguard_passes_for_holder(addr text)
returns setof public.vouchguard_passes
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select *
  from public.vouchguard_passes p
  where p.holder_address = lower(addr)
  order by p.created_at desc;
$$;

revoke all on function public.vouchguard_passes_for_holder(text) from public;
grant execute on function public.vouchguard_passes_for_holder(text) to anon, authenticated;
```

**What the two functions disclose.** They answer "does this address hold a live pass" and return that holder's own rows.
That is the minimum a wallet door has to reveal in order to exist, and it is strictly less than granting `anon` `select`
on the table. An address with no pass gets `false` and an explicit empty state, never a row.

**What is still unverified.** The DDL above has not been applied or exercised against a live project from this lane, and
the functions' grants have not been read back from `pg_proc`. The application side is tested against a fake PostgREST
(a boolean for the gate, rows for the read); the SQL is a reviewed proposal for the operator, not a tested deployment.

### Configuration for wallet sign-in

| Value | Name | Behaviour when missing |
|---|---|---|
| Sealing key for the nonce and the wallet session | `SIWE_SESSION_SECRET` | `/api/siwe/nonce` answers 503 `wallet-sign-in-not-configured`; the sign-in page hides the wallet door and says why. Magic link is unaffected. |

The wallet session is the same `vg_session` cookie, with the same `Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`
attributes. Its payload carries the address and no Supabase token; `lib/session-refresh.ts` never refreshes it, because
there is nothing to refresh and its lifetime is the cookie's.
