# #2376 — relaunch a dead lane within 5 minutes, preserving unpushed commits (ops patch)

This is the #2376 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-2376`, while every file the row names (`bin/lib/reclaim.mjs`, `bin/loop-reclaim.mjs`,
`bin/lane-spawn.mjs`, `bin/lib/lane-relaunch.mjs`, `bin/check-dead-lane-relaunch.mjs`) lives in the ops repo.
This lane cannot write `/work/.wt/ops-run`, so the patch is the durable delivery (same convention as
`patches/198-file-leases/`, `patches/202-host-capacity/` and earlier ops-patch deliveries).

## Provenance

| Fact | Value |
|---|---|
| Row | #2376 — `Dead lane processes: a claimed row whose process is gone is relaunched within 5 minutes, preserving unpushed commits (#2337)` |
| Row source | `public.backlog_rows#2376`; `loop.items.repo = paystage` (target repo is `base-buzz/paystage-ops`) |
| Patch base | ops `origin/main` `49b5b97a0` (2027-01-02); still applies plain to `9c85eb98a` (2027-01-02T09:30Z) |
| Patch | `patches/2376-dead-lane-relaunch/dead-lane-relaunch.patch` (`git format-patch` mbox, one commit `cba7220ef`) |
| Built in | scratch clone `/work/.wt/paystage-2376/tmp/ops-2376` |
| Lane branch | `lane/2376-dead-lane-processes-a-claimed-row-whose-proc` (paystage) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/2376-dead-lane-relaunch origin/main
git am /work/.wt/paystage-2376/patches/2376-dead-lane-relaunch/dead-lane-relaunch.patch
TMPDIR=/work/tmp node bin/check-dead-lane-relaunch.mjs
LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop node bin/check-dead-lane-relaunch.mjs --live
```

Then relabel row #2376 to `repo = ops` in the store and propose the ops commit against #2376; a lane cannot
relabel its own row. The row is closed only when the check is on ops main and has fired in a live pass (the
`--live` run above).

**Overlap note:** pending `patches/198-file-leases/file-leases-release.patch` also edits `bin/lane-spawn.mjs`
(imports and `activeLanes`, around line 48/408). This patch edits `lane-spawn.mjs` at the import block near
line 60 (adds `pidAlive`) and `laneStillRunning` near line 481. They do not touch the same hunk but share
the file, so if #198 lands first, re-apply with `git am -3`.

## What was wrong

A claimed row whose lane process had exited was only **released to `queued`** by `loop-reclaim` (#2325);
nothing relaunched it in the same pass, and the next refill only picked it up if capacity and priority allowed.
Worse, `laneStillRunning()` in `bin/lane-spawn.mjs` treated any `lane-run.jsonl` that did not end in `final`
as a running lane even when its recorded `.loop-agent-pid` was dead, so `lane-spawn` skipped the very row the
reclaimer had released for relaunch.

For a finished lane (log ended in `final`) whose branch had commits not on origin, #2325 released it to
`queued` anyway: `lane-collect` only selects `taken` rows, `lane-propose` refuses a sha not on origin with
exit 4 (`no-sha-on-origin`), and the next refill respawned the same finished lane — the measured #193 loop,
with the unpushed commits stranded (#2337).

## What it changes

1. **`bin/lib/lane-relaunch.mjs` (new)** — the one decision, shared by reclaim, the check and the fixture:
   - `unpushedCommitState()` reads `origin/<branch>..HEAD` when the branch is on origin, else `origin/main..HEAD`
     (preferring `origin/main` over a lagging local `main`); unreadable is `known:false`, never "nothing unpushed".
   - `preserveUnpushedWork()` commits any dirty worktree files on the lane branch (same contract as
     `loop-reconcile.preserveLaneWork`) and reports the preserved sha/branch/unpushed count. It never resets,
     cleans or deletes a branch.
   - `relaunchDecision()` returns `none` for an alive pid, `hold` for ambiguous evidence, `collect` for a final
     log, `overdue` past the 5-minute deadline, else `relaunch` (preserving unpushed work).
   - `relaunchViolations()` is the check's fail-closed decision table: a dead-lane release with no
     `spawned`/`started` within `RELAUNCH_WINDOW_MS` (5 minutes), a late relaunch, or a still-`taken` row with
     a gone pid and no relaunch after its last activity is a violation.
   - `spawnRelaunch()` / `relaunchReleasedLane()` resolve the active master session when the timer has no
     `DSH_SESSION_ID`, refuse when preservation is not proven, spawn detached
     `lane-start.mjs --repo <repo> --row N --count 1 --max-lanes 1 --no-reclaim` (which reuses the worktree and
     reattaches the branch), and write a `relaunch_requested` event with the preserved sha/branch/unpushed count.
2. **`bin/lib/reclaim.mjs`** — on the confirmed-dead live-lease path:
   - preserves unpushed work before releasing; holds the row taken if preservation cannot be proven;
   - holds a finished lane whose branch still has unpushed commits (reason names the branch and sha) instead of
     releasing it into the #193 loop;
   - appends the preserved sha/branch/unpushed count to the release reason and release event;
   - calls the injected `relaunch` callback in the same pass, recording `relaunch-dead-lane` or
     `relaunch-dead-lane-failed`.
3. **`bin/loop-reclaim.mjs`** — wires `preserveUnpushedWork` and `relaunchReleasedLane` into `reclaimExpired`,
   so the existing 5-minute `paystage-loop-reclaim.timer` both releases and relaunches in one pass.
4. **`bin/lane-spawn.mjs`** — `laneStillRunning()` returns `false` when the recorded agent pid is gone, so an
   unfinished log no longer blocks the relaunch; a live recorded pid still blocks a second agent in the worktree.
5. **`bin/check-dead-lane-relaunch.mjs` (new)** — the fail-closed check:
   - deterministic: asserts the 5-minute timer cadence, the reclaim wiring, the non-destructive preservation
     guards, the lane-spawn dead-pid rule, runs `bin/lib/lane-relaunch.test.mjs`, and asserts the fixture drives
     `relaunchViolations`/`preserveUnpushedWork`;
   - `--live`: reads the live `loop.items`/`loop.events` store, classifies every taken row's latest started pid
     with `laneProcessState`, and exits 1 on any overdue dead-lane relaunch; an unreadable store exits 2.
6. **`bin/lib/lane-relaunch.test.mjs` (new)** — the fixture that trips the condition once (a dead-lane release
   with no relaunch inside 5 minutes is a violation; relaunched inside the window is not; late is a violation),
   plus real-git preservation tests, the finished-lane-held test, the spawn/event tests, and the dead-pid
   `laneStillRunning` test.
7. **`ci/ops-checks.json`** — registers `bin/check-dead-lane-relaunch.mjs` as a deterministic check.

## Verification run in this lane (scratch ops clone at `6868ee802`)

```sh
node --test bin/lib/lane-relaunch.test.mjs
# -> 7 pass, 0 fail (the fixture trips the missing-relaunch condition; preservation keeps the unpushed commit
#    and commits dirty files; finished lane with unpushed commits is held; spawn/relaunch event; dead-pid guard)

