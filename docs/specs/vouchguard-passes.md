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
  -- #1079: the operator envelope's lifetime / 30-day cap.
  max_total_usdc    numeric(20, 6),
  expires_at        timestamptz,
  payees            text[],
  -- #1079: CAIP-2 ids, e.g. {eip155:8453}.
  allowed_networks  text[],
  -- #937: the signed mandate this row records. Null for a row the dashboard form issued,
  -- which is a local record and has no verification page.
  mandate_serial    text,
  created_at        timestamptz not null default now(),
  revoked_at        timestamptz
);

create index if not exists vouchguard_passes_owner_created_idx
  on public.vouchguard_passes (owner_id, created_at desc);

-- The per-pass spend ledger (#997 / #1319). One row per attempt; `outcome='allowed'` rows are
-- summed by the guard against max_per_day_usdc / max_total_usdc, and `refused` rows carry the
-- rule that refused them for the detail page. Applied by hand with apps/vouchguard/sql/pass_enforcement.sql.
create table if not exists public.vouchguard_pass_ledger (
  id            bigserial primary key,
  pass_id       uuid not null references public.vouchguard_passes (id) on delete cascade,
  at            timestamptz not null,
  amount_atomic numeric(38, 0) not null check (amount_atomic >= 0),
  outcome       text not null check (outcome in ('allowed', 'refused')),
  payee         text,
  network       text,
  asset         text,
  rule          text,
  request_id    text,
  tx            text,
  -- #1904: the 402 quote this attempt faced (amount, payee, resource, network); added by
  -- apps/vouchguard/sql/pass_ledger_quote.sql for tables created before it existed.
  quote         jsonb,
  created_at    timestamptz not null default now()
);

create index if not exists vouchguard_pass_ledger_pass_at_idx
  on public.vouchguard_pass_ledger (pass_id, at asc);
```

## Row-level security

The Worker uses the **anon key plus the user's access token** — never a service-role key on a public path (the app
refuses one by name). So RLS is the barrier, and the policies are deliberately the minimum: a user can read, insert and —
since #1307 — edit only their own rows, and nothing else. There is no delete policy. An update policy is owner-scoped: it
lets the owner lower the cap, edit an active pass and revoke, and it cannot change `owner_id`. The #1079 DDL is
`apps/vouchguard/sql/pass_limits.sql`, the #937 column is `apps/vouchguard/sql/pass_mandate.sql`, and the #1307 active-only
update policy is [`apps/vouchguard/sql/pass_edit.sql`](../../apps/vouchguard/sql/pass_edit.sql); apply each once by hand,
like the hosted pass-registration DDL. #1307 replaces the earlier owner-only update policy with
`USING (owner_id = (select auth.uid()) and revoked_at is null)` and the matching `WITH CHECK`: a revoked or expired row
matches no update, and the edit PATCH additionally filters `revoked_at=is.null` and `expires_at=gt.<now>` and never sends
`owner_id` or `revoked_at`. Revoking also uses the owner-scoped update policy and terminal trigger in
[`apps/vouchguard/sql/pass_revocation.sql`](../../apps/vouchguard/sql/pass_revocation.sql); the trigger refuses any
change to a non-null `revoked_at` so a blanket update cannot un-revoke the row. A wallet session has no Supabase JWT, so
`revokePass` writes with the server-side service key and sends `holder_address=eq.<signed address>`; it never trusts a
posted owner.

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

-- #1079 + #1307: the owner may lower a cap, edit an active pass or set revoked_at. The policy's
-- USING and WITH CHECK both name the session, so an update cannot move a row to another owner;
-- the active-only clause (#1307, apps/vouchguard/sql/pass_edit.sql) refuses a revoked row, so an
-- edit cannot un-revoke it.
drop policy if exists "vouchguard_passes_update_own" on public.vouchguard_passes;
create policy "vouchguard_passes_update_own"
  on public.vouchguard_passes for update
  to authenticated
  using (owner_id = (select auth.uid()) and revoked_at is null)
  with check (owner_id = (select auth.uid()) and revoked_at is null);

-- No policy for anon: signed-out reads and writes get zero rows, not an error that could be mistaken for an empty list.
revoke all on public.vouchguard_passes from anon;
grant select, insert on public.vouchguard_passes to authenticated;
grant update on public.vouchguard_passes to authenticated;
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
| Revocation-statement signing key | `VOUCHGUARD_REVOCATION_KEY`, `SIWE_SESSION_SECRET`, `VOUCHGUARD_EMAIL_SALT`, `SURVEY_IP_SALT` |
| Server-side service key (wallet issue and wallet revoke) | `VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |

The fallbacks mean the deployment needs **no new secret**: the brand site's existing three are reused. A service-role key
is refused on the public read path (`readAuthConfig` returns `null`), because it would make every RLS policy irrelevant;
the two server-only write paths (wallet issue, wallet revoke) read it directly instead.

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
to a `PassRecord`, and asks the package for the vault face — `posterGeneric` primary with the `storeCard` fallback
(#1521). No `pass_bytes` column is needed: the row is the source, and a fresh card is built on demand, so a revoked row
is emitted with `voided: true` and the row's own `expires_at` is the `expirationDate`. The card reads `agent_label`
from the row when the column exists (falling back to `YOUR AGENT`), carries the row's payees on the back, and bundles
every vault asset (background, logo@2x, strip@2x) through the generated module; `listPasses` retries without
`agent_label` on a project whose schema predates that column.

The four secrets are `APPLE_PASS_P12_BASE64`, `APPLE_PASS_P12_PASSWORD`, `APPLE_PASS_TYPE_ID` and `APPLE_TEAM_ID`; the
exact `wrangler secret put` / `.dev.vars` names are in `apps/vouchguard/README.md`. Apple's WWDR G4 intermediate is
embedded in the package (public certificate, pinned fingerprints), not set as a secret. If any secret is absent the route
answers `503` naming it and the page keeps saying `card=unavailable` with that reason.

## Revoking a stored pass (#1306)

`POST`-less here on purpose: the dashboard's server action `revokePassAction` calls `revokePass(session, id)` from
`lib/passes.ts`, and `lib/revocation.ts` signs a statement naming `{ serial, owner, revoked_at }` with HMAC-SHA-256 over
canonical JSON. The owner is taken from the session (Supabase user id for a magic-link session, lower-cased holder
address for a SIWE session) and never from the form.

- **Write:** the PATCH filters `id=eq.<serial>&revoked_at=is.null` plus the session's owner (`owner_id=eq.<user>` or
  `holder_address=eq.<wallet>`), sets `revoked_at` and stores the signed statement in `revocation_statement` when the
  optional column exists (the app retries `revoked_at` alone on a pre-migration table). The echoed row's owner and time
  are checked again before success.
- **Terminal:** a revoked row returns its first `revoked_at` on a repeat click with no second PATCH; the
  `revoked_at=is.null` filter prevents a race from overwriting it; the SQL trigger refuses any un-revoke.
- **Next scan and download:** `/m/<uuid>` reads `revoked_at` and renders revoked (`apps/console/src/lib/vouchguard-pass.ts`);
  the next `GET /dashboard/passes/<serial>/pkpass` builds `pass.json` with `voided: true`.
- **Phone update:** after the write, `lib/pass-updates.ts` moves `updated_tag` in `pass_registrations` for the pass type
  and serial (#719), so the next Wallet list/fetch sees the change. APNs push remains the separate, unavailable seam;
  a failed tag move is reported in the result and does not roll back the revoke.

The migration is `apps/vouchguard/sql/pass_revocation.sql`; it is additive and hand-applied like the rest. The app
works before it is applied, but the trigger (and stored statement) only exist once it is. A dedicated
`VOUCHGUARD_REVOCATION_KEY` is recommended: rotating a fallback secret only makes older stored statements fail
verification, not the row's `revoked_at` or the terminal trigger.

## The operator envelope (#1079)

The dashboard's issue form is prefilled from `apps/vouchguard/src/lib/operator-envelope.ts`:
**50.00 USD lifetime / 30 days, 5.00 USD per call, 10.00 USD per 24h, expires 2027-01-12, revocable, payees limited to
the treasury and x402 settlement addresses, network `eip155:8453`**. The numbers are the operator's decision; tests pin
them, and code must not widen them.

`apps/vouchguard/src/lib/pass-limits.ts` is the **single conversion** from a row to the numbers a surface renders.
`storedPassToRecord()` (which builds the `.pkpass` face) and the dashboard both call `passLimits()`, so the card and the
dashboard cannot disagree about a cap, a window, the expiry, the payees or the network. The Apple pass prints the lifetime
cap, the 24h window, the expiry, the network and the payees as native fields.

### Spend and headroom

The dashboard computes, on the server, from `public.events` (`apps/vouchguard/src/lib/settlements.ts`):

- **spend total** — the sum of `amount_usdc` on `decision = settled`, `network = eip155:8453`, `pay_to` in the pass's EVM
  payees, since the pass was created;
- **settled calls** — the number of those rows;
- **remaining headroom** — `min(cap − spent, per-24h − spent today)`, floored at zero, where "today" is
  the fixed UTC day (00:00–24:00 UTC) the guard's `c_cum` rule enforces — the same `utcDayStartMs` boundary,
  not a rolling 24 hours. One module defines it (`apps/vouchguard/src/lib/day-window.ts`), imported by both
  the settlements read and the pass-ledger summary (#1827).

`public.events` has **no `mandate_serial` column in this base** (#1046 is separate), so the source is the pass's EVM
payees, and the dashboard labels that limitation. A pass with no EVM payee shows "spend not attributable", not `$0.00`; a
failed read shows no number. There is no caller-supplied spend, cap or headroom in the computation.

Lowering the cap uses `setPassCap()`, an owner-scoped PATCH; the next `listPasses()` read and the next `.pkpass` build use
the new value (both are `no-store`).

### Revocation

`revokePass()` writes `revoked_at`. The hosted evaluator accepts an optional `vouchguard_pass` body field and reads the
row through `VOUCHGUARD_SUPABASE_URL` / `VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY` (a small projection: id, revoked_at,
expires_at). A revoked pass refuses the next payment with `do_not_pay` and the reason
`vouchguard.pass.revoked: vouchguard pass <id> was revoked at <iso>`; `reason_codes` carries
`accept.vouchguard_pass.revoked`. An unreadable store is `review`, never `pay`.

## The mandate link (#937)

`mandate_serial` is the `vch_…` serial a pass was issued from. It is set only by the
issuance pipeline (`scripts/issue-vouchguard-pass.mjs`), which signs a mandate with the
issuer key, mints it through `POST /v1/mandate`, builds the `.pkpass` with the real Pass
Type ID certificate, and then inserts this row. The per-call ceiling, 24h window, expiry
and payees are copied from the signed mandate's scope; the lifetime cap and allowed network
come from the operator envelope (#1079), which the row stores and the app enforces. **The
artefact is built from the same record mapping the download route uses**, not from the
mandate alone, so the installed card and the dashboard show the same numbers. A card built
straight from the mandate omitted the envelope's $50 lifetime cap and claimed "issued under
a signed mandate" — a claim the stored row cannot support. `--check <serial>` now compares
the local `.pkpass` to the row (limits, payees, network, serial/QR, voided state) and fails
on any disagreement.

A row with a `mandate_serial` prints that serial in the card's QR, its `altText` and its
back field, and `https://paystage.xyz/m/<serial>` is the live answer. A row without one
keeps the dashboard id and the detail page says plainly that it has no verification page.
Revoking the mandate is a signed statement to `POST /v1/mandate/<serial>/revoke`; the
pipeline then writes `revoked_at` on this row and rebuilds the card with `voided: true` (a
second `--revoke` on an already-revoked serial is that rebuild, and it does not move the
recorded revocation time). The installed card is a signed snapshot, so the VERIFY link and
the hosted evaluator are the live answer; the card itself says so.

## What this block does not do

- It does not create the Supabase project, enable email auth, or set an SMTP sender; those already exist.
- It does not send an APNs push to an installed phone; it moves the update tag so the next fetch sees the revoke
  (#1038/#719 own the push key and HTTP/2 provider).
- It does not apply the #1079/#937 SQL; the operator applies `pass_limits.sql` and `pass_mandate.sql` by hand. The
  pipeline records a row's `mandate_serial`, but a dashboard revoke still uses the pass's own signed statement rather
  than `POST /v1/mandate/:serial/revoke`.

## The enforcement point (#1319)

**A pass is displayed; the guard is the gate.** The guard that reads a pass at payment time is
`@paystage/x402-guard` (`guardFetch`, `paystageClientHook`, `evaluateBeforeCreation`, and the
`@paystage/x402-guarded-client` wrapper), which evaluates the pass **before** a payment payload
is signed. Nothing in `vouchguard.app` or the hosted mandate read claims enforcement on its own.

The guard reads a pass row/object (or a resolver returning one) through its `pass` option and
applies its limits beside the policy:

| Envelope field | Pass field / guard rule |
|---|---|
| `c_tx` | `max_per_call_usdc`, compared in exact atomic units (BigInt), so one base unit over the cap is refused |
| `c_cum` | `max_per_day_usdc` over the fixed UTC day, plus optional `max_total_usdc` for a never-renewing lifetime cap |
| `M` | `payees[]` (EVM addresses case-insensitive; hosts lowercase) |
| `W` | `expires_at`; **W-03** refuses a 402 whose `maxTimeoutSeconds` would settle after `expires_at` |
| `W-02` | optional `validFrom` when present; the general policy window is #1323 |
| `theta` | the guard policy's `require_human_above` returns `review` (the suite's ESCALATE) |
| `K`, `A`, `S` | not expressible on the pass today; the guard policy fields are #1323 |

**The ledger survives a restart.** The guard takes an injected `PassLedger`. `createFilePassLedger(path)`
appends one JSONL line per attempt and reads the whole file on every decision, so a new guard
process over the same file still sees `45c + 45c` already spent and refuses the next `45c` against
a `$1.00` lifetime cap (`c_cum-03`). `createMemoryPassLedger()` is for tests and one-shot processes
only. A ledger that cannot be read or written fails closed (`pass.ledger_unavailable`) — the guard
never treats a missing spend record as zero.

**The cap is a hard filter, not a price signal (#1904).** An over-cap call is refused before
signing and the guard never quotes down or offers a cheaper alternative: the 402 the attempt saw
is the quote it keeps. Whether a cap changes what an agent buys — a $0.25 record versus a $0.02
record of the same product, or a retry after a refusal — is **unmeasured until the pass path has
spend**. At the 2026-12-22 read (R817/R750) the pass store held **0 rows**, no calls went through
the pass path, there was **no pass spend**, and `docs/state` held **no pass ledger rows**; the
closest buyer-side data is not pass behaviour. The guard cannot make an agent choose the $0.02
record over the $0.25 one, and "an agent retries a refused call at a lower price" is not
observed. Each attempt now carries the 402 it faced in `quote` (amount, payee, resource URL,
network) on the pass ledger entry and in the guard verdict; the hosted pass layer's authorisation
receipt and refusal body carry the same join. The retry remains the agent's choice, recorded per
attempt.

**The mandate link (#1111).** A pass row carries the signed mandate serial it was issued against,
or `null` when the dashboard form named none (`mandateSerialOf` treats the legacy `no-mandate`
spelling as no mandate too). `apps/vouchguard/src/lib/pass-artifacts.ts → getPassArtifact()`
reads the row and, when linked, the hosted mandate's live state: a hosted `mandates.state='revoked'`
makes the next pass fetch return `voided: 1`, while a pass with no mandate is unaffected and its
mandate is never fetched.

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
