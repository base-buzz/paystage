# #196 — RecordSeal master plan freshness cron (ops patch)

This is the #196 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-196`, while every file the row names (`bin/master-plan-freshness.mjs` plus the
`docs/state/crons.md` record) lives in the ops repo. This lane cannot write `/work/.wt/ops-run`. The
patch is the durable delivery (same convention as `patches/190-auto-merge-push-refusal/`,
`patches/78-lane-propose-runtime-files/` and `patches/1894-per-accept-payee-mode/`).

## Provenance

| Fact | Value |
|---|---|
| Row | #196 — `RecordSeal master plan freshness: cron every 2-4 hours checks docs/MASTER-PLAN.md against closed RecordSeal milestones, live deploys and repo changes and queues an update lane to append completion events and refresh status` |
| Row source | `public.backlog_rows#196`; `loop.items.repo = paystage` (target repo is `base-buzz/paystage-ops`) |
| Patch base | ops `origin/main` `7fa0168462ed789d9a3326ddb4bfb1b9919a45a5` (2026-12-31) |
| Patch | `patches/196-master-plan-freshness/master-plan-freshness.patch` (`git format-patch` mbox, one commit `0bf62aa10`) |
| Built in | scratch clone `/work/.wt/paystage-196/artefacts/ops-196/ops` |
| Lane branch | `lane/196-recordseal-master-plan-freshness-cron-every` |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/196-master-plan-freshness origin/main
git am /work/.wt/paystage-196/patches/196-master-plan-freshness/master-plan-freshness.patch
TMPDIR=/work/tmp node --test bin/master-plan-freshness.test.mjs     # 16 pass, 0 fail
node bin/check-master-plan-freshness.mjs                            # exit 0
```

Then install the host timer from `docs/state/host-queue.md` (2026-12-31 card):

```sh
sudo install -m 0644 /work/.wt/ops-run/systemd/paystage-master-plan-freshness.service /etc/systemd/system/paystage-master-plan-freshness.service
sudo install -m 0644 /work/.wt/ops-run/systemd/paystage-master-plan-freshness.timer   /etc/systemd/system/paystage-master-plan-freshness.timer
sudo systemctl enable --now paystage-master-plan-freshness.timer
```

Then relabel row #196 to `repo = ops` in the store and propose the ops commit against #196; a lane
cannot relabel its own row.

## What the patch adds

1. **`bin/lib/master-plan-freshness.mjs`** — pure comparison, decision and row shaping:
   - `comparePlan()` parses `docs/MASTER-PLAN.md` (stated last-updated date, row ids incl. ranges
     `#2157-#2161`, cited commit shas, live-state claims, API version/receipt alg) and compares it with
     (a) closed RecordSeal rows (`loop.items` closed / `backlog_rows` done), (b) live
     `recordseal.app` + `api.recordseal.app/health` probes, (c) recordseal repo commits newer than the
     plan date. Every difference is an item with a stable key; a failed probe or unreadable store is
     `unverified` (exit 2), never fresh.
   - `decideAction()` files once per differing set (an open `[master-plan-freshness]` row or the same
     state signature files nothing), clears on fresh.
   - `buildUpdateRow()` shapes the update lane row (`property: recordseal.app`, `gate: none`, every
     differing item named in `behind:` lines).
   - `fileAndQueue()` files `public.backlog_rows`, registers the producer session
     `session-master-plan-freshness`, and enqueues the row in `loop.items` (`kind: product`,
     `repo: paystage`).
2. **`bin/master-plan-freshness.mjs`** — the cron CLI (run under `loop-db-env.sh`): reads the plan from
   `RECORDSEAL_REPO` (default `/work/tmp/rs-standalone/recordseal`), probes both live URLs, reads the
   loop store, reports `fresh` (0) / `behind` (10, differing items named and one update lane row queued)
   / `unknown` or unreadable (2). It writes `docs/state/master-plan-freshness.json` on every run (also in
   `loop.state_files`), so a run is never a silent no-op, and it never edits the plan.
3. **`bin/master-plan-freshness.test.mjs`** — 16 fixture tests (plan parsing, closed-row/repo-commit/
   live-drift/missing-plan/unknown-probe cases, dedupe edge, row shape, queue order, CLI exit codes and
   state record).
4. **`bin/check-master-plan-freshness.mjs`** — deterministic guard registered in `ci/ops-checks.json`;
   drives the CLI over temp fixtures and asserts `docs/state/crons.md`, the systemd units (2-4h cadence)
   and the host-queue card exist.
5. **`systemd/paystage-master-plan-freshness.{service,timer}`** — every 3 hours at `:17` UTC
   (`00,03,06,09,12,15,18,21:17:00 UTC`, `Persistent=true`), `User=dsh`, under `loop-db-env.sh`.
6. **`docs/state/crons.md` §23**, **`docs/state/host-queue.md`** install card and
   **`docs/runbooks/script-index.md`** entry record the schedule and the install step.

## Verification run in this lane (scratch ops clone at `7fa016846`)

```sh
TMPDIR=... node --test bin/master-plan-freshness.test.mjs   # tests 16, pass 16, fail 0
node bin/check-master-plan-freshness.mjs                    # exit 0
systemd-analyze calendar '*-*-* 00,03,06,09,12,15,18,21:17:00 UTC'   # next elapse 03:17 UTC
systemd-analyze verify systemd/paystage-master-plan-freshness.{service,timer}  # exit 0
LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop node bin/master-plan-freshness.mjs --dry-run --repo /work/tmp/rs-standalone/recordseal
# → BEHIND — 15 differing items (plan missing from the recordseal checkout + 14 closed RecordSeal rows);
#   would file "RecordSeal master plan update: append 14 completion event(s), refresh 1 status item(s)"
#   · exit 10
# File+enqueue SQL proven in a rolled-back transaction: loop.register producer + backlog_rows insert
#   + loop.enqueue(row, …, 'product', 'paystage', …) returned a queued item, then ROLLBACK.
```

## Re-verification on ops `origin/main` `d95b6e776` (2026-12-31)

`git am` of the patch applies cleanly on `d95b6e776` (one commit after the original base). In a fresh
scratch clone: `node --test bin/master-plan-freshness.test.mjs` — 16 pass, 0 fail; `node
bin/check-master-plan-freshness.mjs` — exit 0. Dry-run against the live store and the mirrored plan:
`BEHIND — 9 differing item(s)`, exit 10, `would file: RecordSeal master plan update: append 9
completion event(s), refresh 0 status item(s) [master-plan-freshness]` — the extra item is closed
RecordSeal row #197 (closed 2026-12-31).

## Live verification still owed by the push identity / host

- The units are a host object: the lane has no sudo and writes outside `/work` is forbidden, so the
  timer is not installed yet — the install card is in `docs/state/host-queue.md` (2026-12-31).
- The plan was mirrored into `/work/tmp/rs-standalone/recordseal/docs/MASTER-PLAN.md` (20,818 bytes,
  2026-12-31 01:02Z) after the plan-missing run above. Re-run against the live checkout and store on
  2026-12-31: `BEHIND — 8 differing item(s)` (the closed RecordSeal rows #2182, #2189, #2179, #2168,
  #2204, #2201, #2180, #78), exit 10, `would file: RecordSeal master plan update: append 8 completion
  event(s), refresh 0 status item(s) [master-plan-freshness]`. The rows the mirrored plan already
  names (#2157-#2161, #2197, #2161) no longer differ.