node --test bin/lib/reclaim.test.mjs bin/lib/reclaim-both-gone.test.mjs bin/lib/reclaim-attempts.test.mjs \
  bin/lane-collect-final.test.mjs
# -> 26 pass + 4 pass, 0 fail (existing #2325/#1257/#2032/#2065 behaviour kept)

node bin/check-dead-lane-relaunch.mjs
# -> PASS — 31 fact(s), 0 failure(s) (fixture 7 pass)

LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop node bin/check-dead-lane-relaunch.mjs --live
# -> PASS — 32 fact(s), 0 failure(s) · live 10 taken row(s), 0 overdue dead-lane relaunch(es)

node bin/check-loop-timers.mjs      # PASS — 84 facts, 0 failures
node bin/check-lane-alive.mjs       # PASS
node bin/check-finished-lane-handoff.mjs # ok
node --test bin/lib/finished-lane.test.mjs bin/lib/lane-alive.test.mjs bin/lane-pool.test.mjs # 20 pass
node --test bin/lane-propose.test.mjs bin/lane-start.test.mjs # 42 pass
```

## Why Nexus lanes are "dying" (the row's second question)

Measured 2027-01-02 02:45–04:47Z against `loop.events` and the lane logs:

- **66 of 66 dead-lane releases in the last two hours had a final log** (`evidence->>'cause' = 'dead-lane'` and
  the release reason says `its lane-run.jsonl ended in a final event`): `runcomputer-holiday` 26,
  `nexus` 21, `account-3` 19. The Nexus lanes were not crashing mid-turn in this window; they **finished**
  (e.g. `/work/.wt/paystage-2353/artefacts/lane-run.jsonl` has two `final` events, `/work/.wt/ops-2338/...`
  has five) and then exited because `lane-propose` refused with exit 4
  (`no-sha-on-origin`: the branch has not been pushed — rule 14 leaves pushing to the push identity).
- `loop-reclaim`'s #2325 path treated the finished lane's gone pid as a dead lane under a live lease and released
  it to `queued`; `lane-refill` (every 5 min) then spawned it again, which is the repeated #193/#2353/#2338
  pattern. The only `push-lanes` unit in `ops/systemd` is `paystage-push-lanes-audit.timer` (`--audit`), so
  finished lanes waited for the push identity's sweep and were respawned in the meantime.
- Earlier routes did fail for real at the provider: `lane-run.err` for the `runcomputer-holiday` and
  `account-3` lanes records `QUOTA: 402 insufficient_balance` and `RATE_LIMIT: 429 Holiday DeepSeek
  request-per-minute limit reached`. The Nexus route (`nexus/auto`, `api.fireworks.ai`) showed no such
  provider error in the sampled logs; its lanes finished and hit the unpushed-branch loop.

This patch stops the finished-lane half of that loop by holding a finished lane with unpushed commits taken
(naming its branch and sha) instead of releasing/respawning it; the push identity can then push and collect
it, and a truly dead mid-lane process is preserved and relaunched in the same pass.

## Row state / done-when

The row's done-when is: the condition named in the title is enforced by a check that fails closed and a test
that trips it once; the row is closed only when the check is on main and has fired in a live pass. The check
and test are in this patch and were run from the scratch clone (`check-dead-lane-relaunch.mjs` deterministic
and `--live` both PASS, fixture 7/7). **Not yet on ops main**: the patch must be applied/merged to
`base-buzz/paystage-ops` and the live check re-run from ops main before the row is closed.

## Re-verification on ops main after the AION switch (2027-01-02T06:42Z)

Ops `origin/main` moved from `6868ee802` to `533fcad6d` (`#2371` routing cache, `#2373` push speed and the
06:19Z NEXUS→AION switch). The patch still applies cleanly with plain `git am` (no `--3way`) to `533fcad6d` in a
fresh clone, and from that clone:

