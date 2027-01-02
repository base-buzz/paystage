# #2372 — validate push inputs before the gate runs (ops patch)

This is the #2372 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-2372`, while every file the row names — the branch-push wrapper and `bin/push-lanes.mjs` —
lives in the ops repo. This lane cannot write `/work/.wt/ops-run`, so the patch is the durable delivery (same
convention as `patches/198-file-leases/`, `patches/1701-lane-collect-mid-work/` and
`patches/77-release-taken-lease-on-exit/`).

## Provenance

| Fact | Value |
|---|---|
| Row | #2372 — `Validate push inputs before the gate runs: target ref, full-sha expect, worktree HEAD` |
| Row source | `public.backlog_rows#2372` (relabelled `loop.items.repo` `paystage -> ops` 2027-01-02; target repo is `base-buzz/paystage-ops`) |
| Patch base | ops `origin/main` `6868ee802b8356e6983201b524a50e173dd5f679` (2027-01-02); re-verified against `origin/main` `f75abaac513c0f0bb3ca85a7b230a10d5ae99fe7`, `533fcad6d314570c3ceeb51439663b9bf242a906` and `2e8e11be170bd14d45a7271bd66cd82a8ecd3cd1` (2027-01-02) |
| Patch | `patches/2372-push-input-preflight/push-inputs-preflight.patch` (`git format-patch` mbox, one commit `5888c544f`) |
| Built in | scratch clone `/work/.wt/paystage-2372/tmp/ops-2372`; re-verification clones `/work/.wt/paystage-2372/tmp/ops-2372-latest` (f75abaac5) and `/work/.wt/paystage-2372/tmp/ops-2372-current` (533fcad6d) |
| Lane branch | `lane/2372-validate-push-inputs-before-the-gate-runs-ta` (paystage) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/2372-push-input-preflight origin/main
git am /work/.wt/paystage-2372/patches/2372-push-input-preflight/push-inputs-preflight.patch
node --test bin/lib/push-inputs.test.mjs bin/push-branch.test.mjs bin/push-lanes-inputs.test.mjs \
  bin/push-lanes.test.mjs bin/push-lane-order.test.mjs bin/push-as.test.mjs
