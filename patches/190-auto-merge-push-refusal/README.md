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
| Patch sha (scratch clone) | `97552c84e` on `lane/190-auto-merge-push-refusal` (re-verified on a fresh clone at `7fa016846`) |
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
2. **`bin/lib/push-identity.mjs`** —
   - add `sourceCommitFor()` and check in `pushRef` that `--expect` equals the commit `--source`
     resolves to **before** the rich pre-push hook or the launcher runs. A stale/branch-tip
     `expect` now fails fast with `pushRef: --expect <sha> is not HEAD (<actual>) — refusing to
     push a different commit` instead of running minutes of checks and misreporting the mismatch
     as a rewrite refusal.
   - **`remoteShaFor()` reads the real remote SHA at push time with `git ls-remote --refs origin
     <ref>`** instead of `refs/remotes/origin/main` in the shared merge worktree (which can be
     stale or moved by another worktree). An unreachable remote or malformed `ls-remote` line
     throws and `pushRef` fails closed (`pushRef: cannot read the real remote sha …`) instead of
     treating the push as a first push and skipping the rewrite guard.
   - **every rich-hook refusal is logged with the exact ref line and local/remote SHAs**: one JSON
     line appended to the owning checkout's `docs/state/pre-push-refusals.jsonl` (override:
     `PRE_PUSH_REFUSAL_LOG`) with `localRef/localSha/remoteRef/remoteSha/refLine/hookStatus/stderr`,
     and the same ref line is included in the returned stderr.
3. **`security/paystage-push/hooks/paystage-pre-push`** — on a rewrite refusal, also print the
   exact ref line `local_ref local_sha remote_ref remote_sha` and the local/remote SHAs. The
   rewrite check itself is unchanged and `--no-verify` is still never used.
4. **Tests**
   - `bin/auto-merge.test.mjs`: updated the merge-worktree unit test to expect `rev-parse HEAD`,
     and added a real-git regression: origin/main advances past the lane's base, `mergeBranch`
     creates a non-fast-forward merge commit, `landedSha` equals HEAD, HEAD contains origin/main,
     and the lane tip does not (the old value).
   - `bin/option1-gate-fix.test.mjs`: unit tests that `pushRef` refuses an `--expect` that is not
     the `--source` commit before invoking the hook/launcher; that `remoteShaFor` reads the real
     remote sha over a stale tracking ref, returns null for a missing ref and throws on an
     unreachable remote; that `pushRef` fails closed when the remote sha cannot be read; and that
     a rich-hook refusal logs the exact ref line and local/remote SHAs.

## Verification run in this lane (scratch ops clone at `7fa016846`)

```sh
git clone /work/.wt/ops-run artefacts/tmp/ops190/ops
git -C artefacts/tmp/ops190/ops checkout -b lane/190-auto-merge-push-refusal origin/main
git -C artefacts/tmp/ops190/ops am patches/190-auto-merge-push-refusal/auto-merge-push-refusal.patch
TMPDIR=/work/.wt/paystage-190/artefacts/tmp node --test .../bin/auto-merge.test.mjs
# → tests 45, pass 45, fail 0
TMPDIR=/work/.wt/paystage-190/artefacts/tmp node --test .../bin/option1-gate-fix.test.mjs
# → tests 16, pass 11, fail 0, skipped 5 (sudo/paystage-push integration skips in this container;
#   the non-sudo "paystage rich hook: force-push ... still run" case ran and passed)
TMPDIR=/work/.wt/paystage-190/artefacts/tmp node --test .../bin/push-main.test.mjs
# → tests 10, pass 9, fail 0, skipped 1 (needs sudo)
node .../bin/check-option1-gate-fix.mjs
# → PASS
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


## Update 2026-12-31 01:30Z — gb 12:30 NZDT instruction folded in

The row's latest instruction asks for `remoteShaFor` to read the real remote SHA with
`git ls-remote` at push time, failing closed if unreachable, and to log the exact ref line plus
local/remote SHAs whenever the hook refuses. Both are now in the regenerated patch above
(`97552c84e`, re-applied cleanly to a fresh clone of ops `origin/main` `7fa016846` and all tests
re-run green). The patch is still **not applied to `/work/.wt/ops-run`**: that tree is
`dsh`-owned but this lane's sandbox cannot write it (`touch /work/.wt/ops-run/...` →
Permission denied), and a paystage lane cannot push (rule 14). Applying the patch to the ops
tree and running one auto-merge pass over a proposed paystage row (e.g. #77, currently `failed`
after 2 bounces, or #2164 still `proposed`) is the remaining live step, owned by the push
identity.

## Update 2026-12-31 01:46Z — resumed lane re-verification

- Lane branch `lane/190-recordseal-ops-auto-merge-pushes-to-paystage` at `78853743f` is still
  **not on origin** (`git ls-remote origin refs/heads/lane/190-...` returned nothing), so
  `lane-propose` cannot propose it yet; the push identity's `bin/push-lanes.mjs` sweep has not
  run for this branch.
- Ops `origin/main` is still `7fa016846`; `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228
  still returns `landedSha: sha` and the patch is still not applied there (the tree remains
  unwritable from this lane: `touch` → Permission denied).
