# #77 — release a taken lease automatically when a lane exits or is killed (ops patch)

This is the #77 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage`. The row names
`bin/lib/lane-lease.mjs`, `bin/lane-collect.mjs` and `bin/lane-spawn.mjs` — all ops files, and this
lane's workspace-write sandbox cannot write `/work/.wt/ops-run` (the same mislabel/delivery as
`patches/1701-lane-collect-mid-work/` and the earlier #1240/#1257 ops patches).

## Provenance

| Fact | Value |
|---|---|
| Row | #77 — `RecordSeal ops: release the taken lease automatically when a lane exits or is killed` |
| Row source | `public.backlog_rows#77`; `loop.items.repo = paystage` |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | `origin/main` `7fa0168462ed789d9a3326ddb4bfb1b9919a45a5` |
| Patch | `patches/77-release-taken-lease-on-exit/lease-release-on-exit.patch` (`git format-patch` mbox) |
| Lane branch | `lane/77-recordseal-ops-release-the-taken-lease-autom` |
| Row state before delivery | `taken` by `session-c9aec041-ea20-46e8-b46e-49b958ec7fca` |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/77-release-taken-lease-on-exit origin/main
git am /work/.wt/paystage-77/patches/77-release-taken-lease-on-exit/lease-release-on-exit.patch
node --test bin/lib/lane-lease.test.mjs bin/lane-collect.test.mjs bin/lane-collect-final.test.mjs
node bin/check-lane-pool.mjs
```

Then relabel row #77 to `repo = ops` in the store and propose the ops commit against #77. The row is
currently mislabelled `paystage`; an unregistered lane cannot relabel or release it.

## What it fixes

The lease watchdog detected a gone agent pid and then only stopped; the row stayed `taken` with a
120-minute lease until `loop-reclaim` expired it. Stale taken rows therefore kept counting against
the cap (`loop.v_claims`, the Queue tab's `lanes_in_flight`, file leases) even after the lane exited
or was killed.

1. **`bin/lib/lane-lease.mjs`**
   - `laneExitState()` is the positive exit verdict: a dead recorded pid is gone even with an
     unfinished log; a final log with no live pid is gone; a quiet log with no pid is gone; a missing
     worktree or unknown log is `known: false` and never released. A live pid is never released even
     if a final line was written.
   - `releaseLease()` locks the row, checks it is still `taken` by the observed holder and the
     observed `taken_at` (so a late watcher cannot clear a later attempt), then releases through
     `loop.transition(row,'queued',session,null,reason)` — clearing `taken_by` and
     `lease_expires_at` — and records a `lane_spawn/released` event. The file-lease trigger on
     `loop.items` clears the row's file reservations in the same update. Refusals are returned, not
     thrown.
   - `watchLease()` polls liveness at `pollMs` (20s from the CLI) while renewing only every
     `intervalMs` (10m), and on a gone lane calls the release with the claim's `taken_at` guard.
2. **`bin/lane-lease-watch.mjs`** adds `--poll-sec` (default 20), reads `taken_at` with `taken_by`
   at start, and passes both to `watchLease()`.
3. **`bin/lane-collect.mjs`** sweeps gone lanes on each pass: a killed lane whose log has no final
   event is released instead of skipped as "still running"; a finished lane whose collection fails
   (`ahead === 0`, rebase conflict, check-claims failure, gate hold/skip, push refusal, lease-adopt
   refusal, propose refusal) is released with the failure reason instead of staying taken until the
   TTL. The release is guarded by the claim's `taken_at` and the current holder.
4. **`bin/lane-spawn.mjs`** judges the previous worktree lane with the shared liveness rule: a dead
   recorded pid means the lane is not still running, so a released killed row can be claimed again
   even though its log ends without a final event.
5. **`bin/lib/lane-pool.mjs`** frees the slot immediately when the recorded pid is gone, even if
   the log is unfinished — so admission counts live lanes rather than dead ones inside the window
   before the release lands.
6. **`bin/check-finished-lane-handoff.mjs` and `bin/check-lane-pool.mjs`** count/allow the new
   automatic release path and pin the dead-pid slot case. The #2032 expiry-only hold is unchanged.

## Verification

Run on the ops `origin/main` tree with the patch applied (`git am` clean):

- `node --test bin/lib/lane-lease.test.mjs` — **16 pass, 0 fail** (7 existing + 9 new covering
  `laneExitState`, `releaseLease` success/refusal/re-take/holder guard, and `watchLease` release on
  killed/finished/live/unknown lanes and 20s exit polling between 10m renewals).
- `node --test bin/lane-collect.test.mjs bin/lane-collect-final.test.mjs` — **22 pass, 0 fail**
  (including #77 killed-lane reclaim and lane-collect source guards).
- `node --test bin/lane-spawn.test.mjs bin/lane-spawn-plan.test.mjs bin/lane-spawn-declared-files.test.mjs bin/lane-spawn-load.test.mjs bin/lane-spawn-known-failures.test.mjs` — **13 pass, 0 fail**.
- `node bin/check-lane-pool.mjs` — ok (with the new dead-pid fixture); `node bin/check-lane-spawn-schema.mjs` — ok;
  `node bin/check-finished-lane-handoff.mjs` (no store) — ok.
- Real Postgres integration in a throwaway `loop_test_77_release` schema built from
  `loop-single-writer.ddl.sql`, `loop-transition.sql`, `lane-telemetry.sql` and `loop-file-leases.sql`:
  `releaseLease()` moved a taken row to `state = queued`, `taken_by = null`, `lease_expires_at = null`,
  deleted its `loop.file_leases` row, wrote the `transition/queued` and `lane_spawn/released` events,
  and refused a stale watcher whose `expectTakenAt` did not match a re-taken row.
- `git -C /work/.wt/ops-run apply --check <patch>` — clean.

## Row-state note

`loop.items` holds #77 taken by `session-c9aec041-ea20-46e8-b46e-49b958ec7fca`; this lane is
`session-abc055a8-74db-4138-9717-15d84db356aa`, an unregistered session, so `loop-state tick` /
`loop-state release` / `lane-propose` refuse LO001. The row therefore stays `taken`; the store label
needs `repo = ops` and the row a release or proposal by the holder/reconciler. No push.
