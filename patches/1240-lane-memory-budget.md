# #1240 — Price a lane by its row kind (ops patch)

This is the #1240 implementation for `base-buzz/paystage-ops`, carried as a patch in the
paystage tree because the row is stored in `loop.items` with `repo = paystage` (`kind =
product`). The dispatcher therefore created `/work/.wt/paystage-1240`, a paystage worktree,
while the done-when names `bin/lane-spawn.mjs`, `bin/lib/lane-cap.mjs` and the 2.2 GB
measurement from #1234 — all ops files. This lane cannot write `/work/ops` or
`/work/.wt/ops-run`, so the patch is the durable delivery (same convention as
`patches/1038-wallet-web-service.patch`).

## Provenance

| Fact | Value |
|---|---|
| Row source | `/work/.wt/ops-run/docs/rows/1240.md` |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | `origin/main` `d403f9a430e60e4d757515216b4d5babd345208d` |
| Patch | `patches/1240-lane-memory-budget.patch` (`git format-patch` mbox) |
| Verification clone | `/tmp/ops-1240-check` (ephemeral; patch applied with `git am`) |
| Paystage lane branch | `lane/1240-price-a-lane-by-what-it-actually-uses-so-the` |

## Apply

```sh
cd /work/ops
git checkout -b lane/1240-memory-budget origin/main
git am /work/.wt/paystage-1240/patches/1240-lane-memory-budget.patch
```

Or in a fresh ops worktree:

```sh
git -C /work/ops worktree add /work/.wt/ops-1240 -b lane/1240-memory-budget origin/main
git -C /work/.wt/ops-1240 am /work/.wt/paystage-1240/patches/1240-lane-memory-budget.patch
```

Then propose the ops commit against row #1240 after relabelling the row to `repo = ops` in
the store (the row is currently mislabelled `paystage`).

## What it does

- Adds per-kind lane memory budgets in `bin/lib/lane-cap.mjs`:
  - `build` / `product` → **2.2 GB** (the measurement from #1234, taken 2026-12-14);
  - `ops` / `docs` / `loop_fix` → **0.3 GB** (measured 2026-12-14: 20 running headless
    lanes held 4.66 GB total, 239 MB each);
  - unknown kind → conservative **2.2 GB** build budget.
  The measured figure and the day it was taken are in the comment beside the constants
  (`OPS_LANE_BUDGET_BYTES`, `BUILD_LANE_BUDGET_BYTES`).
- `lane-spawn` reads `i.kind` in its candidate query, prices each planned row through
  `laneBudgetBytes`, uses the planned rows' budgets for `preflight` and the derived cap,
  and logs the budget with the row it applied to:
  `lane-spawn: #<row> kind=<kind> — memory budget <n> GB/lane`.
- `preflight` returns `memory: { total_bytes, rows, summary }` and names each kind's
  budget in a refusal (`memory: 8.0 GB available, 20 lanes need 44.0 GB (build × 20 at
  2.2 GB/lane)`). The `lane_spawn` event carries `row_kind` and `memory_budget_bytes`.
- Updates `bin/lane-cap.mjs`, `bin/loop-consume.mjs` and `docs/runbooks/lane-dispatch.md`
  so the old 1.5 GB constant is no longer quoted as the rule.

## Verification (scratch clone, patch applied with `git am`)

- `node --test bin/lane-spawn-load.test.mjs` — **15 pass, 0 fail**, including:
  - 20 ops lanes admitted on 8 GB free (20 × 0.3 GB = 6 GB);
  - 20 build lanes refused on 8 GB free (20 × 2.2 GB = 44 GB);
  - unknown kind priced conservatively at 2.2 GB.
- `node --test bin/lane-spawn-load.test.mjs bin/lane-start.test.mjs bin/lane-propose.test.mjs bin/lib/mem-cap.test.mjs`
  — **52 pass, 0 fail**.
- `git diff --check` clean.

## Row-state note

The row remains `taken` by `session-28aac3ad-ab10-46cc-be8d-d5236fffb0a8` (the dispatcher),
while this lane process is `session-11976b52-b025-4dd7-8605-49e340f8901d`, so
`loop-state release` and `lane-propose` cannot move the row out of `taken`. The store
label needs `repo = ops` before the next dispatch; the reconciler releases the lease on
its own schedule.
