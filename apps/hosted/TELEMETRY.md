# PayStage Telemetry

PayStage records lightweight telemetry for every payment-path request so the
console can show volume, latency, and issues. Telemetry is **fire-and-forget**:
the payment path never fails because of a telemetry write.

## Secrets

Set these as Worker secrets — never commit them to the repo.

```sh
# mainnet
wrangler secret put SUPABASE_URL
wrangler secret put SUPABASE_SERVICE_ROLE_KEY
wrangler secret put PAYSTAGE_PROVENANCE_KEY

# sepolia
wrangler secret put SUPABASE_URL --env sepolia
wrangler secret put SUPABASE_SERVICE_ROLE_KEY --env sepolia
wrangler secret put PAYSTAGE_PROVENANCE_KEY --env sepolia
```

`SUPABASE_SERVICE_ROLE_KEY` is server-only. Do not expose it to the browser or
to any client bundle.

## Source header

Every request may include:

```
x-paystage-source: dev-loadgen | our-probe | operator-agent | unknown-agent
```

- `dev-loadgen` — traffic this project generated with its load generator.
- `our-probe` — traffic this project generated to check the service (uptime probe,
  canary, conformance, CI/e2e, the try-it demo).
- `operator-agent` — a caller that labels itself as an agent acting for its operator.
  It is a claim by the caller, never inferred from an IP, user agent or referrer.
- `unknown-agent` — no label arrived, or a label this reader cannot place. It is not
  a claim that the caller is external.

An absent or unrecognised header is recorded as `unknown-agent`. `events.source`
records who caused the call; a free call is recorded as `decision = "free"`, because
price is not provenance.

### One release of dual-read

Rows written before this vocabulary still store `real`, `synthetic`, `test` or
`free-tier`. The header accepts those values and the console maps them on read —
`synthetic` → `dev-loadgen`, `test` → `our-probe`, `real` and `free-tier` →
`unknown-agent` — without rewriting the rows, so historical counts stay in one
bucket. New writes use the four labels above.

## Caller provenance (#430)

`source` records what kind of caller it was, as labelled by the caller. It
cannot answer the question the 90-day test publishes: how many *non-own*
callers use the gate, and whether they come back.

Every event also carries `caller_provenance`, set **only** from a signed header:

```sh
x-paystage-provenance: own-ci | own-loadgen | own-probe
x-paystage-provenance-sig: <hex HMAC-SHA256 of the provenance value>
```

The signature is verified with Web Crypto against `PAYSTAGE_PROVENANCE_KEY`.
A missing key, missing header, missing/malformed signature, value outside the
allowlist, or a mismatch all resolve to `unknown`. The check never throws and
never logs the key or the signature. Nothing is inferred from an IP, user
agent or referrer.

`unknown` is **not** "external". It is the absence of a signed label, and it
is printed as its own bucket. An external caller who sends no header is
indistinguishable from one of ours that does not sign.

The weekly line is `node scripts/caller-provenance-report.mjs` from the repo
root; run it through `/work/ops/bin/with-secret supabase …` so it can read the
events table. If it cannot reach a live source it prints `unknown` and exits
non-zero rather than inventing a number.

## Cross-property referral (#991)

A landing event may carry two **declared property labels**, both nullable:

- `referrer` — the property the page is on, e.g. `paystage.xyz`;
- `destination` — the property a declared outbound click leads to, e.g. `402board.com`; null on a page view.

They are values our own landing pages pass explicitly in the event call
(`apps/console/src/lib/pageview.ts`). Nothing is read from the browser's `Referer` header, a URL, an IP or a user
agent, and a value outside the property allowlist is stored as `null`. A public caller can still send an allowed
label — that is the same caller-claimed status as `source` and `channel`, not proof of a visit.

The columns are nullable, so prior rows and every writer that does not declare them keep the existing row shape. The
exact SQL to apply through the Supabase Management API (the route the 2026-11-30 `source` widening used) is:

```sql
alter table public.events add column if not exists referrer text;
alter table public.events add column if not exists destination text;

comment on column public.events.referrer is
  'Property domain declared by our own page, for example paystage.xyz. Never read from a Referer header.';
comment on column public.events.destination is
  'Property domain a declared outbound click leads to, for example 402board.com. Null on a page view.';
```

Until that is applied, the writer drops the two fields (the same allowlisted PGRST204 retry as `payer` and `channel`)
rather than silencing telemetry.

The weekly question — "paystage → 402board per week" — is answered from the store by
`apps/hosted/sql/events_cross_property_weekly.sql`, which groups on the event timestamp and filters exactly those two
values.

## Schema / migrations

Telemetry tables are created by migrations that are **deliberately not published in this repository** (operator decision, 2026-11-28): a
schema in a public repo is a standing invitation to fork it into a half-applied state. The SQL lives with the operator and is applied to a
project directly; the shapes are described below and in `docs/specs/mandate.md`. Apply migrations with the
Supabase CLI:

```sh
supabase db push
```

Tables:

- `events` — one row per payment-path request (`ts`, `source`, `tool`,
  `decision`, `reason_codes`, `network`, `latency_ms`, `amount_usdc`,
  `tx_hash`, `request_id`, `caller_provenance`, `error_class`, plus the nullable
  `referrer` and `destination` labels above).
- `incidents` — operator-authored incidents (`opened_at`, `closed_at`,
  `severity`, `title`, `summary`, `status`, `public`).

## Public status endpoint

`GET /v1/public/status` is unpaid and unauthenticated. It returns a small JSON
summary (flags, uptime, incident count) used as a fallback when the console has
no Supabase credentials configured.

## Guarantees

- Writes are fire-and-forget; failures are logged and swallowed.
- The payment path never blocks on telemetry.
- Secrets are only read server-side via `wrangler secret`.
- Never commit `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` to git.
