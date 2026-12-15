# #1257 — reclaim a lease whose worktree and branch are both gone

This row is stored in `loop.items` with `repo=paystage`, so the dispatcher spawned `/work/.wt/paystage-1257` (paystage).
The done-when lives entirely in **`base-buzz/paystage-ops`**:

- `bin/lib/reclaim.mjs` — the reclaim pass (`reclaimExpired`, `loop-reclaim.mjs`)
- `bin/lib/dead-lane.mjs` — the worktree/branch liveness pair
- `bin/lane-start.mjs` — the summary line that reports reclaimed counts

There is no reclaim pass, lease table writer, or `lane-start` anywhere in the paystage repo, and this lane's sandbox
cannot write the ops tree (`/work/.wt/ops-run/tmp` is `Permission denied` under `workspace-write`). The ops change is
therefore carried here as a ready-to-apply patch, `1257-ops.patch`, against ops tree commit `ac72cf7a5`.

## What the patch changes

- `bin/lib/dead-lane.mjs`: adds `branchRefStatus()` and `orphanedLeaseVerdict()`. The verdict is **both** missing:
  worktree absent AND `refs/heads/<branch>` absent. Worktree gone with a branch ref is `collectable`; branch gone with a
  worktree present is `kept`; only both gone is `orphaned`.
- `bin/lib/reclaim.mjs`: scans every `taken` row (not only expired ones), releases an orphaned lease even while its
  lease is live, records the specific reason on the row **and** on a `lane_spawn`/`released` event, and returns
  `released_by_reason` (and `parked_by_reason`) alongside the single total. Expired leases still count as
  `lease_expired`; orphans as `worktree_and_branch_gone`.
- `bin/lane-start.mjs`: reads `released_by_reason` from `loop-reclaim --json` and prints the breakdown in both the
  reconciliation line and the run summary, e.g. `reclaimed 2 released (1 lease expired · 1 worktree and branch gone)`.
- `test/loop/reclaim.test.mjs`: seeds three stale leases (worktree gone only, branch gone only, both gone) on live
  leases and asserts each is kept/collectable or released with the specific reason, plus the release event reason.
- `bin/lane-start.test.mjs`: asserts the summary prints releases by reason, not one total.

## Verification run in this lane (scratch copy of ops + local Postgres 18)

```
patch -p1 < patches/1257-ops-reclaim/1257-ops.patch
LOOP_DB_URL="postgresql://postgres@127.0.0.1:55432/loop_test_reclaim" LOOP_SCHEMA=loop_test_reclaim \
  LOOP_RESET=1 node test/loop/reclaim.test.mjs
# RESULT: 8 case(s), 36 assertion(s), every guard fired
node --test bin/lane-start.test.mjs
# pass 14, fail 0
```

Apply it in an ops worktree:

```
git -C /work/ops worktree add /work/.wt/ops-1257 -b lane/1257-release-a-lease-when-its-worktree-and-its-br origin/main
cd /work/.wt/ops-1257 && git apply /work/.wt/paystage-1257/patches/1257-ops-reclaim/1257-ops.patch
LOOP_DB_URL=... node test/loop/reclaim.test.mjs && node --test bin/lane-start.test.mjs
```

(Do not run the `patch` command above inside the shared `/work/.wt/ops-run` worktree: it is shared by the Master and
research session.)

The row's `repo` label should be repaired `paystage` → `ops` before the next dispatch; there is no `loop.relabel`
writer, so this lane leaves that correction and the row release to the Master.
