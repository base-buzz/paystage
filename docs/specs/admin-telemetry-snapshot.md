# Admin telemetry-manager snapshot — #1614 blocker and split

**Status:** blocked. `#1614` splits into the two rows recorded below; no admin code was added in this lane.
**Measured:** 2026-12-18 NZDT against the ops tree and this checkout; note written 2026-12-19 NZDT.

`#1614` asks a signed-in admin tab to show the telemetry manager's snapshot — host mem/disk/load/oom,
per-zone 24h requests, current alerts, waiting-on-Dave and schedule health — from a live read of
`docs/state/telemetry/latest.json` and `docs/state/schedule-health.json`, with missing data shown as
"not recorded" and never as zero.

The row's drop-if is met: **the console Worker cannot read the repo files, the loop API is not extended
with the TM fields, and the loop API is not reachable from the Worker at all.** The files are in the
private ops tree, not in this repository, so there is no live path to fake around.

## What exists today (verified)

| Fact | Evidence |
|---|---|
| The console is a Cloudflare Worker. | `apps/console/wrangler.toml`: `main = ".open-next/worker.js"`. `apps/console/src/lib/endpoint-registry-file.ts` records the platform rule: "a Cloudflare Worker has no durable filesystem". Runtime `fs` paths in the app are explicitly dev-only env overrides (`EXTERNAL_ENDPOINTS_FILE`, `HOSTED_ENDPOINTS_FILE`, `MINT_TAKEDOWNS_FILE`), never set on the deployed Worker. |
| The TM files live only in the ops tree. | `/work/.wt/ops-run/docs/state/telemetry/latest.json` (measured 2026-12-18T01:02:23Z = 14:02 NZDT) and `/work/.wt/ops-run/docs/state/schedule-health.json` (2026-12-18T08:59:26Z = 21:59 NZDT). In this checkout `git ls-files \| grep -E 'telemetry/latest\|schedule-health'` returns nothing and `docs/state/telemetry/` is absent. `https://api.github.com/repos/base-buzz/paystage-ops` answers **404 unauthenticated** (private repo). |
| The loop API has no TM fields. | `bin/loop-api.mjs` `telemetry()` returns `{generated_at, window, last_tick, hours, sessions, queue, properties, properties_basis, merge_health}` (`bin/loop-api.mjs:131-140`). `apps/console/src/lib/admin-loop.ts:8-9` names the same contract and `readLoopTelemetry()` parses only those fields. |
| The loop API is not reachable from the Worker. | `/work/.wt/ops-run/docs/state/host-queue.md:946` (2026-12-17): "`loop-api.paystage.xyz` returns 000 (Cloudflare Tunnel, `cloudflared` inactive on the Z440) … **Decision: no replacement tunnel.** loop-api stays local (127.0.0.1:8788) … the Worker should read it from Supabase (or a scheduled snapshot)". Row `#1639` (`/work/.wt/ops-run/docs/backlog.md:10116`, measured 2026-12-18 23:05 NZDT) has the same failure on the Documents page: "loop API not configured" because `LOOP_API_URL`/`LOOP_API_TOKEN` are unset on the Worker. `apps/console/wrangler.toml` has no `[vars]` block. |
| The `loop` schema is not on PostgREST. | `apps/console/src/lib/admin-loop.ts:6` ("deliberately **not** exposed through PostgREST") and `apps/console/src/lib/properties-query.ts:12`. `loop.admin_daily` exists (ops proposal header: applied 2026-12-18, owner `loop_owner`, 16 columns including `snapshot jsonb`), but TM v1 does not write it and `loop.*` stays off REST. |
| No Worker-readable public table carries the TM snapshot. | `apps/console/sql/admin_daily.sql` defines `public.admin_daily` carrying only `queue.state.*`, `queue.oldest_claim_minutes` and `property.traffic.*`; `scripts/admin-daily.mjs` reads no TM file. No other public table holds `latest.json` or `schedule-health.json`. |