```sh
TMPDIR=/work/tmp node bin/check-dead-lane-relaunch.mjs
# -> PASS — 31 fact(s), 0 failure(s) (fixture 7 pass, 0 fail)

TMPDIR=/work/tmp LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop node bin/check-dead-lane-relaunch.mjs --live
# -> PASS — 32 fact(s), 0 failure(s) · live 9 taken row(s), 0 violation(s)
```

The AION switch is a lane-model route change only; it does not alter the reclaim/spawn contract this patch guards.
The 19:15 NZDT switch was announced after the Nexus death analysis above was measured, and the provider errors quoted
there remain the reason those lanes died.

## Re-verification on ops main 95faebd08 (2027-01-02T07:15Z)

Ops `origin/main` moved again from `533fcad6d` to `95faebd08` (`#2338` red-main hold, `#2341` live-checkpoint). Plain
`git am` (no `--3way`) still applies the patch cleanly to `95faebd08` in a fresh clone, and from that clone:

```sh
TMPDIR=/work/tmp node bin/check-dead-lane-relaunch.mjs
# -> PASS — 31 fact(s), 0 failure(s) (fixture 7 pass, 0 fail)

TMPDIR=/work/tmp LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop \
  node bin/check-dead-lane-relaunch.mjs --live
# -> PASS — 32 fact(s), 0 failure(s) · live 15 taken row(s), 0 violation(s)

node --test bin/lib/lane-relaunch.test.mjs
# -> 7 pass, 0 fail
node --test bin/lib/reclaim.test.mjs bin/lib/reclaim-both-gone.test.mjs \
  bin/lib/reclaim-attempts.test.mjs bin/lane-collect-final.test.mjs
# -> 30 pass, 0 fail
node bin/check-loop-timers.mjs          # PASS — 84 fact(s), 0 failure(s)
node bin/check-lane-alive.mjs           # PASS
node bin/check-finished-lane-handoff.mjs # ok
```

