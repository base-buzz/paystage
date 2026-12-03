# Sift dashboard: Prospects and Costs (#668)

The project is **Sift**. Its public face stays the provenance page on `intel402.xyz`; this plan is
for the private operator surface on `sift402.com`. Only the first two pages are in scope:
**Prospects** and **Costs**. Pipeline, Products, Records and the rest follow the first ETL.

The gate is free tiers only. Any paid plan, upgrade or billing page is `money` and out of scope.
Nothing here reads or writes a plan, and no figure is ever estimated in place of a measurement.

## Route shape

The pages are ordinary server components in `apps/console`, served by the same Worker that already
serves `paystage.xyz`, `402board.com`, `intel402.xyz` and `the402pump.fun`:

| Host on `sift402.com` | Route in the app | What it is |
|---|---|---|
| `/` | `/sift/prospects` | prospects list, default landing page |
| `/prospects` | `/sift/prospects` | the prospects list |
| `/costs` | `/sift/costs` | usage against free-tier limits |

The host-scoped rewrites live in `apps/console/next.config.ts` as `siftRewrite(...)`, beside the
existing `boardRewrite` and `intelRewrite`. The app routes stay addressable at `/sift/prospects` and
`/sift/costs` on any host (localhost, the Worker preview) so the build can be checked before the DNS
record exists. Unknown hosts fall through by design.

Every page is `force-dynamic` with `revalidate = 0`: a cached dashboard is a dashboard that reports
yesterday's score or yesterday's usage.

## How auth gates it

This reuses the sign-in that already exists. There is **no new identity system**:

- the wallet signs one SIWE message through the existing `/api/siwe` routes and receives the
  existing `paystage_siwe_session` cookie (`apps/console/src/lib/siwe/session.ts`);
- `apps/console/src/lib/sift-auth.ts` opens that cookie and checks the recovered address against
  `SIFT_OPERATOR_ADDRESSES`, a comma-separated allowlist of operator addresses;
- the same function is called from `apps/console/src/middleware.ts` for every `/sift/*` request and
  from the score write endpoint. An unauthenticated or non-allowlisted request gets **401** with
  `cache-control: no-store` and `x-robots-tag: noindex, nofollow` — never the page shell and never a
  sign-in form that pretends the page is public;
- the 401 body names the existing sign-in page on the same host (`/console`), so the operator can
  sign in without a second flow;
- if `SIWE_SESSION_SECRET` or `SIFT_OPERATOR_ADDRESSES` is missing, the gate **fails closed**: the
  dashboard is 401, not open. A deployment that forgot the allowlist is a closed dashboard, not a
  public one.

This is the middleware fallback from the dev-page gate discussion. Cloudflare Access may still sit in
front of `sift402.com` as the outer gate; the middleware is the gate that holds even when Access is
absent.

The pages also carry `noindex, nofollow, nocache` metadata. The middleware's 401 carries
`x-robots-tag`, so a crawler that reaches a refused URL is told not to index the answer. `noindex`
is not the access control — the 401 is — but both are required.

## Where the editable score is stored

One row per prospect host in a Supabase table, written server-side through the existing helpers
(`selectRowsStrict` / `upsertRow` in `apps/console/src/lib/supabase.ts`), never through a new client
and never from the browser:

```sql
create table if not exists public.sift_prospect_scores (
  host text primary key,
  score smallint not null check (score between 0 and 5),
  updated_at timestamptz not null default now(),
  updated_by text not null
);
```

`apps/console/sql/sift_prospect_scores.sql` is the operator's copy to paste into the private
migration stream (`scripts/check-migrations-private.mjs` keeps `supabase/` untracked). The table is
small and private; RLS is on with no policy, so only the service role can read or write it.

The write path is `POST /api/sift/prospects/:host/score`, a plain form post from the page. It:

1. re-checks the same session/allowlist gate as the page;
2. validates the host against the committed catalogue and the score as an integer `0..5`;
3. upserts `{host, score, updated_at, updated_by}` keyed on `host`;
4. redirects back to `/sift/prospects` with a 303, so a reload reads the row back.

**A score that is absent is `null`, rendered as `unscored` — never `0`.** A zero is a judgement the
operator made. A missing row is a judgement nobody has made yet, and the table must not conflate them.

The prospects rows themselves come from committed data, not a runtime read of `/work/ops`:

- `apps/console/src/lib/directory.generated.json` (the checked-seller catalogue behind `/directory`
  and the `intel402` API) supplies the host, category, price, payee and verification date;
- `apps/console/src/lib/listings.generated.json` (the market snapshot) supplies the observatory's
  7-day settlements, payers and income where it has that host. Missing is `null`/`unknown`, not `0`.

`apps/console/src/lib/sift-prospects.ts` joins the two by lower-cased host and is the one data path
the page and its tests use. The page prints the snapshot date beside the counts.

## What Costs shows when it cannot read a usage API

The Costs page shows four measured lines when it can read them and the word **`unknown`** when it
cannot. It never substitutes a cached, derived or estimated number.

The app does **not** hold a Supabase management token or a Cloudflare API token today, so the
expected state on `sift402.com` is `unknown` for both providers. The page says which name is
missing, not just that something failed:

| Provider | Usage read | Credentials the read needs | Free-tier limit and source |
|---|---|---|---|
| Supabase | database bytes and storage bytes for the project | `SUPABASE_ACCESS_TOKEN` (Management API personal access token) and `SIFT_SUPABASE_PROJECT_REF` | Free plan: 500 MB database, 1 GB file storage ([supabase.com/pricing](https://supabase.com/pricing), read 2026-12-03) |
| Cloudflare R2 | storage bytes and Class A/B operation counts for the bucket | `CLOUDFLARE_API_TOKEN` (Account Analytics Read), `CLOUDFLARE_ACCOUNT_ID`, `SIFT_R2_BUCKET` | Free tier: 10 GB-month Standard storage, 1M Class A, 10M Class B ([developers.cloudflare.com/r2/pricing](https://developers.cloudflare.com/r2/pricing/), read 2026-12-03) |

The Supabase read is `POST https://api.supabase.com/v1/projects/{ref}/database/query` with
`pg_database_size(current_database())` and the `storage.objects` size sum. The R2 read is the
Cloudflare GraphQL Analytics API (`r2StorageAdaptiveGroups`, `r2OperationsAdaptiveGroups`). Both are
server-only; neither token is ever sent to the browser.

Rules the page enforces:

- **`unknown` is a result, not an error.** A missing token renders `unknown` plus the missing name; a
  token that is present but refused renders `unknown` plus the HTTP status and what it means.
- **Every figure carries its limit source.** The plan name, the limit value and the URL/date it was
  read from sit beside the figure, so a reader can tell a measured 120 MB against 500 MB from a
  figure whose limit was remembered.
- **A snapshot is labelled a snapshot.** R2 storage is read as the latest daily point and labelled
  that way; the 10 GB-month free allowance is a monthly quantity, so the page does not silently call
  a current-bytes snapshot a monthly average.
- **No billing page, no upgrade path.** The page reports usage against the free tier it is on.

## Tests (no network)

- an unauthenticated `/sift/prospects` request is refused with 401 and no page data;
- a signed session for an address outside the allowlist is refused the same way;
- Prospects renders real catalogue rows (asserted against the committed snapshot, so a stale or
  hand-edited row fails);
- a score is written through the route, then read back through the same read path, proving the
  round trip and the `unscored`/`0` distinction;
- Costs renders measured figures from a stubbed response and, with no credentials, renders `unknown`
  naming the missing variables — never a number;
- both pages emit `noindex` metadata.
