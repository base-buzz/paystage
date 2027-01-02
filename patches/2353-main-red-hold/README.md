# #2353 — the main-red hold reads the gate's verdict, with a 35-minute freshness rule (ops patch)

This is the #2353 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-2353`, while every file the row names (`bin/lib/main-red-hold.mjs`,
`bin/push-lanes.mjs`, `bin/lane-collect.mjs`, `bin/merge-path-health.mjs`) lives only in the ops repo.
This lane cannot write `/work/.wt/ops-run`, so the patch is the durable delivery (same convention as
`patches/78-lane-propose-runtime-files/`, `patches/198-file-leases/` and `patches/202-host-capacity/`).

## Provenance

| Fact | Value |
|---|---|
| Row | #2353 — The main-red hold must read the gate's verdict, with a 35-minute freshness rule (approved, in build) |
| Row source | `public.backlog_rows#2353`; `loop.items.repo = paystage` (target repo is `base-buzz/paystage-ops`) |
| Patch base | ops `origin/main` `95faebd08eb7a5506221f083f5cc6a53de76f17c` (2027-01-02), rebased clean over `c0ad29f69` / `f75abaac5` / `533fcad6d`; the only conflict was `#2338`'s failing-check URL in `bin/lib/main-red-hold.mjs`, preserved when the gate verdict carries one |
| Patch | `patches/2353-main-red-hold/main-red-hold.patch` (`git format-patch` mbox, one commit `a1cde6c22`) |
| Built in | scratch clone under the lane's ignored `tmp/ops-2353` (`/work/.wt/paystage-2353/tmp/ops-2353`) |
| Lane worktree | `/work/.wt/paystage-2353`, branch `lane/2353-the-main-red-hold-must-read-the-gate-s-verdi` (paystage) |
| Row state | `taken` by `session-c9aec041-ea20-46e8-b46e-49b958ec7fca`; a paystage lane cannot write `/work/.wt/ops-run` or relabel the row, so it delivers the patch |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/2353-main-red-hold origin/main
git am /work/.wt/paystage-2353/patches/2353-main-red-hold/main-red-hold.patch
TMPDIR=/work/tmp node --test bin/main-red-hold.test.mjs bin/push-lanes.test.mjs \
  bin/push-lane-order.test.mjs bin/merge-path-health.test.mjs bin/lane-collect.test.mjs \
  bin/lane-collect-final.test.mjs bin/pre-push-ci.test.mjs bin/push-lanes-audit.test.mjs
```

Then relabel row #2353 to `repo = ops` in the store and propose the ops commit against #2353. The
row is currently mislabelled `paystage` (row #2352 `merge-path-health` on the same programme is
also labelled `paystage` with an ops sha); a lane cannot relabel its own row.

## What it fixes

The hold in `bin/lib/main-red-hold.mjs` called `mainRed(repo, { gh })` — GitHub check-runs — while
the push gate runs paystage's own `scripts/ci-local.mjs` against main (including checks GitHub's
workflow does not run). The two could disagree, and on 2027-01-01 26 branches were gated and rejected
at ~20 minutes each before the `fixes-main` branch was reachable.

1. **One verdict source with a 35-minute freshness rule.** The verdict reader moves to a shared
   `bin/lib/main-ci-verdict.mjs` (`MAIN_VERDICT_MAX_AGE_MS = 35 * 60 * 1000`, `parseLastVerdict`,
   `readMainCiVerdict`, `formatAge`) used by both `bin/merge-path-health.mjs` (re-exported so its
   existing API/tests are unchanged) and the hold. A verdict at most 35 minutes old is fresh; older
   than 35 minutes, missing, malformed or unreadable is `unknown`, **never green**.
2. **Fresh red holds everything but `fixes-main`, naming the check.** `mainRedState()` returns
   `{ hold: true, state: "red", reason: "main-red (<failed checks>) — no lane pushes while main is
   red", failed }`; a recorded `fixes-main` branch (name, title or commit trailer) still bypasses.
   Fresh green returns `{ hold: false, state: "green" }`.
3. **Unknown main: one probe gate, stop the sweep if it fails on main.** `probeGateResult()` reads
   the probe verdict: a probe failing on main stops the sweep with the failing check named,
   `push-lanes` holds every remaining branch (and `lane-collect` skips remaining rows with the same
   reason); a probe that passes or fails only on the lane lets the sweep continue; a queued or
   unconfirmable probe stops without ever falling back to green. `push-lanes` gates the probe branch
   alone before the pool (a `fixes-main` branch is chosen first when present).
4. **Replay fixture.** `bin/push-lanes.test.mjs` writes a fresh red gate verdict for a fixture
   checkout and asserts **zero gate invocations** for three queued non-fix branches (all unpushed,
   three `skip` ledger records naming `check-titles`), plus a second fixture asserting a recorded
   `fixes-main` branch is still gated and pushed; a missing verdict fixture asserts exactly one probe
   gate and that a probe failing on main stops the sweep before the other branches are gated.
5. **Checkout identity.** `isPublicPaystageRepo()` reads the configured `remote.origin.url` instead
   of `git remote get-url`, so a local `url.<base>.insteadOf` transport rewrite in a fixture does not
   hide that the checkout is `github.com/base-buzz/paystage`.

Out of scope: `bin/lib/auto-merge.mjs`'s separate `mainRed()` merge brake still reads its own
GitHub check-run source; this row changes the push hold (`mainRedState` / `mainRedHold`) and the
sweeps that use it.

## Verification run in this lane (scratch ops clone at ops `origin/main` `95faebd08`)

```sh
cd /work/.wt/paystage-2353/tmp/ops-2353
CI_GATE_ROOT=/work/.wt/paystage-2353/tmp/ci-gate TMPDIR=/work/.wt/paystage-2353/tmp \
  node --test bin/main-red-hold.test.mjs bin/push-lanes.test.mjs bin/push-lane-order.test.mjs \
    bin/merge-path-health.test.mjs bin/lane-collect.test.mjs bin/lane-collect-final.test.mjs \
    bin/pre-push-ci.test.mjs bin/push-lanes-audit.test.mjs
# -> 108 tests, 108 pass, 0 fail (patch applied on ops origin/main 95faebd08, 2027-01-02)

node --check bin/lib/main-ci-verdict.mjs bin/lib/main-red-hold.mjs bin/push-lanes.mjs \
  bin/lane-collect.mjs bin/merge-path-health.mjs   # all clean
git diff --check HEAD~1..HEAD                      # clean
git -C /work/.wt/ops-run apply --check \
  /work/.wt/paystage-2353/patches/2353-main-red-hold/main-red-hold.patch   # exit 0 on 95faebd08

node bin/check-main-ci-local.mjs    # PASS — red main names check-titles.mjs, gen-payer-alert.mjs --check; green main passes
node bin/check-ci-gate-cap.mjs      # PASS — cap 3/3 ceiling
node bin/check-loop-timers.mjs      # PASS — 84 facts, 0 failures
LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop node bin/check-loop-gates.mjs   # exit 0
```

Note: `CI_GATE_ROOT`/`TMPDIR` point under the lane worktree because the headless lane sandbox can
only write `/work/.wt/paystage-2353`; without that the existing audit fixtures try `/work/.ci-gate`
and fail with EACCES on an untouched tree too.
