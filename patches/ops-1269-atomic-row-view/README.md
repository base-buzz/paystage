# Ops #1269 — one writer pass for the rendered view and its row files

Row #1269 lives in `base-buzz/paystage-ops`, not in this repository: its source names
`docs/backlog.md`, `docs/rows/<id>.md`, `loop-render` and `check-generated-view`, all of which
are ops-tree files. The lane's claim was created in the paystage worktree because
`loop-enrol.mjs`'s `inferRepo()` matched neither `loop-render` nor `docs/rows/` in the row text,
so the row was enrolled as `paystage`. The lane worktree cannot write the ops repo.

This directory is the verified patch for the ops tree, ready to apply on `origin/main`:

```sh
git -C /work/ops apply /work/.wt/paystage-1269/patches/ops-1269-atomic-row-view/atomic-row-view-write.patch
```

## What it changes

- `bin/lib/backlog-store.mjs`: `applyBacklogText` computes every final row file first, writes the
  row files and layout, verifies each row file's bytes on disk, and only then renders and writes
  `docs/backlog.md` from those final rows. A row-file write that fails or is skipped throws (rolling
  the row files back) and never writes the view. `keepExisting` no longer skips the row file write:
  the row file takes the incoming head line (the strike) while keeping its body.
- `bin/lib/snapshot-sync.mjs`: the mirror sync (the path called after every close/transition) now
  goes through `applyBacklogText` instead of writing `docs/backlog.md` directly, so a close strikes
  the row file and the view in the same writer pass.
- `test/backlog-rows.test.mjs`: pins a merge that closes a row (both files struck in one pass,
  `backlog-render --check` green), a skipped row write refusing the view, and rollback on a failed
  row write.
- `test/snapshot-sync.test.mjs`: pins a close sync striking the view and row file together, and a
  row file that cannot be written refusing the view (`ok:false`).

## Verified in a scratch copy of ops `origin/main` (`6ca57215e`)

```
node --test test/backlog-rows.test.mjs test/snapshot-sync.test.mjs   # 13 pass, 0 fail
node bin/backlog-render.mjs --check                                  # byte-identical, 1094 rows
node --test test/loop/enqueue-done-when.test.mjs                     # 5 pass, 1 skipped (no DB)
```
