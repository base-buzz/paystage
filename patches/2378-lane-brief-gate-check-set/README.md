# #2378 — the lane brief names the gate's own check set, and one command runs it before propose (ops patch)

This is the #2378 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the paystage
tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-2378`, while every file the row names (`bin/lane-spawn.mjs`, `bin/lane-propose.mjs`,
`bin/lib/loop-state.mjs`) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`, so the patch is
the durable delivery (same convention as `patches/1701-lane-collect-mid-work/`,
`patches/1894-per-accept-payee-mode/` and `patches/196-master-plan-freshness/`).

## Provenance

| Fact | Value |
|---|---|
| Row source | `public.backlog_rows#2378` (`The lane brief names the gate's own check set, and one command runs it before propose`) |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | ops `origin/main` `6868ee802b8356e6983201b524a50e173dd5f679`; re-applied cleanly (3-way; `bin/lane-spawn.mjs` auto-merged with #2370) against current `dcc519ed9e9a3ee9d9399c97dd0ce578a950d736` on 2027-01-02 |
| Patch | `patches/2378-lane-brief-gate-check-set/lane-brief-gate-check-set.patch` (`git format-patch` mbox, one commit) |
| Built in | scratch clone under the lane's git-excluded `artefacts/ops-2378/ops` |
| Lane branch | `lane/2378-the-lane-brief-names-the-gate-s-own-check-se` (paystage) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/2378-lane-brief-gate-check-set origin/main
git am /work/.wt/paystage-2378/patches/2378-lane-brief-gate-check-set/lane-brief-gate-check-set.patch
TMPDIR=/work/artefacts/tmp node --test bin/lane-propose.test.mjs bin/lane-brief-gate-set.test.mjs
node bin/check-lane-brief-gate-set.mjs
```

Then relabel row #2378 to `repo = ops` in the store and propose the ops commit against #2378. The row is
currently mislabelled `paystage`; a lane cannot relabel it.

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

## Verification

Re-verified 2027-01-02 against current ops `origin/main` `dcc519ed9` (patch applied with `git am --3way` in the
lane's scratch clone; `bin/lane-spawn.mjs` had moved for #2370 and auto-merged without conflict):

- `node bin/check-lane-brief-gate-set.mjs` → **exit 0** (PASS; fixture trips both failure paths)
- `TMPDIR=artefacts/tmp node --test bin/lane-propose.test.mjs bin/lane-brief-gate-set.test.mjs` → **26 pass, 0 fail** (18 + 8)
- `TMPDIR=artefacts/tmp node --test bin/lane-collect-final.test.mjs bin/lane-collect.test.mjs` → **21 pass, 0 fail**
- `TMPDIR=artefacts/tmp node --test bin/lane-spawn-load.test.mjs bin/lane-spawn-plan.test.mjs` → **13 pass, 0 fail**
- Earlier re-verified 2027-01-02 at `49b5b97a0`: 26 pass / 0 fail, 21 pass / 0 fail, check exit 0.

Original verification (scratch clone at ops `origin/main` `6868ee802`):

- `node --test bin/lane-propose.test.mjs bin/lane-brief-gate-set.test.mjs` → **26 pass, 0 fail**
- `node bin/check-lane-brief-gate-set.mjs` → **exit 0** (PASS; fixture trips both failure paths)
- `node bin/check-pre-push-check-set.mjs` → **exit 0** (267 deterministic checks; local CI and gate share the set)
- `node --test bin/lane-collect-final.test.mjs bin/lane-collect.test.mjs` → **21 pass, 0 fail**
- `node --test --test-name-pattern="the lane brief" bin/push-lanes-audit.test.mjs` → **1 pass, 0 fail**
- `git -C /work/.wt/ops-run apply --check <patch>` → clean against the ops tree at `origin/main`
- `node --test bin/lib/null-sha.test.mjs` has two pre-existing environment failures unrelated to this patch
  (`validateSha` origin probe for a fabricated sha; the `release` debris message expects a different refusal)
- `node --test bin/push-lanes-audit.test.mjs` gate-slot fixtures need `/work/.ci-gate` which is not writable in
  the lane sandbox (`EACCES`); the brief test above passes in isolation
