# The admin Research tab's queue source — split into two rows (#1615)

**Date:** 2026-12-18 (UTC). **Status:** blocker; the row's drop-if fired. **No console change in
this lane.** The admin Worker cannot read the ops repo file to `docs/research-backlog.md`, and the
loop API has no research-queue field. #1615 therefore splits into **row A (loop API research
fields)** and **row B (the tab)**. Neither `research_seeds` nor `research_rows` is the research
queue.

## What was measured

| source | reader | shape on 2026-12-18 | live? |
|---|---|---|---|
| `docs/research-backlog.md` | ops tree only; not in this repo, not in `loop.documents` | 529 `R#` rows at 17:27Z: 348 answered, 48 queued, 130 no status, 3 other; last commit `a4053639` at 17:27:07Z | **yes**; changes continuously |
| `loop.research_claims` | loop DB only; not on PostgREST | 300 rows: 282 answered, 18 `answered_at is null` (14 running, 4 reclaimed); last claimed 17:21:14Z, last answered 17:26:58Z | **yes** |
| `research_seeds` | PostgREST (`selectRowsStrict`) | 31 rows: 29 open, 2 rejected; newest `updated_at` 2026-12-02 | no; old seed experiment |
| `research_rows` | PostgREST | 36 rows: 13 answered, 23 queued; every `updated_at` 2026-12-01T05:01:16Z | no; unsynced mirror |

Reproduction (all read-only; no secret is printed):

```sh
# 1. the R# backlog file
node -e '
const fs = require("fs");
const rows = fs.readFileSync("/work/.wt/ops-run/docs/research-backlog.md", "utf8")
  .split("\n").filter((l) => /^\|\s*R\d+\s*\|/.test(l));
const n = { total: rows.length, answered: 0, queued: 0, unset: 0, other: 0 };
for (const line of rows) {
  const status = line.split("|").map((c) => c.trim())[7] ?? "";
  if (/answered/.test(status)) n.answered++;
  else if (/queued/.test(status)) n.queued++;
  else if (!status) n.unset++;
  else n.other++;
}
console.log(n);
'
# -> { total: 529, answered: 348, queued: 48, unset: 130, other: 3 }
git -C /work/.wt/ops-run log -1 --format="%h %ci %s" -- docs/research-backlog.md
# -> a4053639 2026-12-18 17:27:07 +0000 R607: the published limits tested…

# 2. the two PostgREST tables
/work/.wt/ops-run/bin/with-secret supabase node -e '
(async () => {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  for (const table of ["research_seeds", "research_rows"]) {
    const res = await fetch(`${url}/rest/v1/${table}?select=id,status,updated_at&limit=1000`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const rows = await res.json();
    const counts = {};
    for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
    console.log(table, { n: rows.length, counts, newest: rows.map((r) => r.updated_at).sort().at(-1) });
  }
})();
'
# -> research_seeds n=31 { open: 29, rejected: 2 } newest 2026-12-02T07:59:16.272492+00:00
# -> research_rows n=36 { answered: 13, queued: 23 } newest 2026-12-01T05:01:16.620492+00:00

# 3. the loop DB
cd /work/.wt/ops-run && ./bin/loop-db-env.sh node -e '
const pg = require("pg");
(async () => {
  const c = new pg.Client({ connectionString: process.env.LOOP_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const claims = await c.query(`select count(*)::int as total,
      count(*) filter (where answered_at is null)::int as queued,
      count(*) filter (where answered_at is not null)::int as answered,
      max(claimed_at) as last_claimed_at, max(answered_at) as last_answered_at
    from loop.research_claims`);
  const docs = await c.query(`select count(*)::int as n, max(updated_at) as newest from loop.documents`);
  const backlog = await c.query(`select slug from loop.documents where slug = $1`, ["docs/research-backlog.md"]);
  console.log({ claims: claims.rows[0], docs: docs.rows[0], backlogDoc: backlog.rows });
  await c.end();
})();
'
# -> claims { total: 300, queued: 18, answered: 282, last_claimed_at: 2026-12-18T17:21:14.037Z,
#            last_answered_at: 2026-12-18T17:26:58.686Z }
# -> docs { n: 282, newest: 2026-12-18T10:04:21.194Z }, backlogDoc []
```

The console's two live read paths do not cover this:

- **PostgREST:** `research_seeds` is the stale table the tab currently reads. `research_rows`
  has only 36 rows from 2026-12-01; `bin/research-rows-sync.mjs` has no in-tree scheduler entry,
  so it cannot be treated as current (and its blank-status-to-queued mapping is lossy anyway).
- **Loop API (`LOOP_API_URL` + bearer token):** `/telemetry` returns `generated_at`, `window`,
  `last_tick`, `hours`, `sessions`, `queue`, `properties`, `properties_basis`, `merge_health`,
  `telemetry_manager` — no research block. `/insights/research.queue_depth` exists, but it is a
  windowed (`claimed_at > now() - window`) per-lever aggregate of `loop.research_claims`: no
  subject list, no all-time totals, no last-update field. `/documents` has 282 documents
  (last import 2026-12-18T10:04Z) and **no** `docs/research-backlog.md` slug, so the existing
  document reader cannot serve the file. `loop` is not exposed on PostgREST by decision
  (2026-12-12), so the Worker cannot query `loop.research_claims` directly.