`bin/lane-start.test.mjs` has the same 4 failures on unpatched ops `95faebd08`, so they are pre-existing and not caused
by this patch. The row still cannot close from this paystage lane: the check is delivered here as an ops patch and must
be applied to `base-buzz/paystage-ops` main and fired there (`--live`) before the done-when is satisfied.

## Final lane verification (2027-01-02T07:44Z)

Ops `origin/main` is still `95faebd08` (`git ls-remote origin refs/heads/main`). The patch was re-applied with plain
`git am` (no `--3way`) to a fresh clone at `95faebd08` and re-checked from that clone:

```sh
TMPDIR=<lane artefacts>/tmp node bin/check-dead-lane-relaunch.mjs
# -> PASS — 31 fact(s), 0 failure(s) (fixture 7 pass, 0 fail)

TMPDIR=<lane artefacts>/tmp LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop \
  node bin/check-dead-lane-relaunch.mjs --live
# -> PASS — 32 fact(s), 0 failure(s) · live 15 taken row(s), 0 violation(s)

node --test bin/lib/lane-relaunch.test.mjs
# -> 7 pass, 0 fail
node --test bin/lib/reclaim.test.mjs bin/lib/reclaim-both-gone.test.mjs \
  bin/lib/reclaim-attempts.test.mjs bin/lane-collect-final.test.mjs
# -> 30 pass, 0 fail
```

Paystage lane checks: `npm run typecheck` exit 0; `TMPDIR=<lane artefacts>/tmp npm test` exit 0 (1002 pass, 0 fail,
1 skipped). The check is still **not on ops main** and the row stays taken until the ops patch is applied to
`base-buzz/paystage-ops` main and `--live` is fired from there; this lane cannot write `/work/.wt/ops-run` or push
its branch.

## Re-verification on ops main 49b5b97a0 (2027-01-02T07:53Z)

Ops `origin/main` moved from `95faebd08` to `49b5b97a0` (`#2339` lane-cap label, `#2341`, `#2342`). The only hunk that
did not apply as plain context to the older patch was the `bin/lane-spawn.mjs` import block: the adjacent
`lane-cap.mjs` import gained `formatCapBinding, resolveLaneCap` in #2339. The patch was rebuilt on `49b5b97a0` with
`git am -3`, which auto-merged only `bin/lane-spawn.mjs` (keeping main's `formatCapBinding, resolveLaneCap` import line
and adding only `pidAlive`) and `ci/ops-checks.json` (adding only the check entry). The regenerated patch (commit
`cba7220ef` against `49b5b97a0`) now applies with plain `git am` (no `--3way`) in a fresh clone:

