# #2381 — the lane brief names the gate's own check set, and one command runs it before propose (ops patch)

This is the #2381 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the paystage
tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-2381`, while every file the row names (`bin/lane-spawn.mjs`, `bin/lane-propose.mjs`,
`bin/lib/loop-state.mjs`) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`, so the patch is
the durable delivery (same convention as `patches/198-file-leases/`, `patches/78-lane-propose-runtime-files/` and
`patches/196-master-plan-freshness/`).

> **Duplicate row note:** row #2378 has the same title and its ops lane `/work/.wt/ops-2378` now carries the
> implementation on branch `lane/2378-the-lane-brief-names-the-gate-s-own-check-se` (local commit `72d4b727d`, not
> yet on `origin/main`). This patch is #2381's own delivery and was synced from that commit (including the
> `/work/.wt/ops-run/.git` repo-resolution fix so real ops lanes do not fail closed); the file paths do not
> overlap, but the two rows should be collapsed to one on the ops side.

## Provenance

| Fact | Value |
|---|---|
| Row | #2381 — `The lane brief names the gate's own check set, and one command runs it before propose` |
| Row source | `public.backlog_rows#2381`; `loop.items.repo = paystage` (target repo is `base-buzz/paystage-ops`) |
| Patch base | ops `origin/main` `2e8e11be170bd14d45a7271bd66cd82a8ecd3cd1` (2027-01-02) |
| Patch | `patches/2381-lane-brief-gate-check-set/lane-brief-gate-check-set.patch` (`git format-patch` mbox, one commit `e7902b3d8`, synced with the ops-worktree repo-resolution fix from sibling #2378) |
| Built in | scratch clone `artefacts/tmp/scratch-patch` (from `/work/.wt/ops-run` at `origin/main` `2e8e11be1`) |
| Lane branch | `lane/2381-the-lane-brief-names-the-gate-s-own-check-se` (paystage) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/2381-lane-brief-gate-check-set origin/main
git am -3 /work/.wt/paystage-2381/patches/2381-lane-brief-gate-check-set/lane-brief-gate-check-set.patch
TMPDIR=/work/tmp node --test bin/lane-propose.test.mjs bin/lane-brief-gate-set.test.mjs
node bin/check-lane-brief-gate-set.mjs
```

Then relabel row #2381 to `repo = ops` in the store and propose the ops commit against #2381. The row is
currently mislabelled `paystage`; a lane cannot relabel it. The same applies to #2378, if it lands first.

## What it fixes

1. **The brief names the gate's exact check set as one command.** `bin/lib/gate-check-set.mjs` is the single
   source of the one command per repo that runs the gate's own check set for a tree:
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
node patches/2381-lane-brief-gate-check-set/verify.mjs
```

Clones `/work/.wt/ops-run` (or `OPS_REPO`), applies the patch to `origin/main`, links `node_modules` and runs the
guard, `check-ci-local-parity.mjs` and the nine lane-propose/lane-brief/lane-collect/lane-spawn test files.

## Verification (scratch clone of ops `origin/main` `2e8e11be1` with the patch applied)

Re-verified 2027-01-02 11:30Z on ops `origin/main` `8a08ea7915fed7290c61f9748922555b6453d85d` via `node patches/2381-lane-brief-gate-check-set/verify.mjs`:
patch applies (`git am -3`), `check-lane-brief-gate-set.mjs` PASS, `check-ci-local-parity.mjs` ok (208 checks),
`node --test` **66 pass, 0 fail**. (Patch base `2e8e11be170bd14d45a7271bd66cd82a8ecd3cd1`; it also applied cleanly to `acf0a655d`, `dcc519ed9`, `9c85eb98a`, `2e8e11be1` and `8a08ea791`.) Rebased from `acf0a655d` onto `dcc519ed9` (`71f6a123c` moved lane-spawn imports), then `9c85eb98a` (#2386 changed `ci/ops-checks.json` neighbours) and `2e8e11be1` (#2363 weekly loop self-review); the code change is identical.

- `node --test bin/lane-propose.test.mjs bin/lane-brief-gate-set.test.mjs` → **27 pass, 0 fail**
- `node bin/check-lane-brief-gate-set.mjs` → **exit 0** (PASS; fixture trips both failure paths)
- `node --test bin/lane-propose.test.mjs bin/lane-brief-gate-set.test.mjs bin/lane-collect-final.test.mjs bin/lane-collect.test.mjs bin/lane-spawn-declared-files.test.mjs bin/lane-spawn-deps.test.mjs bin/lane-spawn-known-failures.test.mjs bin/lane-spawn-load.test.mjs bin/lane-spawn-plan.test.mjs` → **66 pass, 0 fail**
- `node --test --test-name-pattern='the lane brief' bin/push-lanes-audit.test.mjs` → **1 pass, 0 fail**
- `node bin/check-ci-local-parity.mjs` → exit 0
- `node bin/check-research-lanes.mjs` → exit 0
- `node bin/check-lane-spawn-schema.mjs` → exit 0
- `node patches/2381-lane-brief-gate-check-set/verify.mjs` (paystage worktree) → **exit 0**; patch applies cleanly on ops `origin/main` `2e8e11be1`, guard passes, `node --test` 66 pass / 0 fail
- `git -C /work/.wt/ops-run apply --check <patch>` → clean against ops `origin/main` `2e8e11be1`

Environment-only failures in this lane sandbox (not caused by the patch): `node bin/check-pre-push-check-set.mjs`
and its `bin/pre-push-ci.test.mjs` fixture fail at `EACCES: permission denied, mkdir '/work/.ci-gate/slots/slot-0'`
(and one fixture that expects a clean git temp repo), because `/work/.ci-gate` is outside the lane's writable
sandbox. The ops patch does not touch `pre-push-ci.mjs` or `ops-check-set.mjs`.
