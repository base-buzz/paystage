# #2354 — reclaim a gate slot only when its owner is confirmed gone or past its own budget (ops patch)

This is the #2354 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-2354`, while every file the row names (`bin/lib/ci-gate.mjs`, `bin/lib/pre-push-ci.mjs`,
`bin/push-lanes.mjs`) lives in the ops repo. This lane cannot write `/work/.wt/ops-run`, so the patch is the
durable delivery (same convention as `patches/198-file-leases/`, `patches/202-host-capacity/` and
`patches/196-master-plan-freshness/`).

## Provenance

| Fact | Value |
|---|---|
| Row | #2354 — `Reclaim a gate slot only when its owner is confirmed gone or past budget (approved, in build)` |
| Row source | `public.backlog_rows#2354`; `loop.items.repo = paystage` (target repo is `base-buzz/paystage-ops`) |
| Measured defect | two superseded push wrappers held 2 of 3 gate slots for 46 and 99 minutes; a lane-collect held one for 9h26m burning doomed gates while main was red |
| Done-when | reclaim only when the owner pid is confirmed gone or the slot is past its own budget; alive, no-pid and unreadable cases are never reclaimed and say why; idempotent on a second run; logged with the evidence |
| Patch base | ops `origin/main` `f75abaac513c0f0bb3ca85a7b230a10d5ae99fe7` (2027-01-02, includes #2373 push-speed); re-verified clean apply on `533fcad6d` (AION lane-model switch), `1b36d5381` (#2338 red-main gate, unrelated files), `95faebd08` (#2341 live-checkpoint kinds, unrelated files), `8c7a4a3c1` (#2339 lane-cap message, unrelated files) and `49b5b97a0` (#2342 plan-claim check, unrelated files) |
| Patch | `patches/2354-gate-slot-reclaim/gate-slot-reclaim.patch` (`git format-patch` mbox, one commit `46c1c196e`; clean `git am` gives `849efe819` on `f75abaac5`, `a8d72aff2` on `533fcad6d`, `749893c10` on `1b36d5381`, `6aaebfa6d` on `95faebd08`, `848eac4` on `8c7a4a3c1` and `d15730300` on `49b5b97a0`) |
| Built in | scratch clone `/work/.wt/paystage-2354/artefacts/ops-2354` (cloned from `/work/.wt/ops-run`) |
| Lane branch | `lane/2354-reclaim-a-gate-slot-only-when-its-owner-is-c` (paystage) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/2354-gate-slot-reclaim origin/main
git am /work/.wt/paystage-2354/patches/2354-gate-slot-reclaim/gate-slot-reclaim.patch
TMPDIR=/work/tmp node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs
node bin/check-ci-gate-cap.mjs
```

Then relabel row #2354 to `repo = ops` in the store and propose the ops commit against #2354; a lane cannot
relabel its own row.

## What it fixes

1. **One reclaim predicate, narrow on purpose.** `bin/lib/slot-reclaim.mjs` `slotReclaimDecision` reclaims only:
   - the owner pid is confirmed not alive (`kill(pid, 0)` → not alive; `EPERM` means alive, never "gone"); or
   - the slot is past **its own** budget (`meta.budgetMs`, written by `acquireGateSlot` from the gate's run
     timeout + 10m margin; legacy slots with no `budgetMs` fall back to the 2h `GATE_SLOT_MAX_AGE_MS`).
   Alive-within-budget, no-pid and missing/unreadable-meta slots are **never** reclaimed and each decision carries
   a reason. (`alive` in the done-when means alive-and-within-budget; a live owner past its declared budget is the
   "past its own budget" branch and is reclaimed so a wedged gate cannot pin a slot forever.)
2. **No more `!held.meta` shortcut.** `acquireGateSlot` used to treat a missing/unreadable `meta.json` as dead after
   5s and reclaim any slot older than a caller-supplied `maxAgeMs`; it now uses `slotReclaimDecision` and writes
   `budgetMs` into every new slot's `meta.json`.
3. **Evidence is logged.** Every decision logs pid, observation (`kill(pid, 0) → …`, age vs budget), age, budget
   and reason — `acquireGateSlot` logs reclaims and first-time leave decisions, and `push-lanes` runs a scan of
   `slots/` before waiting, printing every decision and appending JSONL to `<gateRoot>/slot-reclaims.jsonl`.
4. **Idempotent.** Reclaiming is an atomic `rename` to a trash name then remove; a second scan finds nothing to
   reclaim and writes nothing. The `dryRun: true` option reports `would-reclaim` without touching the slot.

## Verification run in this lane (scratch ops clone at `f75abaac5`)

```sh
TMPDIR=/work/.wt/paystage-2354/artefacts/tmp CI_GATE_ROOT=/work/.wt/paystage-2354/artefacts/ci-gate \
  node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs
# -> 25 tests, 25 pass, 0 fail

TMPDIR=/work/.wt/paystage-2354/artefacts/tmp CI_GATE_ROOT=/work/.wt/paystage-2354/artefacts/ci-gate \
  node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs \
    bin/check-push-gate-ledger.test.mjs
# -> 32 + 9 + 7 tests pass (pre-push-ci 32/32, push-lanes 4/4, audit 9/9, ledger 7/7)

node bin/check-ci-gate-cap.mjs
# -> PASS — cap 3/3 on this host, 3/3 concurrent completed, 4-run max 3, memory-limited cap 1 serialised 2 runs
```

Fixture copy lists in `bin/pre-push-ci.test.mjs`, `bin/push-lanes-audit.test.mjs`, `bin/check-push-gate-ledger.test.mjs`,
`bin/handover-record-race.test.mjs`, `bin/option1-gate-fix.test.mjs` and `bin/push-main.test.mjs` were updated to
copy the new `bin/lib/slot-reclaim.mjs` alongside `bin/lib/ci-gate.mjs` (they build throwaway trees of the gate).

**Re-verified on resume (2027-01-02 06:10Z, ops origin/main advanced to `f75abaac5` with #2373 push-speed):**
the patch was rebased onto `f75abaac5` (fixture copy lists keep both `pre-push-speed.mjs` and `slot-reclaim.mjs`;
`pre-push-ci.mjs` keeps #2373's timeout wiring) and regenerated as commit `46c1c196e`. A fresh `git am` onto
`f75abaac5` applied cleanly (`849efe819`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs`
-> 25 pass, 0 fail; `node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs
bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node --test bin/push-speed.test.mjs
bin/option1-gate-fix.test.mjs bin/push-main.test.mjs` -> 30 pass, 6 skipped (sudo-only), 0 fail (run with
`WORKTMP` pointed at the lane's writable artefacts tmp because the lane sandbox cannot write `/work/tmp`);
`node bin/check-ci-gate-cap.mjs` -> PASS.

**Re-verified on resume (2027-01-02 06:30Z, ops origin/main `533fcad6d` — AION lane-model switch):** the patch
still applies cleanly with `git am` onto `533fcad6d` (the new commit touches only model routing/check-nexus-route
files, none of the gate files). `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass,
0 fail; `node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs
bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node bin/check-ci-gate-cap.mjs` -> PASS.

**Re-verified on resume (2027-01-02 06:40Z, ops origin/main `533fcad6d`, fresh `git am` in
`artefacts/ops-2354`):** `git am` applied cleanly (`a8d72aff2`); `node --test bin/lib/slot-reclaim.test.mjs
bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs
bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node --test
bin/push-speed.test.mjs bin/option1-gate-fix.test.mjs bin/push-main.test.mjs` -> 30 pass, 6 skipped (sudo-only),
0 fail (option1/push-main ran with the scratch test harness's hardcoded `WORKTMP` pointed at the lane's writable
`artefacts/tmp` because this lane's sandbox cannot write `/work/tmp`; scratch-only, not part of the patch);
`node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck` exit 0, `npm test` exit 0.

**Re-verified on resume (2027-01-02 07:07Z, ops origin/main `1b36d5381` — #2338 red-main gate):** the new
commits touch only `bin/lib/main-red-gate.mjs`, `bin/lib/main-red-hold.mjs`, `bin/auto-merge.mjs`,
`bin/reconcile-loop.mjs` and their tests, none of the gate-slot files. Fresh `git am` onto `1b36d5381` applied
cleanly (`749893c10`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail;
`node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs
bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks:
paystage `npm run typecheck` exit 0, `npm test` 1038 pass, 0 fail, 2 skipped, `node scripts/check-claims.mjs` exit 0.

**Re-verified on resume (2027-01-02 07:17Z, ops origin/main `95faebd08` — #2341 live-checkpoint kinds):** the new
commits touch only `bin/live-checkpoint.mjs`, `bin/live-checkpoint.test.mjs`,
`bin/check-live-checkpoint-kinds.mjs`, `bin/check-live-checkpoint-kinds.test.mjs`, none of the gate-slot files.
Fresh `git am` onto `95faebd08` applied cleanly (`6aaebfa6d`); `node --test bin/lib/slot-reclaim.test.mjs
bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs
bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node
bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck` exit 0, `npm test` 1038 pass,
0 fail, 2 skipped, `node scripts/check-claims.mjs` exit 0.

**Re-verified on resume (2027-01-02 07:49Z, ops origin/main `8c7a4a3c1` — #2339 lane-cap message):** the new
commits touch only `bin/lane-spawn.mjs`, `bin/lib/lane-cap.mjs`, `bin/lib/lane-cap.test.mjs` and
`bin/research-lane.mjs`, none of the gate-slot files. Fresh `git am` onto `8c7a4a3c1` applied cleanly
(`848eac4`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail;
`node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs
bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks:
paystage `npm run typecheck` exit 0, `npm test` 1038 pass, 0 fail, 2 skipped, `node scripts/check-claims.mjs` exit 0.

**Re-verified on resume (2027-01-02 07:55Z, ops origin/main `49b5b97a0` — #2342 plan-claim check):** the new
commits touch only `bin/check-plan-claims*.mjs`, `bin/lib/plan-claims.mjs`, `bin/check-cron-scripts-tracked*.mjs`,
`bin/lib/cron-scripts.mjs`, `bin/check-loop-timers.mjs`, `ci/ops-checks.json`, `docs/plan/MASTER-PLAN.md` and
`patches/2342-*`, none of the gate-slot files. Fresh `git am` onto `49b5b97a0` applied cleanly (`d15730300`);
`node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `node --test
bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs`
-> 52 pass, 0 fail; `node --test bin/push-speed.test.mjs bin/option1-gate-fix.test.mjs bin/push-main.test.mjs`
-> 30 pass, 6 skipped (sudo-only), 0 fail (scratch test harness's hardcoded `/work/tmp` pointed at the lane's
writable `artefacts/tmp`); `node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck`
exit 0, `npm test` 1038 pass, 0 fail, 2 skipped, `node scripts/check-claims.mjs` exit 0.

**Re-verified on resume (2027-01-02 09:10Z, ops origin/main `dcc519ed9` — #2357 loop-supervisor and #2370 gateway
ceiling/cron checks):** the 15 commits since `49b5b97a0` touch only `bin/lib/loop-supervisor.mjs`,
`bin/loop-supervisor.mjs`, `bin/main-ci-retry.mjs`, `bin/check-loop-supervisor.mjs`, the gateway-ceiling probe,
cron-script checks and their tests/docs, none of the gate-slot files. Fresh `git am` onto `dcc519ed9` applied cleanly
(`3f0d448df`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `node --test
bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs`
-> 52 pass, 0 fail; `node --test bin/push-speed.test.mjs bin/option1-gate-fix.test.mjs bin/push-main.test.mjs`
-> 30 pass, 6 skipped (sudo-only), 0 fail (scratch test harness's hardcoded `/work/tmp` pointed at the lane's
writable `artefacts/tmp`); `node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck`
exit 0, `npm test` 1038 pass, 0 fail, 2 skipped, `node scripts/check-claims.mjs` exit 0.

**Re-verified on resume (2027-01-02 09:20Z, ops origin/main `9c85eb98a` — #2386 lane 429/402 failover recovery):**
the 16 commits since `dcc519ed9` touch only `bin/lane-failover*`, `bin/lane-supervisor.mjs`, `bin/lane-start*`,
`bin/lib/lane-alive.mjs`, `bin/lib/lane-drain.mjs`, `bin/lib/lane-failover.mjs`, `bin/lane-telemetry-apply.mjs`,
`ci/ops-checks.json`, `docs/specs/lane-telemetry.sql` and their tests, none of the gate-slot files. Fresh `git am`
onto `9c85eb98a` applied cleanly (`98f146f90`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs`
-> 25 pass, 0 fail; `node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs
bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node --test bin/push-speed.test.mjs
bin/option1-gate-fix.test.mjs bin/push-main.test.mjs` -> 30 pass, 6 skipped (sudo-only), 0 fail (scratch test
harness's hardcoded `/work/tmp` pointed at the lane's writable `artefacts/tmp`); `node bin/check-ci-gate-cap.mjs`
-> PASS. Lane checks: paystage `npm run typecheck` exit 0; `TMPDIR=<lane>/artefacts/tmp npm test` 1038 pass, 0 fail,
2 skipped.

**Re-verified on resume (2027-01-02 09:47Z, ops origin/main `9c85eb98a` unchanged):** fresh `git clone` of ops
origin/main in `artefacts/ops-2354-resume` at `9c85eb98a`; `git am gate-slot-reclaim.patch` applied cleanly
(`3755506ad`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `node --test
bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs`
-> 52 pass, 0 fail; `node --test bin/push-speed.test.mjs bin/option1-gate-fix.test.mjs bin/push-main.test.mjs`
-> 30 pass, 6 skipped (sudo-only), 0 fail (scratch test harness's hardcoded `/work/tmp` pointed at the lane's
writable `artefacts/tmp`); `node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck`
exit 0; `TMPDIR=<lane>/artefacts/tmp npm test` 1038 pass, 0 fail, 2 skipped; `node scripts/check-claims.mjs` clean.
The lane branch is still not on origin (push-lanes `--limit=2` has not reached rank 6 among taken rows).

**Re-verified on resume (2027-01-02 09:55Z, ops origin/main `2e8e11be1` — #2363 weekly loop self-review):** the
commits since `9c85eb98a` touch only `bin/check-loop-self-review.mjs`, `bin/lib/loop-self-review.mjs`,
`bin/loop-self-review*.mjs`, `bin/check-loop-db-local.mjs`, `bin/loop-daily-status.mjs`, `ci/ops-checks.json`,
`docs/runbooks/loop-{self-review,timers}.md`, `docs/specs/loop-self-review.sql`, `docs/state/host-queue.md`,
`systemd/paystage-loop-self-review.*` and their tests, none of the gate-slot files. Fresh `git clone` of ops
origin/main in `artefacts/ops-2354-new` at `2e8e11be1`; `git am gate-slot-reclaim.patch` applied cleanly
(`1d5be6754`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `node --test
bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs`
-> 52 pass, 0 fail; `node --test bin/push-speed.test.mjs bin/option1-gate-fix.test.mjs bin/push-main.test.mjs`
-> 30 pass, 6 skipped (sudo-only), 0 fail (scratch test harness's hardcoded `/work/tmp` pointed at the lane's
writable `artefacts/tmp`); `node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck`
exit 0; `TMPDIR=<lane>/artefacts/tmp npm test` 1038 pass, 0 fail, 2 skipped; `node scripts/check-claims.mjs` clean.
The lane branch is still not on origin, so `lane-propose` leaves the row taken.

**Overlap note:** the local unmerged branch `fix/hold-and-slot-reclaim` carries an older combined implementation
of this row together with #R1 main-red-hold changes. This patch is standalone on current ops `origin/main`
(including #2348's concurrent gate pool and fixes-main reservation) and does not include the #R1 changes.

**Re-verified on resume (2027-01-02 10:07Z, ops origin/main `2e8e11be1` unchanged):** fresh `git clone` of ops
origin/main in `artefacts/ops-2354-verify-100355` at `2e8e11be1`; `git am gate-slot-reclaim.patch` applied cleanly
(`9aadd0d30`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `node --test
bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs`
-> 52 pass, 0 fail; `node bin/check-ci-gate-cap.mjs` -> PASS; `node --test bin/push-speed.test.mjs
bin/option1-gate-fix.test.mjs bin/push-main.test.mjs` -> 30 pass, 6 skipped (sudo-only), 0 fail (scratch clone's
hardcoded `/work/tmp` pointed at the lane's writable `artefacts/tmp`, scratch-only, not part of the patch). Lane
checks: paystage `npm run typecheck` exit 0; `TMPDIR=<lane>/artefacts/tmp npm test` 1038 pass, 0 fail, 2 skipped;
`node scripts/check-claims.mjs` clean (791 files); `git diff --check` exit 0. Ops `origin/main` unchanged at
`2e8e11be1` (checked by `git ls-remote`). The lane branch is still not on origin (critical `push-lanes` window is
`--limit=2`; newer priority-top taken lanes rank ahead), so `lane-propose` leaves the row taken.

**Re-verified on resume (2027-01-02 10:13Z, ops origin/main `2e8e11be1` unchanged):** fresh `git clone` of ops
origin/main in `artefacts/ops-2354-verify-1013` at `2e8e11be1`; `git am gate-slot-reclaim.patch` applied cleanly
(`7fd81f695`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `node --test
bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs`
-> 52 pass, 0 fail; `node bin/check-ci-gate-cap.mjs` -> PASS; `node --test bin/push-speed.test.mjs` -> 7 pass;
`node --test bin/option1-gate-fix.test.mjs bin/push-main.test.mjs` -> 23 pass, 6 skipped (sudo-only), 0 fail
(scratch clone's hardcoded `/work/tmp` pointed at the lane's writable `artefacts/tmp`, scratch-only, not part of
the patch). Lane checks: paystage `npm run typecheck` exit 0; `TMPDIR=<lane>/artefacts/tmp npm test` 1038 pass,
0 fail, 2 skipped; `node scripts/check-claims.mjs` clean (791 files); `git diff --check` exit 0. Ops `origin/main`
unchanged at `2e8e11be1` (`git ls-remote`). All 6 taken lane branches are still unpushed and the `--limit=2`
window is held by taken priority-top lanes (2372/2375/2378), so this high-priority lane remains unswept and
`lane-propose` leaves the row taken.

**Re-verified on resume (2027-01-02 10:45Z, ops origin/main `2e8e11be1` unchanged):** fresh `git clone` of ops
origin/main in `artefacts/ops-2354-current` at `2e8e11be1`; `git am gate-slot-reclaim.patch` applied cleanly
(`b32f4165e`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail;
`node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs
bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node --test bin/push-speed.test.mjs
bin/option1-gate-fix.test.mjs bin/push-main.test.mjs` -> 36 tests, 30 pass, 6 skipped (sudo-only), 0 fail;
`node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck` exit 0;
`TMPDIR=<lane>/artefacts/tmp npm test` 1038 pass, 0 fail, 2 skipped; `node scripts/check-claims.mjs` clean
(791 files); `git diff --check` exit 0. The lane branch is still not on origin: the push sweep's pre-push hook
runs in `/work/paystage`, whose local HEAD `bcb92399b` is not a descendant of `origin/main` and still carries
the pre-refresh measurement registry — `node scripts/check-claims.mjs` there reports 3 stale `supply.*` drifts
and the hook exits 1 before the push identity is invoked (push-gate ledger 10:08Z: gate `pass`, then `skip`
"paystage pre-push checks failed" for lanes 2377/2381).

**Re-verified on resume (2027-01-02 10:59Z, ops origin/main `2e8e11be1` unchanged):** fresh `git clone` of ops
origin/main in `artefacts/ops-2354-verify-1100` at `2e8e11be1` (node_modules symlinked to ops-run's, scratch-only);
`git am gate-slot-reclaim.patch` applied cleanly (`bbc6185d5`); `node --test bin/lib/slot-reclaim.test.mjs
bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs
bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node --test
bin/push-speed.test.mjs` -> 7 pass; `node --test bin/option1-gate-fix.test.mjs bin/push-main.test.mjs` -> 23 pass,
6 skipped (sudo-only), 0 fail (scratch-only `WORKTMP` pointed at the lane's writable `artefacts/tmp`); `node
bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck` exit 0; `TMPDIR=<lane>/artefacts/tmp
npm test` 1038 pass, 0 fail, 2 skipped; `node scripts/check-claims.mjs` clean (791 files); `git diff --check` exit 0.
The lane branch is still not on origin, and the push sweep is still refused by the root `/work/paystage` pre-push
hook (`check-claims` there exits 1 on 3 stale `supply.*` drifts; ledger 10:41Z: gate `pass`, then `skip`
"paystage pre-push checks failed" for lanes 2372/2378), so `lane-propose` leaves the row taken.

**Re-verified on resume (2027-01-02 11:11Z, ops origin/main `2e8e11be1` unchanged):** fresh `git clone` of ops
origin/main at `2e8e11be1` in `artefacts/ops-2354-final-110819` (node_modules symlinked to ops-run's,
scratch-only); `git am gate-slot-reclaim.patch` applied cleanly (`9a869a4f2`); `node --test
bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `CI_GATE_ROOT=<lane>/artefacts/ci-gate
node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs
bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node --test bin/push-speed.test.mjs` -> 7 pass;
`node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck` exit 0;
`TMPDIR=<lane>/artefacts/tmp npm test` 1038 pass, 0 fail, 2 skipped; `node scripts/check-claims.mjs` clean
(791 files); `git diff --check` exit 0. Root cause of the unpushed lane confirmed: `/work/paystage` HEAD
`bcb92399b` is an ancestor of `origin/main` `e889dd277` (10 commits behind) and its pre-push `check-claims`
exits 1 on 3 stale `supply.*` drifts, so every paystage push-lanes sweep is refused before the push identity is
invoked; this lane worktree is clean on the same `origin/main` content, and the branch is still absent from
origin (`git ls-remote origin refs/heads/lane/2354-…` empty), so `lane-propose` leaves the row taken.

**Re-verified on resume (2027-01-02 11:19Z, ops origin/main advanced to `8a08ea791` — #2377 merge-stall/reconcile):**
the two commits since `2e8e11be1` touch only `bin/check-main-merge-passes.mjs`, `bin/main-red-gate.test.mjs`,
`bin/merge-path-health.mjs`, `bin/merge-path-health.test.mjs`, `bin/reconcile-loop.mjs`,
`bin/reconcile-loop.test.mjs` and `ci/ops-checks.json`, none of the gate-slot files. Reused scratch clone
`artefacts/ops-2354-final-110819`, reset to `8a08ea791`; `git am gate-slot-reclaim.patch` applied cleanly
(`245d225c`); `node --test bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail;
`CI_GATE_ROOT=<lane>/artefacts/ci-gate node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs
bin/push-lanes-audit.test.mjs bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node --test
bin/push-speed.test.mjs` -> 7 pass; `node bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage
`npm run typecheck` exit 0; `TMPDIR=<lane>/artefacts/tmp npm test` 1038 pass, 0 fail, 2 skipped (22 workspaces
ran, log `artefacts/paystage-test-1115.log`); `node scripts/check-claims.mjs` clean (791 files); `git diff --check`
exit 0. The lane branch is still absent from origin, so `lane-propose` leaves the row taken.

**Re-verified on resume (2027-01-02 11:40Z, ops origin/main `8a08ea791` unchanged):** `git ls-remote` shows
ops `origin/main` still at `8a08ea7915fed7290c61f9748922555b6453d85d`; the scratch clone
`artefacts/ops-2354-final-110819` at `8a08ea79` + `git am` (`245d225c`) re-ran clean: `node --test
bin/lib/slot-reclaim.test.mjs bin/lib/ci-gate.test.mjs` -> 25 pass, 0 fail; `CI_GATE_ROOT=<lane>/artefacts/ci-gate
node --test bin/pre-push-ci.test.mjs bin/push-lanes.test.mjs bin/push-lanes-audit.test.mjs
bin/check-push-gate-ledger.test.mjs` -> 52 pass, 0 fail; `node --test bin/push-speed.test.mjs` -> 7 pass; `node
bin/check-ci-gate-cap.mjs` -> PASS. Lane checks: paystage `npm run typecheck` exit 0; `TMPDIR=<lane>/artefacts/tmp
npm test` 1038 pass, 0 fail, 2 skipped (log `artefacts/npm-test-resume-1138.log`); `node scripts/check-claims.mjs`
clean (791 files); `git diff --check` exit 0. The lane branch is still absent from origin (`git ls-remote origin
refs/heads/lane/2354*` empty), and the push identity's sweep is still refused by the root `/work/paystage`
pre-push hook (its HEAD `bcb92399b` is 10 commits behind `origin/main` and `check-claims` exits 1 on 3 stale
`supply.*` measurements; ledger 11:07Z gate `pass` then `skip` "paystage pre-push checks failed"), so
`lane-propose` leaves the row taken.