node bin/check-option1-gate-fix.mjs
```

Let the ops lane that applies the patch propose the ops commit against #2372 (the row is relabelled `repo = ops` and released to the ops queue). The tracked branch-push wrapper replaces the ad-hoc `/work/tmp/paystage-branch-push.mjs`:

```sh
node bin/push-branch.mjs <worktree> <branch> <sha> [repoRoot]
node bin/push-branch.mjs --worktree <path> --target <refs/heads/…|branch> --expect <40-hex> [--repo-root <path>]
```

## What it fixes

The two push refusals on 2027-01-01 (18:12Z, 18:43Z) each cost a full gate cycle (~35 min total): the root-owned
launcher refused a `fix/...` target (only `refs/heads/main` or `refs/heads/lane/*` is allowed) and a 12-char
`--expect` that was not the branch tip, but only **after** the pre-push gate had passed twice.

1. **`bin/lib/push-inputs.mjs` — the one preflight rule.** `validatePushInputs()` checks, in order:
   - target is `refs/heads/main` or `refs/heads/lane/*` (bare `main` / `lane/...` normalised);
   - `--expect` is a full 40-char commit sha (not an abbreviation);
   - the branch ref resolves and its tip equals `--expect`;
   - the worktree HEAD is on that branch and at that commit (detached HEAD or another branch is refused).
   The target and sha-shape checks are pure string checks, run before any git process, so a bad target or short
   sha returns in milliseconds with the reason and runs nothing. `validateLanePushInputs()` applies the same rule
   to one lane (`refs/heads/lane/<lane>`, full tip sha, and any registered worktree checked out on that branch
   must have its HEAD at the tip).
2. **`bin/push-branch.mjs` — the tracked branch-push wrapper.** Replaces the ad-hoc
   `/work/tmp/paystage-branch-push.mjs` (same positional interface, plus named flags). It runs
   `validatePushInputs()` before `gatePush()`; a bad input exits 2 with the reason and runs no gate, no check and
   no push. Only valid inputs reach the gate, the ledger pass (source `push-lanes`) and `pushRefOrThrow`.
   Registered in `bin/push-as.mjs` (`push-branch`).
3. **`bin/push-lanes.mjs`.** Validates `--limit` (positive integer) and `--remote` (needs a value) before listing
   any lane; validates each lane's target/tip/worktree HEAD in the planning phase, before any gate worker can be
   spawned. An invalid lane is skipped with `skipped <lane> — invalid push input: <reason>` and records no gate
   verdict.
4. **`bin/check-option1-gate-fix.mjs`.** Adds `push-branch` to the helper identity/push-routing guard and pins
   the validate-before-gate ordering in both `push-branch` and `push-lanes`.

No schema change; no change to the gate, the ledger format or the root-owned launcher.

## Verification run in this lane (fresh ops clone at `6868ee802`, patch applied with `git am`; re-verified on a clone at `f75abaac5`, on `533fcad6d`, and on `2e8e11be` (latest re-check 2027-01-02T10:32Z) with the same 45/45 and PASS results)

```sh
node --test bin/lib/push-inputs.test.mjs bin/push-branch.test.mjs bin/push-lanes-inputs.test.mjs \
  bin/push-lanes.test.mjs bin/push-lane-order.test.mjs bin/push-as.test.mjs
# -> 45 tests, 45 pass, 0 fail

node bin/check-option1-gate-fix.mjs
# -> check-option1-gate-fix: PASS

git diff --check HEAD~1..HEAD       # clean
git -C /work/.wt/paystage-2372/tmp/ops-2372-indep apply --check --reverse /work/.wt/paystage-2372/patches/2372-push-input-preflight/push-inputs-preflight.patch   # applied cleanly on 533fcad6d and on 2e8e11be
```

On the paystage lane branch itself (rebased onto paystage `origin/main` `e889dd27`; the patch and this README only): `npm run typecheck` exits 0,
`TMPDIR=/work/.wt/paystage-2372/tmp npm test` exits 0 — 1002 pass (970 vitest + 32 node), 0 fail, 2 skipped (log:
`artefacts/npm-test-2372-handoff.log`), and `node scripts/check-claims.mjs` is clean (791 files scanned).

The refusal tests plant a marker in the fixture's `scripts/ci-local.mjs` and assert it was never created; each
refusal exits 2 in well under 3 s. Tests cover bad target, short sha, sha != branch tip and worktree HEAD
mismatch (wrong branch and detached HEAD), plus the valid path (gate once, ledger pass recorded, lane pushed to
origin).

## Row-state note

The row is held by the dispatcher session `session-c9aec041-ea20-46e8-b46e-49b958ec7fca`; this lane is the same
session id in `loop.sessions`. The row was mislabelled `repo = paystage` (the files are all in the ops repo); the
paystage branch carries the patch and this README.

## Misroute handoff — relabelled repo=paystage→ops and released to the ops queue (2027-01-02T11:15Z)

Row #2372 was filed as `repo = paystage` while every target file (`bin/lib/push-inputs.mjs`, `bin/push-branch.mjs`,
`bin/push-lanes.mjs`, `bin/push-as.mjs`, `bin/check-option1-gate-fix.mjs`) lives in `base-buzz/paystage-ops`. A
paystage lane cannot write `/work/.wt/ops-run`, push or merge to ops main, so the literal done-when cannot be met
from `/work/.wt/paystage-2372`; earlier passes only re-verified and tried to propose the unpushed paystage branch
(`lane-propose` exit 4: not on origin in either repo), so the dead-lane sweeper re-took the row about every 10
minutes. This pass follows rows #2375/#2376/#2377/#2378: `loop.items#2372.repo` is changed `paystage -> ops`,
`public.backlog_rows#2372` body/raw gain `- repo: ops` plus the verified patch pointer, the row is ticked
delivered and released `taken -> queued` for an ops lane to apply the patch, propose the ops commit and merge it.
**Do not propose the paystage branch** `lane/2372-validate-push-inputs-before-the-gate-runs-ta`; it carries only
this handoff artefact. The done-when stays open until the patch is on ops main.

Fresh-clone re-verification on ops `origin/main` `2e8e11be170bd14d45a7271bd66cd82a8ecd3cd1`
(2027-01-02T11:08Z, clone at `/work/.wt/paystage-2372/tmp/ops-2372-handoff`):

```sh
git checkout -B handoff 2e8e11be170bd14d45a7271bd66cd82a8ecd3cd1
git am patches/2372-push-input-preflight/push-inputs-preflight.patch
# -> f50888648 "#2372: validate push inputs before the gate runs", tree f17f7dbac4ff7d05bb0eb2f80c70a8e5bbc377bf
node --test bin/lib/push-inputs.test.mjs bin/push-branch.test.mjs bin/push-lanes-inputs.test.mjs \
  bin/push-lanes.test.mjs bin/push-lane-order.test.mjs bin/push-as.test.mjs
# -> 45 tests, 45 pass, 0 fail (6.9 s)
node bin/check-option1-gate-fix.mjs
# -> check-option1-gate-fix: PASS
git diff --check HEAD~1..HEAD   # clean
```

Paystage lane checks at 2027-01-02T11:10Z: `npm run typecheck` exit 0; `TMPDIR=/work/.wt/paystage-2372/tmp npm test`
exit 0 — 1002 pass (970 vitest + 32 node), 0 fail, 2 skipped; patch applies cleanly and no paystage product file
changed.
