# @paystage/console

Operational dashboard for PayStage. Next.js 15 App Router, Tailwind v4,
Recharts. Server components fetch Supabase REST + public status.

## Layout

- Public status strip (top)
- Headline metrics: calls by provenance label (24h), issues open, uptime
- Issue flags
- Volume chart, one series per provenance label
- Event feed (source-badged)
- Incidents

Every call carries one of four provenance labels (`dev-loadgen`, `our-probe`,
`operator-agent`, `unknown-agent`); the headline count prints all four, so no
label is folded into a claim it cannot support.

## 402board (`/board`)

`/board` is 402board (#553): one page ranking x402 sellers by attributed
settlements on Base mainnet. It lives in this app rather than a second Next
deployment so it reuses the same `events` read helper (`src/lib/supabase.ts`)
and the committed probe snapshot (`directory.generated.json`) — one data path,
one build, one lockfile. `/board/method` is the method note: the attribution
rule, the exact query, the status vocabulary and the live coverage numbers.

The page is server-rendered and dynamic (`force-dynamic`), reads the index at
request time, and prints the empty board as a sentence ("0 attributed
settlements in the last 24 hours") and an unreadable index as unavailable —
never as zero. `scripts/check-board.mjs` fails the build if a settlement
literal appears, if the page starts fetching on its own, or if the two states
stop being distinct. The domain (`402board.com`) is wired at deploy time, not
in the app.

## Environment

Create `apps/console/.env.local` (never commit):

```
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<server-only-key>
# optional, for select-only access if you don't want the service role:
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
# optional override for public status flags:
NEXT_PUBLIC_STATUS_URL=https://sepolia.api.paystage.xyz/v1/public/status
# server-to-server bearer for POST/GET /api/property/conversion (#1008) and the
# producer routes POST /api/property/installs and POST /api/property/citations (#1099).
# Unset fails closed with a named 503 rather than accepting anonymous conversions.
PROPERTY_CONVERSION_TOKEN=<server-to-server-token>
```

### Conversion producers (#1099)

`recordConversion` is the one writer; two producers feed it:

- **installs** — `POST /api/property/installs` reads npm's `last-day` series for the packages in
  `src/lib/property-producers.ts`, sums them by property, and writes one row per property whose
  day total changed. The scheduled job is `.github/workflows/property-conversions-sync.yml`
  (daily, 06:17 UTC), which runs `scripts/sync-property-conversions.mjs` and holds only
  `PROPERTY_CONVERSION_TOKEN`; the Worker holds the `events` key. A run with no change writes
  nothing and says which property was skipped and why.
- **external_citations** — `POST /api/property/citations` reads the citations ledger at
  `src/lib/citations.ledger.json` and writes one row per citing URL not already in `events`,
  with that URL as `evidence`. Idempotent by URL, so re-reading the ledger writes nothing.

With the events table still missing the property dimension (`#991`), both routes answer
`503 events_missing_column` and write nothing; the moment the migration lands the same calls
write the rows with no code change.

If Supabase env is missing, the dashboard still renders with a
"Telemetry not configured" banner and empty states. Public status flags
are still fetched from `NEXT_PUBLIC_STATUS_URL`.

## Expected tables

- `telemetry_events(id, created_at, source, kind, status, latency_ms, route, message)`
  - `source` ∈ `dev-loadgen | our-probe | operator-agent | unknown-agent`
    (older rows may still store `real | synthetic | test | free-tier`; they are mapped on read)
- `incidents(id, created_at, title, severity, status, summary)`

## Dev

```
npm install
npm run dev
```

## Build

```
npm run build
npm run start
```

## Cloudflare preview (never production)

Preview project name: `paystage-console-preview` (see `wrangler.toml`).
`workers_dev = true`. Do **not** point this at `paystage.xyz`.

```
npm run preview:cf
```

This runs `opennextjs-cloudflare build` then `preview`. Deploy to the
preview worker only:

```
npx opennextjs-cloudflare build
npx wrangler deploy
```

Set the same env vars as Worker secrets/vars in the preview project.
Never commit secrets.

## API

`GET /api/metrics` returns the aggregated `MetricsSummary` JSON
(`Cache-Control: no-store`).

## Container / Railway

`Dockerfile` runs the standalone Node server; the Worker build is unchanged. Build it
from the **repository root**, because the app resolves `../../packages/*` as `file:`
dependencies:

```
docker build -f apps/console/Dockerfile -t paystage-console .
docker run --rm -p 3000:3000 paystage-console
```

`railway.json` in this directory sets the start command, `/api/build` health check and
restart policy. In Railway, set **Config File Path** to `apps/console/railway.json`
and leave the service root at the repository root; the Docker build needs the packages
in its context.
