# #77 — release a taken lease automatically when a lane is killed or exits without a final log (ops patch)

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
| Patch base | `origin/main` `be8a8a5c29e87898200be6914afec94828149777` (2026-12-31) |
| Patch | `patches/77-release-taken-lease-on-exit/lease-release-on-exit.patch` (`git format-patch` mbox) |
| Lane branch | `lane/77-recordseal-ops-release-the-taken-lease-autom` |
| Row state before delivery | `taken` by `session-c9aec041-ea20-46e8-b46e-49b958ec7fca` (attempt 2) |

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

A **finished** lane (`artefacts/lane-run.jsonl` ends in a final event) is deliberately not released
by the watchdog: `lane-collect` owns proposing its branch, and #2032 measured that releasing a final
lane to `queued` throws the branch away. A finished lane is collected/proposed as before, and is
released to `queued` by `lane-collect` only when collection cannot proceed (no commits, conflict,
failed gate/propose, etc.). A **killed** or quiet lane has no collectable final event, so the
watchdog and the collect sweep release its lease to `queued` immediately.

1. **`bin/lib/lane-lease.mjs`**
   - `laneExitState()` is the positive exit verdict: a dead recorded pid is gone even with an
     unfinished log; a final log with no live pid is gone; a quiet log with no pid is gone; a missing
     worktree or unknown log is `known: false` and never released. A live pid is never released even
     if a final line was written. It reports `final` so callers can distinguish a finished lane
     (handed to `lane-collect`) from a killed one (released).
   - `releaseLease()` locks the row, checks it is still `taken` by the observed holder and the
     observed `taken_at` (so a late watcher cannot clear a later attempt), then releases through
     `loop.transition(row,'queued',session,null,reason)` — clearing `taken_by` and
     `lease_expires_at` — and records a `lane_spawn/released` event. The file-lease trigger on
     `loop.items` clears the row's file reservations in the same update. Refusals are returned, not
     thrown.
   - `watchLease()` polls liveness at `pollMs` (20s from the CLI) while renewing only every
     `intervalMs` (10m). When the lane is gone without a final event it calls `releaseLease` with
     the claim's `taken_at` guard; when the lane ended in a final event it stops and leaves the row
     for `lane-collect` (#2032).
2. **`bin/lane-lease-watch.mjs`** adds `--poll-sec` (default 20), reads `taken_at` with `taken_by`
   at start, and passes both to `watchLease()`.
3. **`bin/lane-collect.mjs`** sweeps gone lanes on each pass: a killed lane whose log has no final
   event is released instead of skipped as "still running"; a finished lane is still collected and
   proposed first, and is released with the failure reason when collection cannot proceed
   (`ahead === 0`, rebase conflict, check-claims failure, gate hold/skip, push refusal, lease-adopt
   refusal, propose refusal) instead of staying taken until the TTL. Every release is guarded by the
   claim's `taken_at` and the current holder.
4. **`bin/lane-spawn.mjs`** judges the previous worktree lane with the shared liveness rule: a dead
   recorded pid means the lane is not still running, so a released killed row can be claimed again
   even though its log ends without a final event.
5. **`bin/lib/lane-pool.mjs`** frees the slot immediately when the recorded pid is gone, even if
   the log is unfinished — so admission counts live lanes rather than dead ones inside the window
   before the release lands.
6. **`bin/check-lane-pool.mjs`** pins the dead-pid slot case. **`bin/check-finished-lane-handoff.mjs`
   is unchanged**: the #2032 finished-lane handoff and its released-after-final leak guard stay
   exactly as they were, because a final lane is never released by the watchdog.

## Verification

Run on the ops `origin/main` tree with the patch applied (`git am` clean):

- `node --test bin/lib/lane-lease.test.mjs` — **16 pass, 0 fail** (7 existing + 9 new covering
  `laneExitState`, `releaseLease` success/refusal/re-take/holder guard, and `watchLease` release on
  a killed/unfinished lane, leaving a finished lane for `lane-collect`, not releasing live/unknown
  lanes, and 20s exit polling between 10m renewals).
- `node --test bin/lane-collect.test.mjs bin/lane-collect-final.test.mjs` — **23 pass, 0 fail**
  (including #77 killed-lane reclaim and lane-collect source guards).
- `node --test bin/lane-spawn.test.mjs bin/lane-spawn-plan.test.mjs bin/lane-spawn-declared-files.test.mjs bin/lane-spawn-load.test.mjs bin/lane-spawn-known-failures.test.mjs` — **16 pass, 0 fail** (the #2026 queue-guard cases are kept).
- `node bin/check-lane-pool.mjs` — ok (with the new dead-pid fixture); `node bin/check-lane-spawn-schema.mjs` — ok;
  `node bin/check-finished-lane-handoff.mjs` (no store) — ok.
- Real Postgres integration in a throwaway `loop_test_77_verify` schema built from
  `loop-single-writer.ddl.sql`, `loop-transition.sql`, `loop-file-leases.sql` and `lane-telemetry.sql`:
  `releaseLease()` moved a taken row to `state = queued`, `taken_by = null`, `lease_expires_at = null`,
  cleared its repo-scoped `loop.file_leases` row, wrote the `transition/queued` and `lane_spawn/released`
  events, and refused a stale watcher whose `expectTakenAt` did not match a re-taken row.
- `git am` onto a fresh archive of ops `origin/main` `be8a8a5c2` applied the single commit cleanly and
  the same tests passed (`39 pass, 0 fail` on the combined lane-lease + lane-collect + lane-collect-final
  run; `16 pass, 0 fail` on the lane-spawn suites). The only rebase conflict was in `lane-collect.mjs`
  where main added the #2026 gate-slot `queued` counter; the resolved summary keeps both `queued` and
  `leaseReleased`.

## Row-state note

Attempt 1 proposed `6faf8ebf0`, which auto-merge merged into paystage `main` as `98cbc0c39` on
2026-12-31 but then could not close (`merged-but-unclosed: loop: illegal transition queued -> proposed`).
The row was requeued and taken for attempt 2 by `session-c9aec041-ea20-46e8-b46e-49b958ec7fca`.
The patch now applies cleanly to the current ops `origin/main` `be8a8a5c2`; the paystage branch
still has to go through `lane-propose` so auto-merge can pick it up. No push.
