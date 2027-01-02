# #2378 — the lane brief names the gate's own check set, and one command runs it before propose (ops patch)

This is the #2378 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the paystage
tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-2378`, while every file the row names (`bin/lane-spawn.mjs`, `bin/lane-propose.mjs`,
`bin/lib/loop-state.mjs`) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`, so the patch is
the durable delivery (same convention as `patches/1701-lane-collect-mid-work/`,
`patches/1894-per-accept-payee-mode/` and `patches/196-master-plan-freshness/`). On 2027-01-02T10:21Z this lane
relabelled the row `repo paystage->ops` in `loop.items` (with the patch pointer in `public.backlog_rows`) and
released it to the ops queue, so an ops lane picks it up in `/work/.wt/ops-2378` and applies this patch directly
to `/work/.wt/ops-run`.

## Provenance

| Fact | Value |
|---|---|
| Row source | `public.backlog_rows#2378` (`The lane brief names the gate's own check set, and one command runs it before propose`) |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | verified against ops `origin/main` `2e8e11be170bd14d45a7271bd66cd82a8ecd3cd1` (2027-01-02, `git am -3`); rebased from `dcc519ed9` after #2386 added `bin/check-lane-rate-limited.mjs` next to our `ci/ops-checks.json` line (3-way auto-merge) |
| Patch | `patches/2378-lane-brief-gate-check-set/lane-brief-gate-check-set.patch` (`git format-patch` mbox, one commit `960e3e675`) |
| Duplicate row | #2381 has the same title and an equivalent patch at `patches/2381-lane-brief-gate-check-set/`; paths do not overlap, the rows should be collapsed on the ops side |
| Built in | scratch clone under the lane's git-excluded `artefacts/ops-2378/ops` |
| Lane branch | `lane/2378-the-lane-brief-names-the-gate-s-own-check-se` (paystage) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/2378-lane-brief-gate-check-set origin/main
git am -3 /work/.wt/paystage-2378/patches/2378-lane-brief-gate-check-set/lane-brief-gate-check-set.patch
TMPDIR=/work/artefacts/tmp node --test bin/lane-propose.test.mjs bin/lane-brief-gate-set.test.mjs
node bin/check-lane-brief-gate-set.mjs
```

Store handoff (2027-01-02T10:21Z): row #2378 was relabelled `repo paystage->ops` in `loop.items`, its
`public.backlog_rows` body/raw gained `- repo: ops` and this patch pointer, and the row was ticked delivered and
released to the ops queue. An ops lane applies this patch to `/work/.wt/ops-run`, runs the tests and guard above,
and proposes the ops commit against #2378. Do not propose the paystage branch
`lane/2378-the-lane-brief-names-the-gate-s-own-check-se` — it carries only this patch and an ops change cannot
land on paystage main. Duplicate row #2381 carries the same title and a sibling patch; collapse the two on the
ops side.

## What it fixes

1. **The brief names the gate's exact check set.** `bin/lib/gate-check-set.mjs` is the single source of the one
   command per repo that runs the gate's own check set for a tree:
   - paystage: `node scripts/ci-local.mjs --changed origin/main` (the exact command `prePushCiGate` runs; the
     shared `ci/checks.json` set and the pre-push suite both go through `scripts/ci-local.mjs`);
   - ops: `node bin/ci-local.mjs` (the named deterministic `ci/ops-checks.json` set that `opsCheckSet` and the
     ops gate read).

   `lane-spawn`'s `briefFor()` now writes that command into `## Checks to run` and passes the same command in
   the propose example (`--check "<gate command>"`), instead of listing only `npm run typecheck`, `npm test`
   and "the relevant check".

2. **The propose step requires and records the result.** `lane-propose` resolves the worktree repo, refuses
   unless the gate's exact command is among `--check` (or a recorded gate pass is supplied), re-runs the checks,
   and records every check result plus a `gateCheck` verdict (repo, command, ok, durationMs, source) on the
   proposed transition's `loop.events.evidence` — `loop.propose()` now forwards `evidence` to
   `loop.transition(..., $4::jsonb)`. `lane-collect` passes its strict gate verdict (or a recorded pass for the
   exact sha in the push-gate ledger) as `--gate-check-recorded`, and for an already-on-origin branch with no
   recorded pass lets `lane-propose` run the gate command rather than claim a result that does not exist.

3. **A guard fails closed on the condition.** `bin/check-lane-brief-gate-set.mjs` (registered in the
   deterministic `ci/ops-checks.json` set) checks the command constants against `pre-push-ci.mjs` and
   `bin/ci-local.mjs`, checks the generated brief for both repos, checks `lane-propose`/`loop-state`/`lane-collect`
   wiring, and runs `bin/lane-brief-gate-set.test.mjs`, which trips the missing-command and missing-record
   failure paths once.

## Verify without touching the shared ops checkout

```sh
node patches/2378-lane-brief-gate-check-set/verify.mjs
```

Clones `/work/.wt/ops-run` (or `OPS_REPO`), applies the patch to `origin/main`, links `node_modules` and runs the
guard, `check-ci-local-parity.mjs` and the nine lane-propose/lane-brief/lane-collect/lane-spawn test files.

## Verification

Re-verified 2027-01-02T10:21Z against current ops `origin/main` `2e8e11be170bd14d45a7271bd66cd82a8ecd3cd1` via
`node patches/2378-lane-brief-gate-check-set/verify.mjs` → exit 0 (patch applies with `git am -3`, guard PASS,
parity 208, tests 65 pass / 0 fail). In the paystage worktree at the same commit: `npm run typecheck` exit 0 and
`TMPDIR=/work/.wt/paystage-2378/artefacts/tmp npm test` exit 0 (1038 pass, 0 fail, 2 skipped). Earlier the same
day, against ops `origin/main` `9c85eb98af8c2d2273548dfff3c84a2cecc4a0d0`,
`node patches/2378-lane-brief-gate-check-set/verify.mjs`:

- patch applies with `git am -3` (clean 3-way merge of `ci/ops-checks.json` against #2386's new entry)
- `node bin/check-lane-brief-gate-set.mjs` → **exit 0** (PASS; fixture trips both failure paths)
- `node bin/check-ci-local-parity.mjs` → **exit 0** (208 checks)
- `node --test bin/lane-propose.test.mjs bin/lane-brief-gate-set.test.mjs bin/lane-collect-final.test.mjs bin/lane-collect.test.mjs bin/lane-spawn-declared-files.test.mjs bin/lane-spawn-deps.test.mjs bin/lane-spawn-known-failures.test.mjs bin/lane-spawn-load.test.mjs bin/lane-spawn-plan.test.mjs` → **65 pass, 0 fail**

Earlier verification on 2027-01-02 at `dcc519ed9` and `49b5b97a0` gave the same guard PASS and test results; the
patch was rebased from `6868ee802` to `dcc519ed9` (#2370 moved `lane-spawn.mjs` imports) and then to `9c85eb98a`
(#2386 added a `ci/ops-checks.json` neighbour), with no change to the code.
