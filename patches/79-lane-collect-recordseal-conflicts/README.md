# #79 — lane-collect resolves RecordSeal prose conflicts mechanically and names dirty worktrees (ops patch)

This is the #79 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-79`, while every file the row names (`bin/lib/lane-rebase.mjs`,
`bin/lane-collect.mjs`) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`, so
the patch is the durable delivery (same convention as `patches/78-lane-propose-runtime-files/`,
`patches/1701-lane-collect-mid-work/` and the earlier ops-patch deliveries).

## Provenance

| Fact | Value |
|---|---|
| Row source | `public.backlog_rows#79` ("finished RecordSeal lanes rebase cleanly onto origin/main or the conflict is resolved mechanically; the needs-rebase failure count drops to 0 for the RecordSeal rows") |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | ops `origin/main` `7fa0168462ed789d9a3326ddb4bfb1b9919a45a5` (2026-12-30) |
| Patch | `patches/79-lane-collect-recordseal-conflicts/lane-collect-recordseal-conflicts.patch` (`git format-patch` mbox, one commit) |
| Built in | a scratch clone under the lane's ignored `.tmp/ops-79-verify` |
| Lane worktree | `/work/.wt/paystage-79`, branch `lane/79-lane-collect-resolve-the-recurring-recordsea` (paystage) |
| Row state | `taken` by `session-c9aec041-ea20-46e8-b46e-49b958ec7fca`; this lane is an unregistered session, so it can deliver but not tick/release/relabel the row |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/79-recordseal-rebase origin/main
git am /work/.wt/paystage-79/patches/79-lane-collect-recordseal-conflicts/lane-collect-recordseal-conflicts.patch
TMPDIR=/tmp node --test bin/lane-rebase.test.mjs bin/lane-collect.test.mjs bin/lane-collect-final.test.mjs
```

Then relabel row #79 to `repo = ops` in the store and propose the ops commit against #79. The row is
currently mislabelled `paystage`; a lane cannot relabel it.

## What it fixes

The recurring RecordSeal `needs-rebase` events on 2026-12-30 had two causes:

1. **Shared RecordSeal prose conflicts.** Every RecordSeal lane edits
   `apps/recordseal/README.md` (the `Tests run` block) and `apps/recordseal/landing/llms.txt`
   (status/links), so finished lanes conflicted on the same prose (rows 2191, 2173). `lane-rebase`
   now resolves a conflict mechanically when every unmerged path is either:
   - a lane report (`RESULT.txt`, `artefacts/RESULT.txt`) — the lane's copy is kept (`--theirs`);
   - RecordSeal prose/copy under `apps/recordseal/` (`*.md`, `*.txt`, `*.html`) — origin/main's copy
     is kept (`--ours`), because main carries the latest merged copy and a lane's stale prose must
     not overwrite it.
   Code and schema files (`*.js`, `*.mjs`, `*.json`, `*.toml`) are never resolved mechanically: a
   real code conflict beside a prose conflict aborts the whole lane and reports every path, and a
   branch that already merged main still falls back to `--rebase-merges` (#2047) to preserve the
   lane's own recorded code resolutions (row 2172).
2. **Dirty worktrees misreported as unmerged-path conflicts.** A finished lane routinely arrives
   with the legacy root `RESULT.txt` deleted (the report moved to `artefacts/RESULT.txt` in #2033)
   or `PROVENANCE.md` regenerated. `git rebase` then refuses before writing any unmerged path, and
   the old code recorded `origin/main conflict … at unmerged paths unreadable` (7 of the 11
   RecordSeal `needs_rebase` events: rows 2189, 2180, 2191, 2173, 2208, 2165). `lane-rebase` now
   restores only known runtime/report drift (`RESULT.txt`, `artefacts/RESULT.txt`, `PROVENANCE.md`,
   `docs/state/pre-push-ci-local.jsonl`) to HEAD before rebasing — including on a branch that is
   already current with `origin/main`, so a deleted root `RESULT.txt` cannot block `lane-propose`
   either; any other uncommitted path returns `status: "dirty"` with the blocking paths named, and
   `lane-collect` records that as its own reason/event kind instead of a false origin/main
   conflict.

## Verification

Run in a fresh clone of ops `origin/main` `7fa016846` with the patch applied by `git am`
(`.tmp/ops-79`):

- `git am patches/79-lane-collect-recordseal-conflicts/lane-collect-recordseal-conflicts.patch` —
  clean, commit created;
- `TMPDIR=/tmp node --test bin/lane-rebase.test.mjs` — **15 pass, 0 fail** (the 8 existing tests
  plus 7 new #79 tests: classification, RecordSeal README/llms prose resolves to main while lane
  code lands, RecordSeal code conflict still aborts, mixed prose+code is not partially resolved,
  deleted root RESULT.txt restored, current branch with deleted root RESULT.txt restored before
  propose, non-runtime dirt reported as `dirty`);
- `TMPDIR=/tmp node --test bin/lane-collect.test.mjs bin/lane-collect-final.test.mjs` — **21 pass,
  0 fail** (17 + 4; re-verified 2026-12-31 in a fresh clone of ops `7fa016846` with `git am` of this
  exact regenerated patch: all three files together 36 pass, 0 fail);
- `node --check bin/lib/lane-rebase.mjs bin/lane-collect.mjs` — clean;
- real-branch replay against `origin/main` `b18f48f05` using the patched `rebaseOntoMain`
  (re-run 2026-12-31 06:05Z on a checked-out clone of every RecordSeal branch that had a
  `needs_rebase` event in the store):
  - `lane/2173-…` (behind 26) → `rebased`, resolved `apps/recordseal/landing/llms.txt`;
  - `lane/2191-…` (behind 47) → `rebased`, resolved `apps/recordseal/README.md`;
  - `lane/2165-…` (behind 36), `lane/2180-…` (behind 42), `lane/2189-…` (behind 30),
    `lane/2208-…` (behind 30), `lane/2197-…` (behind 16) → `rebased` cleanly (no conflicts);
  - `lane/2172-…` (behind 26) → still a real code conflict on
    `apps/recordseal/api/schema/answer.v1.schema.json` and `apps/recordseal/api/src/index.js`
    (plain and `--rebase-merges`), aborted and left for its queued retry lane;
  - earlier local worktrees `paystage-2173` and `paystage-2191` (with `D RESULT.txt`) both
    `rebased` cleanly.
- `git am` of the patch on a fresh clone of ops `origin/main` `7fa016846` still applies cleanly
  (re-run 2026-12-31 06:00Z), and the three test files are **36 pass, 0 fail**.

## Row-state note

The row is held by the dispatcher session `session-c9aec041-ea20-46e8-b46e-49b958ec7fca`; this lane
session is not registered in `loop.sessions`, so `loop-state tick`/`release` refuse LO001. The row
therefore stays `taken`; the store label needs `repo = ops` and the row a release/propose by the
holder/reconciler.

State at 2026-12-31 06:06Z: the patch is still not applied to `base-buzz/paystage-79`'s ops tree
(`/work/.wt/ops-run` is on `7fa016846`), this branch `lane/79-lane-collect-resolve-the-recurring-recordsea`
is not on origin, and the store still records 6 RecordSeal `needs_rebase` events in the last 24h
(latest 2026-12-30 18:00Z, row #2191 on `apps/recordseal/README.md`). The done-when cannot reach 0
until this patch is applied to ops main; the lane cannot push or write ops from here (rule 14).
