# #198 — release a row's file leases on lane exit / collect / kill, and filter the active list (ops patch)

This is the #198 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-198`, while every file the row names (`bin/lane-spawn.mjs`,
`bin/lib/file-scope.mjs`, `bin/lib/lane-lease.mjs`, `bin/lane-collect.mjs`) lives in the ops repo.
This lane cannot write `/work/.wt/ops-run`, so the patch is the durable delivery (same convention as
`patches/77-release-taken-lease-on-exit/`, `patches/78-lane-propose-runtime-files/` and
`patches/196-master-plan-freshness/`).

## Provenance

| Fact | Value |
|---|---|
| Row | #198 — `RecordSeal loop: file leases — release a row's file leases when the lane exits, is collected or is killed, and make the conflict check ignore expired leases and queued rows that hold no lease (picker refuses #2200/#2308 as 'touched by' queued #192/#193)` |
| Row source | `public.backlog_rows#198`; `loop.items.repo = paystage` (target repo is `base-buzz/paystage-ops`) |
| Patch base | ops `origin/main` `12ee49815` (2026-12-31) |
| Patch | `patches/198-file-leases/file-leases-release.patch` (`git format-patch` mbox, one commit `a82037a7f`) |
| Built in | scratch clone `/work/.wt/paystage-198/tmp/ops-198` |
| Lane branch | `lane/198-recordseal-loop-file-leases-release-a-row-s` (paystage) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/198-file-leases origin/main
git am /work/.wt/paystage-198/patches/198-file-leases/file-leases-release.patch
TMPDIR=/work/tmp node --test bin/file-scope.test.mjs bin/lib/lane-lease.test.mjs \
  bin/lane-collect.test.mjs bin/lane-collect-final.test.mjs \
  bin/lane-spawn-declared-files.test.mjs bin/check-file-leases.test.mjs
node bin/check-lane-spawn-schema.mjs && node bin/check-lane-pool.mjs
```

Then relabel row #198 to `repo = ops` in the store and propose the ops commit against #198; a lane
cannot relabel its own row.

**Overlap note:** the pending `patches/77-release-taken-lease-on-exit/` patch also edits
`bin/lib/lane-lease.mjs` and `bin/lane-collect.mjs`. This patch is based on current ops
`origin/main` `12ee49815`, where #77 is not applied, and was built and tested there. If #77 lands
first, the two hunks in `watchLease` and `lane-collect` need a context rebase.

## What it fixes

1. **The active list leaks queued rows and expired leases (#2200/#2308 refused as "touched by"
   #192/#193).** `lane-spawn.mjs` used to read
   `loop.file_leases where lease_expires_at > now()` with no join to `loop.items`, so a queued row
   that had no row lease but still carried a leftover `file_leases` row read as an active lane and
   refused queued candidates on the same path. The fallback also counted any `file_leases` row,
   expired or not, in its `not exists` clause, which could hide a taken row whose row lease was live.
   `activeLaneFiles()` in `bin/lib/file-scope.mjs` is now the one rule:
   - a `file_leases` row is live only when its own `lease_expires_at > now` **and** its owning item
     is `taken`/`proposed` with a live-or-unknown row lease;
   - a queued row holding no lease is ignored even if it has a stale `file_leases` row;
   - a taken/proposed row with no live file lease falls back to its `target_files` once, while its
     row lease is live.
   `lane-spawn.mjs` feeds the raw leases + taken/proposed items through that helper.

2. **A row's `loop.file_leases` rows are deleted when its lane exits, is collected or is killed.**
   - `bin/lib/lane-lease.mjs`: `releaseFileLeases()` deletes a row's file leases (guarded by
     `taken_at` for a collect release, narrowed by `session_id` for a watchdog release, and falling
     back to `loop.release_files` when the connection cannot DELETE the table). `watchLease()` calls
     it when the lane is gone (exit or kill) and **not** on a refused renewal, which means the row
     moved to another holder.
   - `bin/lane-collect.mjs`: releases the row's file leases when the worktree is gone, when the
     lane is gone without a final log, and when a final lane is collected (before the
     `taken -> proposed` transition). The release is guarded by the claim's `taken_at` so a row
     another lane re-took is never cleared here, and the collect summary counts the released file
     leases (`fileLeasesReleased`). The old path left leases on every collected row because the row
     lifecycle trigger does not fire on `proposed`.

**No schema change**: the existing `loop.file_leases` table, trigger and `loop.release_files`
function are used as-is; no DDL is proposed or needed.

## Verification run in this lane (scratch ops clone at `12ee49815`)

```sh
node --test bin/file-scope.test.mjs bin/lib/lane-lease.test.mjs bin/lane-collect.test.mjs \
  bin/lane-collect-final.test.mjs bin/lane-spawn-declared-files.test.mjs bin/check-file-leases.test.mjs
# -> 62 tests, 62 pass, 0 fail (5 new active-list cases, 5 new release cases, 1 source guard)

node --test bin/lane-spawn-plan.test.mjs bin/lane-spawn-declared-files.test.mjs \
  bin/lane-spawn-known-failures.test.mjs bin/lane-spawn-load.test.mjs
# -> 41 tests, 41 pass, 0 fail (includes the activeLaneFiles source check)

node bin/check-lane-spawn-schema.mjs   # exit 0 — 6 loop.items column shapes
node bin/check-lane-pool.mjs           # exit 0 — pool rules unchanged

LOOP_SCHEMA=loop_test_198 LOOP_DB_URL=postgresql://postgres@127.0.0.1:5432/opsloop \
  node test/loop/file-leases.test.mjs
# -> RESULT: every guard fired. (real Postgres, throwaway schema)

# real-Postgres throwaway-schema check of releaseFileLeases with a taken_at guard:
# {"before":2,"released":{"released":true,"n":2},"after":0}  (exit 0)
```