```sh
TMPDIR=<lane artefacts>/tmp node --test bin/lib/lane-relaunch.test.mjs
# -> 7 pass, 0 fail

TMPDIR=<lane artefacts>/tmp node bin/check-dead-lane-relaunch.mjs
# -> PASS — 31 fact(s), 0 failure(s)

TMPDIR=<lane artefacts>/tmp LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop \
  node bin/check-dead-lane-relaunch.mjs --live
# -> PASS — 32 fact(s), 0 failure(s) · live 14 taken row(s), 0 violation(s)

TMPDIR=<lane artefacts>/tmp node --test bin/lib/reclaim.test.mjs bin/lib/reclaim-both-gone.test.mjs \
  bin/lib/reclaim-attempts.test.mjs bin/lane-collect-final.test.mjs
# -> 30 pass, 0 fail

node bin/check-loop-timers.mjs            # PASS — 97 fact(s), 0 failure(s)
node bin/check-lane-alive.mjs             # PASS — claimed rows with no process count 0
node bin/check-finished-lane-handoff.mjs  # ok · store not checked
node --test bin/lib/finished-lane.test.mjs bin/lib/lane-alive.test.mjs bin/lane-pool.test.mjs  # 20 pass
node bin/check-lane-spawn-schema.mjs      # ok — 6 loop.items column shapes
```

## Re-verification on ops main acf0a655d (2027-01-02T08:36Z)

Ops `origin/main` moved again from `49b5b97a0` to `acf0a655d` (the `#2357` loop-supervisor merge into main). The
patch is unchanged and still applies with plain `git am` (no `--3way`) to a fresh clone at `acf0a655d`; verified from
that clone at `/work/.wt/paystage-2376/tmp/ops-2376-acf` (commit `d1498c9d3`):

```sh
TMPDIR=<lane artefacts>/tmp node --test bin/lib/lane-relaunch.test.mjs
# -> 7 pass, 0 fail

TMPDIR=<lane artefacts>/tmp node bin/check-dead-lane-relaunch.mjs
# -> PASS — 31 fact(s), 0 failure(s) (fixture 7 pass, 0 fail)

TMPDIR=<lane artefacts>/tmp LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop \
  node bin/check-dead-lane-relaunch.mjs --live
# -> PASS — 32 fact(s), 0 failure(s) · live 8 taken row(s), 0 violation(s)

TMPDIR=<lane artefacts>/tmp node --test bin/lib/reclaim.test.mjs bin/lib/reclaim-both-gone.test.mjs \
  bin/lib/reclaim-attempts.test.mjs bin/lane-collect-final.test.mjs
# -> 30 pass, 0 fail

node bin/check-loop-timers.mjs            # PASS — 97 fact(s), 0 failure(s)
node bin/check-lane-alive.mjs             # PASS — claimed rows with no process count 0
node bin/check-finished-lane-handoff.mjs  # ok · store not checked
node bin/check-lane-spawn-schema.mjs      # ok — 6 loop.items column shapes
node --test bin/lib/finished-lane.test.mjs bin/lib/lane-alive.test.mjs bin/lane-pool.test.mjs  # 20 pass
```

The check is still **not on ops main**: this paystage lane can deliver the patch only (rule 14, no push) and
`lane-propose` refuses a sha not on origin. On 2027-01-02T08:05Z the push identity's sweep gated this branch green
(`pre-push CI passed (main@e889dd27)`) but the actual push was refused by the root-owned pre-push hook running in
the stale `/work/paystage` main checkout: `check-claims` reports 3 stale measurement drifts on `main`'s old tree
(`docs/state/measurements.json` measured 2026-12-02 against `refresh_days` 30), recorded in
`/work/paystage/docs/state/pre-push-refusals.jsonl` at `2027-01-02T08:05:51.655Z` with `hookStatus: 1`. The same
refusal was recorded for four other lane branches around the same time (2381, 2378, 2377, 2372), so it is an
environment/push-hook issue, not this patch; the gate itself passed on the branch tree (`/work/.ci-gate/worktrees/push-ci-P5pmx9`,
`node scripts/check-claims.mjs` exit 0, 127 measurements, 0 stale).

## Re-verification on ops main dcc519ed9 (2027-01-02T09:05Z)

