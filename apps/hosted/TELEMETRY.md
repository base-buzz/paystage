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
  `tx_hash`, `request_id`, `caller_provenance`, `error_class`), plus two
  nullable landing-page columns: `referrer` and `destination` (#991).
- `incidents` — operator-authored incidents (`opened_at`, `closed_at`,
  `severity`, `title`, `summary`, `status`, `public`).

### Landing-page referrals (#991)

The landing-page beacon (`apps/console/src/components/PageviewBeacon.tsx`) writes a
`source='landing'`, `tool='view'`, `decision='view'` row carrying the user-agent
**class** in `caller_provenance` and, since #991, two optional URLs:

- `destination` — the page the visitor landed on (`https://host/path`).
- `referrer` — the page that sent them, only when it is on the project's own
  hosts (`https://host/path`).

Both are nullable. Values are canonicalised before the write: `https`, no
query string, no fragment, no credentials, at most 500 characters, and only the
request's own host or a project host. A hostile value rejects the whole event
the same way an invalid path does — no row. Still never stored with a page view:
cookie, IP address, raw user agent, or any visitor identifier, which is why the
cross-property count is **arrivals, not unique people**.
`apps/console/sql/cross_property_referrals.sql` is the one query that reads the
two columns.

## Public status endpoint

`GET /v1/public/status` is unpaid and unauthenticated. It returns a small JSON
summary (flags, uptime, incident count) used as a fallback when the console has
no Supabase credentials configured.

## Guarantees

- Writes are fire-and-forget; failures are logged and swallowed.
- The payment path never blocks on telemetry.
- Secrets are only read server-side via `wrangler secret`.
- Never commit `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` to git.