Extending `bin/loop-api.mjs` alone would still leave both gaps: the Worker has no route to the host API,
and the host API's files are outside this repo. The split must therefore bind **delivery to the Worker**
to the first row.

## The split (two rows)

### Row A — make the TM snapshot readable by the console Worker (the blocking row)

**Owner/files:** ops/TM. `/work/.wt/ops-run/bin/telemetry-manager.mjs`, `/work/.wt/ops-run/bin/loop-api.mjs`,
or a dedicated TM→Supabase writer; `apps/console/sql/` if a new public read surface is added.

**One of these live paths, chosen and proven end to end:**

1. **Scheduled snapshot into Supabase (preferred; no tunnel to restore).** TM (which already runs on the
   host and can read its own files) upserts the latest snapshot into a service-role-only `public` table
   (or the existing `loop.admin_daily.snapshot` plus a `public` view/RPC). The console reads it with the
   service key it already uses for `admin_daily`. `loop.*` stays off REST.
2. **Extend the loop API and restore reachability.** Add the block below to `/telemetry` (or a new
   `/admin-telemetry` endpoint), restore a reachable route (Cloudflare Tunnel or another channel), and set
   `LOOP_API_URL` + `LOOP_API_TOKEN` on the console Worker. This also unblocks `#1639`.

**Contract the console will parse** (one block; missing files/blocks are `null`, never `{}` or `0`):

```ts
telemetry_manager: null | {
  state: "ok";
  at: string | null;                 // latest.json.at
  generator: string | null;          // latest.json.generator
  sources: Record<string, {
    at: string | null;
    ageHours: number | null;
    fresh: boolean | null;
    stale: boolean | null;
    missing: boolean | null;
  }>;
  metrics: {
    vitals: null | {
      at: string | null;
      memTotalMb: number | null; memAvailMb: number | null; memUsedMb: number | null;
      load1: number | null; oomKills: number | null; diskFreeGb: number | null;
    };
    traffic: null | {
      ok: boolean | null; at: string | null;
      zones: Array<{
        name: string; ok: boolean | null; status: number | null;
        requests: number | null; bytes: number | null; errors: number | null;
      }>;
    };
    humanQueue: null | { total: number | null; waitingOnDave: number | null };
    sessions_waiting_approval: number | null;
    main: null | {
      repo: string; conclusion: string | null; createdAt: string | null;
      headSha: string | null; status: string | null; url: string | null;
    };
  };
  alerts: Array<{ key: string; message: string }> | null;
};

schedule_health: null | {
  at: string | null;
  targets: number | null;
  unhealthy: number | null;
  sources: Array<{
    title: string; schedules: number | null; healthy: boolean | null;
    kind: string | null; detail: string | null;
    lastTurn: null | { at: string | null; error: string | null; kind: string | null };
    lastDelivery: string | null; provider: string | null; awaiting: boolean | null;
  }>;
};
```

Rules for row A:

- A file that is absent, unreadable or unparseable is `null` for its block; no synthesized object, no zeros.
- A key the file does not carry stays `null`; preserve the file's own `sources[].missing` (never existed)
  and `stale` (older than 24h) booleans rather than recomputing them.
- Never expose `schedule-health.sources[].log` (absolute host log paths) or any credential; error strings
  are passed through for the admin to clip, not rewritten.
- **Acceptance:** from the console's real read path, the payload carries the values in the 2026-12-18
  snapshot (vitals: `memTotalMb`/`memAvailMb`/`memUsedMb`/`load1`/`oomKills`/`diskFreeGb`; seven traffic
  zones with `requests`/`bytes`; `humanQueue.waitingOnDave`; `alerts` keys `main-broken`/`dave-queue`;
  schedule health `targets`/`unhealthy`/sources). With either file moved aside, the block is `null`, not
  zeros. The Worker must not read files from the host filesystem.

### Row B — render the snapshot on the admin tab with "not recorded" semantics