- Patch re-applied cleanly to a fresh clone of ops `origin/main` `7fa016846` (`f10c208f0`) and
  re-verified: `auto-merge.test.mjs` 45/45 pass, `option1-gate-fix.test.mjs` 11 pass / 5 skipped,
  `push-main.test.mjs` 9 pass / 1 skipped, `check-option1-gate-fix` PASS.
- Store state at 01:46Z: #78 closed (merged `b18f48f05`), #77 and #2164 `failed` (attempt 2,
  ci-failed on `check-claims.mjs`), #79 and #80 `taken` by the same session, #190 `taken`.
  The live done-when (one real auto-merge merge+push of #77 or #78) still needs the patch
  applied to the ops tree by the push identity and a fresh proposed paystage row.

## Update 2026-12-31 02:30Z — resumed lane re-verification (attempt 1)

- Lane branch `lane/190-recordseal-ops-auto-merge-pushes-to-paystage` is still **not on origin**
  (`git ls-remote origin 'refs/heads/lane/190-recordseal*'` returns nothing), so `lane-propose`
  exits 4 (`no-sha-on-origin`); the row stays `taken`. `/work/tmp/push-lanes-sweep.log` shows the
  last sweep exited 124 (timeout) while gating worktrees, so the push identity's sweep has not
  reached this branch yet.
- Ops `origin/main` is still `7fa016846`; `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228
  still returns `landedSha: sha` and the patch is still not applied there (the tree remains
  unwritable from this lane: `touch` → Permission denied).
- Patch re-applied cleanly to a fresh clone of ops `origin/main` `7fa016846` (`6d9717fe3`) and
  re-verified: `auto-merge.test.mjs` 45/45 pass, `option1-gate-fix.test.mjs` 11 pass / 5 skipped,
  `push-main.test.mjs` 9 pass / 1 skipped, `check-option1-gate-fix` PASS. Paystage `npm run
  typecheck` exit 0; `npm test` exit 0 (1038 pass, 0 fail) with `TMPDIR` inside the lane artefacts
  because the sandbox denies writes to the default `/work/tmp`.
- Store state at 02:30Z: #78 closed (merged `b18f48f05`), #77 and #2164 `failed` (attempt 2,
  ci-failed on `check-claims.mjs`), #79 and #80 `taken`, #190 `taken`.
- The live done-when (one real auto-merge merge+push of #77 or #78) still needs the patch applied
  to the ops tree by the push identity and a fresh proposed paystage row.

## Update 2026-12-31 02:55Z — resumed lane re-verification (attempt 1)

- Lane branch is still **not on origin**, so `lane-propose` exits 4 (`no-sha-on-origin`) and the
  row stays `taken`. Root cause of the repeated no-sha-on-origin resumes is now visible:
  `bin/push-lanes.mjs` sorts all local `lane/*` refs and takes `lanes.slice(0, limit)`, while the
  collect loop runs it with `--limit=3`; `/work/paystage` has 877 local lane branches and
  `lane/190-recordseal-ops-auto-merge-pushes-to-paystage` sorts at position 624, so the sweep
  never reaches it (collect log: `lanes: 0 pushed, 3 skipped, 0 exempt, 877 local`).
- Ops `origin/main` is still `7fa016846`; `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228
  still returns `landedSha: sha`, and the ops tree remains unwritable from this lane
  (`touch` → Permission denied).
- Patch re-applied cleanly to a fresh clone of ops `origin/main` `7fa016846` (`c3b1a75ef`) and
  re-verified: `auto-merge.test.mjs` 45/45 pass, `option1-gate-fix.test.mjs` 11 pass / 5 skipped,
  `push-main.test.mjs` 9 pass / 1 skipped, `check-option1-gate-fix` PASS, `node --check` both
  patched libs PASS. Paystage `npm run typecheck` exit 0; `npm test` exit 0 (final suite 19 pass /
  1 skipped, 0 fail) with `TMPDIR` inside the lane artefacts because the sandbox denies writes
  to `/work/tmp`; the ops test scratch clone had `/work/tmp` rewritten to the lane artefacts
  directory for the same reason (not part of the patch).
- Store state at 02:55Z: #78 closed (merged `b18f48f05`), #77 `failed` (attempt 2, ci-failed on
  `check-claims.mjs`), #79 and #80 `taken`, #190 `taken`. Paystage `origin/main` is still
  `b18f48f05`; the live done-when (one real auto-merge merge+push of #77 or #78) still needs the
  patch applied to the ops tree by the push identity and a fresh proposed paystage row.

## Update 2026-12-31 03:52Z — resumed lane re-verification (attempt 1); live failing worktree re-checked

- Lane branch is still **not on origin** (`git ls-remote origin 'refs/heads/lane/190-recordseal*'` is
  empty), so `lane-propose` exits 4 (`no-sha-on-origin`) and the row stays `taken`. The starvation
  is now sharper than "position 624": `bin/push-lanes.mjs` runs `lanes.slice(0, limit)` over the
  sorted local lane refs, we pass `--limit=3`, and every `/work/paystage` sweep processes the same
  first three refs (`lane/1006`, `lane/1013`, `lane/1016`); `1006` is pushed, `1013` and `1016` are
  permanently skipped by the shared `bin/check-1636-per-property-keys.mjs` failure, so the slice
  never advances. Collect log at 03:18Z: `lanes: 1 pushed, 2 skipped, 0 exempt (recorded main-fix),
  449 local`. Our branch is never reached.
- Ops `origin/main` is still `7fa016846`; `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228 still
  returns `landedSha: sha`, and `/work/.wt/ops-run` stays unwritable from this lane (`touch` →
  Permission denied under the workspace-write sandbox).
- Patch re-applied cleanly to a fresh clone of ops `origin/main` `7fa016846` (`4bf6a32b0`) and
  re-verified: `bin/auto-merge.test.mjs` 45 pass / 0 fail; `bin/option1-gate-fix.test.mjs` 11 pass /
  0 fail / 5 skipped; `bin/push-main.test.mjs` 9 pass / 0 fail / 1 skipped;
  `node bin/check-option1-gate-fix.mjs` PASS; `node --check` both patched libs PASS. The two test
  files had their test `WORKTMP` pointed at the lane artefacts dir only in the scratch clone
  because the sandbox denies `/work/tmp` writes (not part of the patch).
- Paystage checks: `npm run typecheck` exit 0; `npm test` exit 0 (1038 pass / 0 fail / 1 skipped
  summed across node --test and vitest workspaces; `TMPDIR` inside lane artefacts).
- **Live failing state re-observed 03:36Z** in `/work/.wt/automerge-paystage`: HEAD is merge commit
  `b7c7d734e` ("Merge commit '761efb85c07b' into HEAD", created 03:36:27Z from origin/main
  `b18f48f05` and row #2212's lane tip `761efb85c`). `git merge-base --is-ancestor origin/main
  HEAD` exits 0, while `git merge-base --is-ancestor origin/main 761efb85c` exits 1: the merged
  commit contains origin/main and the lane tip does not. Running the real installed hook
  `/usr/local/lib/paystage-push/hooks/paystage-pre-push` from that worktree with the old ref line
  (`HEAD 761efb85c07b... refs/heads/main b18f48f05d965...`) exits 1 with
  `pre-push: this push would rewrite refs/heads/main (the remote commit is not an ancestor)`.
  That is the exact old-code failure; the patch's `landedSha: rev-parse HEAD` makes the expect the
  merge HEAD, whose ancestry check exits 0.
- Store state at 03:52Z: #78 closed (merged `b18f48f05`), #77 and #2164 `failed` (attempt 2,
  ci-failed on `check-claims.mjs`), #79 and #80 moved `taken` → `queued` (their lanes ended without
  a propose), #190 `taken`. Ops `origin/main` still `7fa016846`; paystage `origin/main` still
  `b18f48f05`. The live done-when (one real auto-merge merge+push of #77 or #78 with the patch
  applied to ops) still requires the push identity to apply the patch to `/work/.wt/ops-run` and a
  fresh proposed row.

## Update 2026-12-31 04:17Z — resumed lane re-verification; release refused by session/lock

- Re-applied the mbox patch to a fresh clone of ops `origin/main` `7fa016846` (`6f7444e4c`) and re-ran the tests
  green: `bin/auto-merge.test.mjs` 45 pass / 0 fail; `bin/option1-gate-fix.test.mjs` 11 pass / 0 fail / 5 skipped;
  `bin/push-main.test.mjs` 9 pass / 0 fail / 1 skipped; `node bin/check-option1-gate-fix.mjs` PASS; `node --check`
  both patched libs PASS. (Scratch clone only had its test `WORKTMP` pointed at the lane artefacts dir because the
  sandbox denies `/work/tmp`; not part of the patch.) Paystage `npm run typecheck` exit 0; `npm test` exit 0
  (final suite 19 pass / 1 skipped, 0 fail) with `TMPDIR` inside lane artefacts.
- Live state unchanged at 04:10Z: ops `origin/main` `7fa016846`; `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228
  still returns `landedSha: sha`; paystage `origin/main` `b18f48f05`; our lane branch is still not on origin
  (`git ls-remote origin 'refs/heads/lane/190-recordseal*'` empty); the ops tree is still unwritable from this lane
  (`touch` -> Permission denied under workspace-write).
- The brief's fallback (`loop-state tick`, then `release`) is refused from this lane: the agent's
  `DSH_SESSION_ID` is `session-77ba30b4-145f-4124-9f3b-77e68d62b8b3`, which is not registered in `loop.sessions`
  (tick -> `LO001 session ... is not registered`, exit 3), while the row is claimed by Master session
  `session-c9aec041-ea20-46e8-b46e-49b958ec7fca`; `backlog-lock --acquire` fails with EACCES writing inside
  `/work/.wt/ops-run`. The row therefore remains `taken`; it needs the push identity to apply this patch to the ops
  tree, push this lane branch (blocked by push-lanes' `--limit=3` head-of-line starvation, #2120), and verify one
  real auto-merge merge+push of a proposed paystage row.

## Update 2026-12-31 04:35Z — resumed lane re-verification; real #77 merge exercised through the real hook

- Patch re-verified against a fresh ops clone at `7fa016846` (`6f7444e4c`): `node --test bin/auto-merge.test.mjs`
  45 pass / 0 fail; `node --test bin/option1-gate-fix.test.mjs` 11 pass / 0 fail / 5 skipped (sudo);
  `node --test bin/push-main.test.mjs` 9 pass / 0 fail / 1 skipped (sudo); `node bin/check-option1-gate-fix.mjs` PASS;
  `node --check` on both patched libs PASS. Paystage `npm run typecheck` exit 0 and `npm test` exit 0
  (20 tests, 19 pass, 1 skipped, 0 fail) with `TMPDIR` inside lane artefacts.
- **Real #77 branch merge through the real root hook (scratch, no push).** In a shared scratch clone at
  origin/main `b18f48f05` with local `lane/77` tip `6faf8ebf0`, the patched `mergeBranch()` merged `lane/77`
  and returned `landedSha = HEAD = 3179c0559` (merge commit; HEAD contains `origin/main`, the lane tip does not).
  Running the installed `/usr/local/lib/paystage-push/hooks/paystage-pre-push` with the old ref line
  `HEAD 6faf8ebf0 refs/heads/main b18f48f05` exited 1 with `this push would rewrite refs/heads/main`; running the
  same hook with the patched ref line `HEAD 3179c0559 refs/heads/main b18f48f05` passed the rewrite guard and
  reached the later copy-claims stage (which independently reports 2 stale measurement claims in `docs/economics.md`
  measured 2026-12-24, unrelated to this patch).
- Live state unchanged at 04:35Z: ops `origin/main` `7fa016846`; `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228
  still returns `landedSha: sha`; paystage `origin/main` `b18f48f05`; this lane branch is still **not on origin**
  (`git ls-remote origin refs/heads/lane/190-recordseal*` empty); `/work/.wt/ops-run` is still unwritable from this
  lane (`touch` -> Permission denied). The live done-when (one real auto-merge pass whose push advances paystage
  main) remains owned by the push identity; this lane cannot push (rule 14) and cannot write the ops tree.

## Update 2026-12-31 04:56Z — resumed lane re-verification

- Patch re-applied cleanly to a fresh clone of ops `origin/main` `7fa016846` (`d727d670a`): `bin/auto-merge.test.mjs`
  45 pass / 0 fail; `bin/option1-gate-fix.test.mjs` 11 pass / 0 fail / 5 skipped; `bin/push-main.test.mjs` 9 pass /
  0 fail / 1 skipped; `node bin/check-option1-gate-fix.mjs` PASS; `node --check` both patched libs PASS. Only the scratch
  clone's test `WORKTMP` was pointed inside the lane artefacts dir because the sandbox denies `/work/tmp`; that edit is
  not part of the patch. Paystage `npm run typecheck` exit 0; `npm test` exit 0 (20 tests, 19 pass, 1 skipped, 0 fail)
  with `TMPDIR` inside lane artefacts.
- Live state at 04:56Z unchanged: ops `origin/main` `7fa016846`; `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228 still
  returns `landedSha: sha`; ops tree still unwritable from this lane (`touch` -> Permission denied); paystage `origin/main`
  `b18f48f05`; this lane branch still not on origin (`git ls-remote origin refs/heads/lane/190-recordseal*` empty), so
  `lane-propose` cannot propose it. Store: #78 closed; #77 and #2164 `failed` (attempt 2, ci-failed); #79 `taken`; #80
  `queued`; #190 `taken`. `/work/.wt/automerge-paystage` at 04:56Z is merge commit `8b1b93fd6` (HEAD contains
  `origin/main`), i.e. the same failing shape. The live done-when still needs the push identity to apply this patch to
  `/work/.wt/ops-run`, push this lane branch, and run one real auto-merge pass over a proposed paystage row.

## Update 2026-12-31 06:05Z — resumed lane re-verification (attempt 1)

- Patch re-applied cleanly to a fresh clone of ops `origin/main` `7fa016846` (`3f62f8adf`): `bin/auto-merge.test.mjs`
  45 pass / 0 fail; `bin/option1-gate-fix.test.mjs` 11 pass / 0 fail / 5 skipped (sudo); `bin/push-main.test.mjs` 9 pass /
  0 fail / 1 skipped (sudo); `node bin/check-option1-gate-fix.mjs` PASS; `node --check` both patched libs PASS. Only the
  scratch clone's test `WORKTMP` was pointed inside the lane artefacts dir because the sandbox denies `/work/tmp`; that
  edit is not part of the patch. Paystage `npm run typecheck` exit 0; `npm test` exit 0 (20 tests, 19 pass, 1 skipped,
  0 fail) with `TMPDIR` inside lane artefacts.
- Live state at 06:05Z unchanged: ops `origin/main` `7fa016846`; `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228 still
  returns `landedSha: sha`; ops tree still unwritable from this lane (`touch` -> Permission denied); paystage `origin/main`
  `b18f48f05`; this lane branch still not on origin (`git ls-remote origin refs/heads/lane/190-recordseal-ops-auto-merge-pushes-to-paystage`
  empty), so `lane-propose` cannot propose it.
- `/work/.wt/automerge-paystage` at 06:00Z is merge commit `2ad250373` ("Merge commit '761efb85c07b' into HEAD"): HEAD
  contains `origin/main` `b18f48f05` (merge-base exit 0) while lane tip `761efb85c` does not (exit 1) — the same failing
  shape the patch fixes.
- **New shared blocker observed:** `node scripts/check-claims.mjs` now exits 1 on paystage `origin/main` `b18f48f05`
  itself (and on this lane worktree): 2 stale measurements, `economics.gas.price.gwei` and `economics.eth.usd`, both
  measured 2026-12-24 against `refresh_days: 7` (7 days ago on 2026-12-31). The 04:41Z `lane-collect` log shows
  `FAIL #190 — check-claims fails after rebasing onto main ( · claims: 2 drift(s)); left for a retry lane`, and the same
  line for #79/#80/#192/#193/#195/#196/#199/#202. So even once this branch is pushed, `lane-collect` will refuse to
  propose #190 (and push-lanes' CI gate will also fail the branch on `check-claims`) until `docs/state/measurements.json`
  is refreshed on main. That refresh is outside this row's files and belongs to a separate/main-fix lane.
- Store at 06:05Z: #77 and #2164 `failed` (attempt 2, ci-failed on check-claims); #78 `closed`; #79/#80/#190 `taken` by
  `session-c9aec041-...` (lease renewed to 07:50Z); this lane's `DSH_SESSION_ID` `session-d2b89948-...` is not registered
  in `loop.sessions`, so `loop-state tick`/`release` are refused (LO001) and only the lease holder can move #190 out of
  `taken`. The live done-when still requires the push identity to apply this patch to `/work/.wt/ops-run`, push this lane
  branch, refresh the stale measurements on main, and run one real auto-merge pass over a proposed paystage row.

## Update 2026-12-31 09:24Z — resumed lane re-verification (attempt 1)

- Patch re-applied cleanly to a fresh clone of ops `origin/main` `7fa016846` (`0027ff449`): `bin/auto-merge.test.mjs`
  45 pass / 0 fail; `bin/option1-gate-fix.test.mjs` 11 pass / 0 fail / 5 skipped (sudo); `bin/push-main.test.mjs` 9 pass /
  0 fail / 1 skipped (sudo); `node bin/check-option1-gate-fix.mjs` PASS; `node --check` both patched libs PASS. Only the
  scratch clone's test `WORKTMP` was pointed inside the lane artefacts dir because the sandbox denies `/work/tmp`; that
  edit is not part of the patch. Paystage `npm run typecheck` exit 0; `npm test` exit 0 (20 tests, 19 pass, 1 skipped,
  0 fail) with `TMPDIR` inside lane artefacts.
- Live state at 09:24Z unchanged: ops `origin/main` `7fa016846`; `/work/.wt/ops-run/bin/lib/auto-merge.mjs` line 228 still
  returns `landedSha: sha`; ops tree still unwritable from this lane (`touch` -> Permission denied); paystage `origin/main`
  `b18f48f05`; this lane branch still not on origin (`git ls-remote origin refs/heads/lane/190-recordseal-ops-auto-merge-pushes-to-paystage`
  empty), so `lane-propose` cannot propose it. `node scripts/check-claims.mjs` still exits 1 on main and this lane with the
  same 2 stale measurements (`economics.gas.price.gwei`, `economics.eth.usd`, measured 2026-12-24 vs `refresh_days: 7`),
  which also blocks auto-merge/#77/#79/#80.
- `/work/.wt/automerge-paystage` is merge commit `848e39e1b` ("Merge commit '761efb85c07b' into HEAD"): HEAD contains
  `origin/main` `b18f48f05` (merge-base exit 0) while the lane tip `761efb85c` does not (exit 1) — the same failing shape.
  `bin/push-lanes.mjs` still slices the sorted local lane refs with `--limit=3`; this branch is at position 618 of 880, so
  the sweep never reaches it.
- Attempted the brief's fallback: `loop-state tick` refuses LO001 (this lane's `DSH_SESSION_ID` `session-4e9eed98-...` is
  unregistered in `loop.sessions`) and `loop-state release` refuses exit 12 (no live lock holder). Row #190 stays `taken`
  under `session-c9aec041-...` (lease 11:13Z); only the push identity can apply the patch to ops, push this branch, refresh
  the stale measurements on main, and run one real auto-merge pass over a proposed paystage row.