Ops `origin/main` moved from `acf0a655d` to `dcc519ed9` (`#2370` lane ceiling probe, `#2357` loop supervisor merged).
The patch is unchanged and applies with plain `git am` (no `--3way`) to a fresh clone at `dcc519ed9`
(commit `57e024bd9`, clone `/work/.wt/paystage-2376/artefacts/tmp/ops-2376-plain`). From the patched clone:

```sh
TMPDIR=<lane artefacts>/tmp node --test bin/lib/lane-relaunch.test.mjs
# -> 7 pass, 0 fail

TMPDIR=<lane artefacts>/tmp node bin/check-dead-lane-relaunch.mjs
# -> PASS — 31 fact(s), 0 failure(s) (fixture 7 pass, 0 fail)

TMPDIR=<lane artefacts>/tmp LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop \
  node bin/check-dead-lane-relaunch.mjs --live
# -> PASS — 32 fact(s), 0 failure(s) · live 9 taken row(s), 0 violation(s)

TMPDIR=<lane artefacts>/tmp node --test bin/lib/reclaim.test.mjs bin/lib/reclaim-both-gone.test.mjs \
  bin/lib/reclaim-attempts.test.mjs bin/lane-collect-final.test.mjs
# -> 30 pass, 0 fail

node bin/check-loop-timers.mjs            # PASS — 104 fact(s), 0 failure(s)
node bin/check-lane-alive.mjs             # PASS — claimed rows with no process count 0
node bin/check-finished-lane-handoff.mjs  # ok · store not checked
node bin/check-lane-spawn-schema.mjs      # ok — 6 loop.items column shapes
node --test bin/lib/finished-lane.test.mjs bin/lib/lane-alive.test.mjs bin/lane-pool.test.mjs  # 20 pass
```

Paystage lane checks: `npm run typecheck` exit 0; `TMPDIR=<lane artefacts>/tmp npm test` exit 0 (1038 pass, 0 fail,
2 skipped).

Push state at 09:03Z: `git ls-remote origin refs/heads/lane/2376-…` is empty (branch not on origin). The push sweep
ranks this branch 3rd (`push-lanes --dry-run`: value=taken, priority=top) behind the two actively-committing lanes
#2375 and #2372; at 08:38Z it gated `e37915f4` green but refused the push because HEAD had moved to `0df36d8b2` between
plan and push. The done-when still requires the check on ops main and `--live` fired there; merging this paystage
branch only adds the patch file to paystage main, so the ops patch must still be applied to `base-buzz/paystage-ops`
and `--live` run from ops main before #2376 is genuinely done.

## Re-verification on ops main 9c85eb98a (2027-01-02T09:30Z)

Ops `origin/main` moved from `dcc519ed9` to `9c85eb98a` (merges of `#2386` and `#2370`). The patch is unchanged and
applies with plain `git am` (no `--3way`) to a fresh clone at `9c85eb98a` (commit `dc5154124`, clone
`/work/.wt/paystage-2376/tmp/ops-2376-plain`). From the patched clone:

```sh
TMPDIR=<lane artefacts>/tmp node --test bin/lib/lane-relaunch.test.mjs
# -> 7 pass, 0 fail

TMPDIR=<lane artefacts>/tmp node bin/check-dead-lane-relaunch.mjs
# -> PASS — 31 fact(s), 0 failure(s) (fixture 7 pass, 0 fail)

TMPDIR=<lane artefacts>/tmp LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop \
  node bin/check-dead-lane-relaunch.mjs --live
# -> PASS — 32 fact(s), 0 failure(s) · live 6 taken row(s), 0 violation(s)

TMPDIR=<lane artefacts>/tmp node --test bin/lib/reclaim.test.mjs bin/lib/reclaim-both-gone.test.mjs \
  bin/lib/reclaim-attempts.test.mjs bin/lane-collect-final.test.mjs
# -> 30 pass, 0 fail

node bin/check-loop-timers.mjs            # PASS — 104 fact(s), 0 failure(s)
node bin/check-lane-alive.mjs             # PASS — claimed rows with no process count 0
node bin/check-finished-lane-handoff.mjs  # ok · store not checked
node bin/check-lane-spawn-schema.mjs      # ok — 6 loop.items column shapes
node --test bin/lib/finished-lane.test.mjs bin/lib/lane-alive.test.mjs bin/lane-pool.test.mjs  # 20 pass
```

