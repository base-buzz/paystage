# `vouchguard_passes` (#607)

**This file is the DDL. It has not been run.** The lane does not apply migrations; the operator applies this to the
project the Worker already talks to.

One row is one pass issued by one signed-in user. The dashboard reads `where owner_id = <session user>` and does not link
to, scan or infer any other tenant's rows.

## DDL

```sql
-- The pass a signed-in user issued. `owner_id` is the Supabase auth user id; it is the tenant key and nothing else is.
create table if not exists public.vouchguard_passes (
  id                uuid primary key,
  owner_id          uuid not null references auth.users (id) on delete cascade,
  -- SHA-256 hex over `<salt>:<lower-cased address>`. The address is never stored, here or anywhere else.
  owner_email       text not null check (owner_email ~ '^[0-9a-f]{64}$'),
  max_per_call_usdc numeric(20, 6) not null check (max_per_call_usdc > 0),
  max_per_day_usdc  numeric(20, 6) not null check (max_per_day_usdc > 0),
  -- Optional never-renewing lifetime ceiling enforced by the guard (#1319 / c_cum-03).
  max_total_usdc    numeric(20, 6) check (max_total_usdc is null or max_total_usdc > 0),
  expires_at        timestamptz not null,
  payees            text[] not null default '{}',
  -- Optional CAIP-2 allow-list; empty means no network restriction beyond the policy.
  allowed_networks  text[] not null default '{}',
  -- The mandate this pass was issued against, or the explicit 'no-mandate' marker (#1111).
  mandate_serial    text check (
    mandate_serial is null
    or mandate_serial = 'no-mandate'
    or mandate_serial ~ '^vch_[A-Za-z0-9_-]{22,64}$'
  ),
  created_at        timestamptz not null default now(),
  revoked_at        timestamptz,
  -- Filled only when a signer exists. The app currently leaves it null and says so (lib/passes.ts → buildPkpass).
  pass_bytes        bytea,
  constraint vouchguard_passes_call_le_day check (max_per_call_usdc <= max_per_day_usdc),
  constraint vouchguard_passes_payees_nonempty check (cardinality(payees) > 0),
  constraint vouchguard_passes_expiry_future check (expires_at > created_at)
);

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
  created_at    timestamptz not null default now()
);

create index if not exists vouchguard_pass_ledger_pass_at_idx
  on public.vouchguard_pass_ledger (pass_id, at asc);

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

`owner_email` is `sha256(<salt>:<address>)`, computed with WebCrypto in `lib/auth.ts → hashEmail`. The salt is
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

## What this block does not do

- It does not create the Supabase project, enable email auth, or set an SMTP sender; those already exist.
- It does not issue a `.pkpass`. `apps/vouchguard` does not depend on `@paystage/pass` and has no Apple Pass Type ID
  certificate, so `buildPkpass` in `lib/passes.ts` returns `null` and the dashboard says the row is real while the card
  is not. Wiring it in means adding that package to this app and a certificate binding; no schema change is needed
  (`pass_bytes` is already there).
- It does not implement revoke or refresh of `pass_bytes`; `revoked_at` exists so a later revoke statement has a home.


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

**The mandate link (#1111).** A pass row carries the signed mandate serial it was issued against,
or the explicit `no-mandate` marker. `apps/vouchguard/src/lib/pass-artifacts.ts → getPassArtifact()`
reads the row and, when linked, the hosted mandate's live state: a hosted `mandates.state='revoked'`
makes the next pass fetch return `voided: 1`, while a pass with no mandate is unaffected and its
mandate is never fetched.
