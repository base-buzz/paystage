# #190 — auto-merge pushes to paystage main refused "would rewrite refs/heads/main" (ops patch)

This is the #190 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in
the paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher
created `/work/.wt/paystage-190`, while every file the row names (`bin/lib/auto-merge.mjs`,
`bin/lib/push-identity.mjs`, `bin/auto-merge.mjs`, `bin/safe-reset.mjs`) lives only in the ops
repo. This lane cannot write `/work/.wt/ops-run`. The patch is the durable delivery (same
convention as `patches/77-release-taken-lease-on-exit/`, `patches/1894-per-accept-payee-mode/` and
`patches/1701-lane-collect-mid-work/`).

## Provenance

| Fact | Value |
|---|---|
| Row | #190 — `RecordSeal ops: auto-merge pushes to paystage main are refused 'would rewrite refs/heads/main' although the merged commit contains origin/main` |
| Row source | `public.backlog_rows#190`; `loop.items.repo = paystage` (target repo is `base-buzz/paystage-ops`) |
| Patch base | `origin/main` `7fa0168462ed789d9a3326ddb4bfb1b9919a45a5` |
| Patch | `patches/190-auto-merge-push-refusal/auto-merge-push-refusal.patch` (`git format-patch` mbox, one commit) |
| Lane branch | `lane/190-recordseal-ops-auto-merge-pushes-to-paystage` |
| Row state before delivery | `taken`, labelled `repo=paystage` |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/190-auto-merge-push-refusal origin/main
git am /work/.wt/paystage-190/patches/190-auto-merge-push-refusal/auto-merge-push-refusal.patch
TMPDIR=/work/tmp node --test bin/auto-merge.test.mjs
TMPDIR=/work/tmp node --test bin/option1-gate-fix.test.mjs
node --check bin/lib/auto-merge.mjs && node --check bin/lib/push-identity.mjs
```

Then relabel row #190 (and #77/#78/#79/#80, also ops rows stored `repo=paystage`) to `repo = ops`
in the store and propose the ops commit against #190; an unregistered lane cannot relabel its own
row.

## Root cause (verified against the real failing worktree)

`/work/.wt/automerge-paystage` was left at merge commit `1c5f51d3c6ef2f8c18ad4c00e081b0da45131f57`,
"Merge commit 'cd3a3eb288…' into HEAD", created when row #2202's branch tip `cd3a3eb288` was
merged onto `origin/main` `a369ff326`:

```sh
git -C /work/.wt/automerge-paystage merge-base --is-ancestor a369ff326 HEAD                  # exit 0
git -C /work/.wt/automerge-paystage merge-base --is-ancestor a369ff326 cd3a3eb288            # exit 1
```

`mergeBranch()` in `bin/lib/auto-merge.mjs` ran `git merge --no-edit -q <sha>` and then returned
`landedSha: sha` — the **lane tip**, not the merge HEAD that contains `origin/main`. auto-merge
passed that `landedSha` as `expect` to `pushRefOrThrow({ source: "HEAD", target: "refs/heads/main",
expect: landedSha })`. `pushRef` hands the rich paystage pre-push hook the ref line
`HEAD <expect> refs/heads/main <origin/main>`, and the hook's rewrite guard runs
`git merge-base --is-ancestor <remote_sha> <local_sha>` (`local_sha = expect = lane tip`). The
lane tip does not contain `origin/main`, so the hook refused with
`pre-push: this push would rewrite refs/heads/main (the remote commit is not an ancestor)`,
even though the commit actually being pushed (`HEAD`, the merge commit) does contain it. The
root-owned launcher independently checks `--expect == rev-parse HEAD`, so it would also have
refused a mismatched `expect`.

## What the patch changes

1. **`bin/lib/auto-merge.mjs`** — after a successful `git merge --no-edit -q <sha>`, read
   `landedSha: run(wt, "git", ["rev-parse", "HEAD"])`. A fast-forward still reports the same sha;
   a non-fast-forward merge now reports the merge commit that is gated, pushed and closed. This
   is the commit that contains `origin/main`, so the rewrite refusal no longer fires.
2. **`bin/lib/push-identity.mjs`** — add `sourceCommitFor()` and check in `pushRef` that
   `--expect` equals the commit `--source` resolves to **before** the rich pre-push hook or the
   launcher runs. A stale/branch-tip `expect` now fails fast with
   `pushRef: --expect <sha> is not HEAD (<actual>) — refusing to push a different commit`
   instead of running minutes of checks and misreporting the mismatch as a rewrite refusal.
3. **Tests**
   - `bin/auto-merge.test.mjs`: updated the merge-worktree unit test to expect `rev-parse HEAD`,
     and added a real-git regression: origin/main advances past the lane's base, `mergeBranch`
     creates a non-fast-forward merge commit, `landedSha` equals HEAD, HEAD contains origin/main,
     and the lane tip does not (the old value).
   - `bin/option1-gate-fix.test.mjs`: unit test that `pushRef` refuses an `--expect` that is not
     the `--source` commit before invoking the hook/launcher.

## Verification run in this lane (scratch ops clone at `7fa016846`)

```sh
git clone /work/.wt/ops-run artefacts/tmp/ops190/ops
git -C artefacts/tmp/ops190/ops checkout -b lane/190-auto-merge-push-refusal origin/main
git -C artefacts/tmp/ops190/ops am patches/190-auto-merge-push-refusal/auto-merge-push-refusal.patch
TMPDIR=/work/.wt/paystage-190/artefacts/tmp node --test .../bin/auto-merge.test.mjs
# → tests 45, pass 45, fail 0
TMPDIR=/work/.wt/paystage-190/artefacts/tmp node --test .../bin/option1-gate-fix.test.mjs
# → tests 13, pass 8, fail 0, skipped 5 (sudo/paystage-push integration skips in this container;
#   the non-sudo "paystage rich hook: force-push ... still run" case ran and passed)
```

The integration run above temporarily pointed the test's `WORKTMP=/work/tmp` at the lane
artefacts directory because the lane sandbox denies writes outside `/work/.wt/paystage-190`;
that local override is not part of the patch.

## Live verification still owed by the push identity

The real merge of #77 or #78 (the row's done-when) is the next auto-merge pass after this patch is
applied to `/work/.wt/ops-run`. Row #77 is already `proposed` at
`6faf8ebf0fc75a7e6eb8dac5185ac3bf93ef185a` on origin; a paystage lane cannot push or run the ops
auto-merge pass (rule 14, and the sandbox cannot write `/work/.wt/ops-run`).

## Live state observed 2026-12-31 00:25Z (patch not yet applied to ops)

- **#78 merged at 23:50:38Z** (`b18f48f05` on paystage `origin/main`), but that does not exercise
  this fix: #78's lane tip already contained `origin/main` (it was itself a merge commit), so
  `mergeBranch()`'s old `landedSha: sha` happened to contain the remote commit and the push passed.
- **#77 is still refused** — `/work/tmp/loop-merge.log` line 515:
  `auto-merge: push to paystage failed for #77 — pre-push: this push would rewrite refs/heads/main
  (the remote commit is not an ancestor) — refusing`. #77's tip `6faf8ebf0` does not contain
  `origin/main`, so the merge commit is `HEAD` while the old code reports the lane tip.
- **#2164 is still refused** the same way (line 536, after #78 merged).
- `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228 still returns `landedSha: sha`, and
  `bin/lib/push-identity.mjs` has no `--expect`/`--source` guard; the patch is not applied there.
  Applying it to the ops tree and running one auto-merge pass over #77 is the remaining live step.