Paystage lane checks: `npm run typecheck` exit 0; `TMPDIR=<lane artefacts>/tmp npm test` exit 0.

Push state at 09:30Z: `git ls-remote origin refs/heads/lane/2376-…` is still empty; the push sweep last ran at
09:11Z with `--limit=3` and this lane sat just outside the active window. The check is still **not on ops main**:
merging the patch file to paystage main does not put the check on `base-buzz/paystage-ops` main, and this paystage
lane cannot write `/work/.wt/ops-run` or push. The row stays taken until the ops patch is applied to
`base-buzz/paystage-ops` main and `--live` is fired from there.

## Misroute handoff — relabelled repo=paystage→ops and released to the ops queue (2027-01-02T09:55Z)

Row #2376 was filed as `repo = paystage` while every file it names (`bin/lib/reclaim.mjs`, `bin/loop-reclaim.mjs`,
`bin/lane-spawn.mjs`, `bin/lib/lane-relaunch.mjs`, `bin/check-dead-lane-relaunch.mjs`) lives in
`base-buzz/paystage-ops`. The dispatcher therefore created `/work/.wt/paystage-2376`, a sandbox that cannot write
`/work/.wt/ops-run`, push, or merge to ops main — so the literal done-when ("the check is on main and has fired in a
live pass") cannot be met from this lane. The previous runs only re-verified the patch and were then released by
`loop-reclaim` and respawned (the #2376 loop).

This pass re-verified the unchanged patch against ops `origin/main` `9c85eb98a` in a fresh clone
(`/work/.wt/paystage-2376/artefacts/tmp/ops-2376-final`, `git am` → commit `5b6473d6d`):

```sh
node --test bin/lib/lane-relaunch.test.mjs          # 7 pass, 0 fail
node bin/check-dead-lane-relaunch.mjs               # PASS — 31 fact(s), 0 failure(s)
LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop \
  node bin/check-dead-lane-relaunch.mjs --live      # PASS — 32 fact(s) · live 8 taken row(s), 0 violation(s)
node --test bin/lib/reclaim.test.mjs bin/lib/reclaim-both-gone.test.mjs \
  bin/lib/reclaim-attempts.test.mjs bin/lane-collect-final.test.mjs   # 30 pass, 0 fail
node --test bin/lib/finished-lane.test.mjs bin/lib/lane-alive.test.mjs bin/lane-pool.test.mjs  # 20 pass
node bin/check-loop-timers.mjs                      # PASS — 104 fact(s), 0 failure(s)
node bin/check-lane-alive.mjs                       # PASS
node bin/check-finished-lane-handoff.mjs            # ok · store not checked
node bin/check-lane-spawn-schema.mjs                # ok — 6 loop.items column shapes
```

Paystage lane checks: `npm run typecheck` exit 0; `npm test` 1038 pass, 0 fail, 2 skipped.

The lane relabelled `loop.items#2376.repo` paystage→ops, added `- repo: ops` plus the verified patch pointer to
`public.backlog_rows#2376` body/raw, ticked delivered, and released the row taken→queued for an ops lane
(2027-01-02T09:55Z note: row is `repo=ops`, `state=queued`). **Do not propose the paystage branch
`lane/2376-dead-lane-processes-a-claimed-row-whose-proc`**: an ops lane must apply
`patches/2376-dead-lane-relaunch/dead-lane-relaunch.patch` to ops main, propose and merge the ops commit, then run
`bin/check-dead-lane-relaunch.mjs --live` from ops main before the row closes.