The backlog file is in `/work/.wt/ops-run/docs/research-backlog.md`; `find` over the paystage repo
finds no `research-backlog.md`. The console deploys without the ops repository, so no Worker
path can read it.

## Row A — the loop API exposes the research queue and claim ledger

**Where:** `bin/loop-api.mjs` (ops tree), with a parser helper and a test fixture if useful. The
loop API already runs on the host beside the file and holds the loop DB credential, so it is the
only existing service that can read both sources.

**New authenticated endpoint:** `GET /research` (same bearer check as `/telemetry`). It must
return, from the live file and the live table in one answer:

```json
{
  "generated_at": "2026-12-18T18:20:00.000Z",
  "source": {
    "queue": "docs/research-backlog.md",
    "claims": "loop.research_claims",
    "queue_as_of": "2026-12-18T17:27:07.000Z",
    "claims_as_of": "2026-12-18T17:26:58.686Z"
  },
  "queue": {
    "total": 529,
    "answered": 348,
    "queued": 48,
    "unset": 130,
    "other": 3,
    "queued_subjects": [
      { "id": "R5", "subject": "Does Base USDC honour ERC-1271 …?", "lever": "T", "gate": "money" }
    ]
  },
  "claims": {
    "total": 300,
    "answered": 282,
    "queued": 18,
    "reclaimed": 4,
    "last_claimed_at": "2026-12-18T17:21:14.037Z",
    "last_answered_at": "2026-12-18T17:26:58.686Z"
  }
}
```

Rules for row A:

- Parse the backlog table's existing columns — `id`, `subject`, `lever`, `settled by`, `outputs`,
  `gate`, `status` — and count by the **status column**. `queued` means the status says
  `queued`; `answered` means it says `answered`; a blank status is **`unset`**, not queued
  (folding it in is what makes `research_rows` wrong). Anything else is `other`. The counts must
  sum to `total`.
- `queued_subjects` is every `R#` row whose status is `queued`, carrying its lever (`D`/`R`/`T`/`P`
  from the file) and gate. It is **not** the claim ledger's `answered_at is null` rows: those are
  claimed/running work, which is a different set.
- `claims` is computed from `loop.research_claims`: `total`, `answered` (`answered_at is not
  null`), `queued` (`answered_at is null`), `reclaimed` (`claimed_by` starts `reclaimed@`),
  `last_claimed_at` (`max(claimed_at)`), `last_answered_at` (`max(answered_at)`). The table has
  no `updated_at`; these two timestamps are the last-update facts.
- A missing file or missing table is a named failure (`503`/`409`, `error` plus `missing`) — never
  zeros, never an empty `queued_subjects`. Reading fails closed; do not fall back to
  `research_seeds` or `research_rows`.
- `queue_as_of` is the file's mtime (a parsed date is optional extra); `claims_as_of` is the
  newest of the two claim timestamps. Both are what the tab prints as "last update".
- Alternative considered and not chosen: import the backlog into `loop.documents` and read it via
  `/documents/<slug>`, plus a separate claims-summary endpoint. That needs a scheduled import and
  produces two calls and two staleness clocks; the loop API can read the file where it lives.

## Row B — the tab renders it; `research_seeds` stops being the queue

**Where:** `apps/console/src/lib/admin-research.ts`,
`apps/console/src/components/admin/tabs/ResearchTab.tsx`,
`apps/console/src/lib/admin-charts.ts`, `apps/console/src/lib/admin-fixtures.ts`, the admin tests,
and optionally `apps/console/src/app/api/admin/research/route.ts`.

Done-when for row B:

- `readResearch` calls the loop API's `/research` (via a reader shaped like
  `readLoopTelemetry`, with `not_configured` / `forbidden` / `unreachable` /
  `source_unavailable` states). It no longer calls
  `selectRowsStrict("research_seeds", SEED_SELECT)`, and the tab does not present `research_seeds`
  as the research queue. (`research_seeds` stays where it already is: `/manifest` and
  `/api/seeds`, which are the seed experiment, not this queue.)
- The tab names its sources: `docs/research-backlog.md` and `loop.research_claims`.
- It renders: status counts (`queued`, `answered`, `unset`, `total`); the queued subjects with
  their levers; claim-ledger totals (`total`, `queued`, `answered`, `reclaimed`); and the last
  update time (`queue_as_of` / `claims_as_of`). The unset count is shown, never folded into either
  queue or answered.
- A missing, forbidden, unreachable or unavailable source is **one named banner** and no panels.
  No figure renders as `0` from a failed read. An empty queue is `0` only when the API said
  `ok` with a measured zero.
- `researchCharts` is rebuilt from the same object (no stale seed series); the research fixtures
  and tests cover status counts, a queued subject plus its lever, claim totals, last update, the
  missing-source banner, and a source assertion that `research_seeds` is not read by this tab.

## What this lane did and did not do

- Added this split note only. No console code, test, fixture or loop API file was changed.
- Did not write the ops tree. Row A belongs to an ops lane; row B to a console lane.
- No UI screenshot or vision review: no rendered page changed.
