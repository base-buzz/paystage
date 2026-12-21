# #1701 — lane-collect waits for the final log and RESULT.txt, and returns a failed adopted lease (ops patch)

This is the #1701 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` (the row block has no `· repo: ops`
line, so the filing defaulted to paystage and the dispatcher created `/work/.wt/paystage-1701`). The code
named by the row is all in the ops repo — `bin/lane-collect.mjs`, `bin/lib/lane-state.mjs` and their tests —
and this lane cannot write `/work/.wt/ops-run`. The patch is the durable delivery (same convention as
`docs/patches/1167-backlog-filed-at/` and the earlier #1240/#1257/#1269 ops-patch deliveries).

## Provenance

| Fact | Value |
|---|---|
| Row source | `/work/.wt/ops-run/docs/rows/1701.md` |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | `origin/main` `a8167a5b227727773a468dc2aff89ff2ca746202` |
| Patch | `docs/patches/1701-lane-collect-mid-work/lane-collect-mid-work.patch` (`git format-patch` mbox) |
| Lane branch | `lane/1701-tick-built-lanes-are-collected-mid-work-lane` |
| Row state before delivery | `taken`, labelled `repo=paystage`, no `done when:` line in the row block |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/1701-lane-collect-mid-work origin/main
git am /work/.wt/paystage-1701/patches/1701-lane-collect-mid-work/lane-collect-mid-work.patch
node --test bin/lane-collect-final.test.mjs
```

Then relabel row #1701 to `repo = ops` in the store and propose the ops commit against #1701. The row is
currently mislabelled `paystage`; a lane cannot relabel it.

## What it fixes

The three failures in the row title (incidents #1666 and #1673):

1. **A missing `artefacts/lane-run.jsonl` was treated as final.** `lane-collect` guarded its final-event
   check with `existsSync(laneLog) && !laneLogFinal(...)`, so a tick-built lane with no log yet was collected
   mid-work. `laneCollectVerdict()` in `bin/lib/lane-state.mjs` now makes the decision explicit:
   - absent log + absent `RESULT.txt` → not collectable (a missing log is not a completion statement);
   - present log not ending in `final` → not collectable (the lane is running);
   - present log ending in `final` without `RESULT.txt` → not collectable;
   - absent log + present `RESULT.txt` → collectable (an older/tick-built worktree that reported);
   - present final log + present `RESULT.txt` → collectable.
2. **The lease was adopted before `RESULT.txt` existed.** `lane-collect` now runs the completion verdict and
   `validateResult()` (the same contract `lane-propose` enforces) before pushing or calling `adoptLease()`;
   an absent or invalid RESULT leaves the lease with its holder and counts the row as skipped/failed, never
   adopted.
3. **A failed collector left the adopted lease behind, and reclaim parked the row `needs_triage`.**
   If `lane-propose` still refuses after adoption, `returnAdoptedLease()` restores `taken_by` to the original
   holder and writes a `transition/lease_returned` event, so the next move is the holder's or the reclaimer's
   rather than a collector-held lease expiring into a second failure.

## Verification

Run in a clean extraction of `base-buzz/paystage-ops` `origin/main`
`a8167a5b227727773a468dc2aff89ff2ca746202` with the patch applied by `git am`:

- `git am docs/patches/1701-lane-collect-mid-work/lane-collect-mid-work.patch` — clean, commit created;
- `node --test bin/lane-collect-final.test.mjs` — **4 pass, 0 fail** (the two existing F100 tests plus the
  new #1701 verdict and source-order tests: no adoption before the log/RESULT gate and the RESULT contract);
- `git diff --check HEAD~1..HEAD` — clean;
- `git -C /work/.wt/ops-run apply --check <patch>` — clean against the ops tree at `origin/main`.

## Row-state note

The row is held by the dispatcher session `session-90f8205f-ca4b-40ff-b1da-3aba8b9da762`; this lane is
`session-4334118b-6c90-4c9f-bcc8-f977a1603f1b` and is not registered in `loop.sessions`, so `loop-state
tick` and `loop-state release` refuse LO001. The row therefore stays `taken`; the store label needs
`repo = ops` and the row a release by the holder/reconciler.