**Files:** `apps/console/src/lib/admin-telemetry.ts` (new), `apps/console/src/lib/admin-loop.ts` (parse the
new block), `apps/console/src/components/admin/tabs/MachineTab.tsx` (panels; optional `NowTab.tsx` for the
alert strip), `apps/console/src/lib/admin-fixtures.ts`, `apps/console/tests/admin-telemetry.test.ts`.

**Render:**

- **Host vitals** — memory used/total and available, `/work` disk free, load1, OOM kills. Each value carries
  `vitals.at`; an absent `vitals` block or absent field prints the literal **not recorded**.
- **Per-zone 24h traffic** — one row per zone: requests and bytes, with `ok`/`status`; `errors: null` prints
  "not reported". Missing `traffic` or a missing `zones` key prints "not recorded" and no zone rows. No
  invented cross-zone total.
- **Current alerts** — `alerts[]` as key + message. An **absent/null** `alerts` is "not recorded" (plus an
  `AbsenceBanner`); a present empty array is "no current alerts" (a measured empty). It must never be shown
  as an empty healthy list when the block was missing.
- **Source freshness** — `sources` rows with fresh/stale/missing so "stale/missing sources" is visible even
  when `alerts` is empty; a missing source is not silently labelled healthy.
- **Waiting on Dave / approval stalls** — `humanQueue.waitingOnDave` and
  `sessions_waiting_approval`. Absent → "not recorded"; a present `0` (the 2026-12-18 file carries
  `sessions_waiting_approval: 0`) is a measured zero and renders `0` beside its source time.
- **Schedule health** — `unhealthy` of `targets` with the file's `at`, and per-source rows: title,
  `schedules`, `healthy`, error `kind` and a clipped error string (no `log` paths). An absent block → "not
  recorded"; `unhealthy: 0` with `targets: 14` is a measured zero.
- **Absence rule:** when `telemetry_manager` is `null` (loop API not extended/unreachable), one
  `AbsenceBanner` names the source and every panel above is omitted; no zero is drawn for any TM field.
- **Tests with a fixture snapshot** (`apps/console/tests/admin-telemetry.test.ts`):
  1. full fixture renders vitals, all seven zones, alerts, waiting-on-Dave, approval stalls and schedule
     health;
  2. absent `metrics.vitals`/`schedule_health` renders the literal "not recorded" and no `0` for those
     fields;
  3. absent individual field (`oomKills: null`) renders "not recorded", not `0`;
  4. present measured zeros (`oomKills: 0`, `unhealthy: 0` of `targets: 14`) render `0` (not "not
     recorded");
  5. `alerts: []` renders "no current alerts", while `alerts: null` renders "not recorded" and the banner;
  6. a zone with `errors: null` renders "not reported";
  7. `telemetry_manager: null` (the pre-extension payload) renders the absence banner and none of the
     panels.
- **Acceptance:** signed-in Machine tab shows the snapshot from row A; missing data is the literal "not
  recorded"; the fixture tests pass; no guard is weakened.

## Why this lane did not add the tab or its test

The drop-if explicitly says to split rather than render a silent zero. With no live source, a tab built now
would show only absences, and the row's done-when ("shows the TM snapshot … from a live read") would still be
unmet. The fixture test in row B is the right place for the "not recorded" behaviour; it needs the parser and
render path that row B creates. `#1614` itself is not closed by this note.

## Notes / unverified

- Worker env vars are not readable from this lane (no secrets access); "`LOOP_API_URL`/`LOOP_API_TOKEN` are
  unset" is taken from `#1639`'s same-day measurement and from `wrangler.toml` carrying no `[vars]`. A
  rendered signed-out page cannot show the signed-in reader's state.
- `loop.admin_daily` existence is taken from the ops proposal header and the 2026-12-18 milestone note; this
  lane did not connect to the database.
- No admin UI was changed, so no screenshot/vision review was performed or needed.
