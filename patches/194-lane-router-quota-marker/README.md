# #194 — never re-arm the holiday 10m cooldown from one old lane 429; single-writer router state (ops patch)

This is the #194 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-194`, while the code the row names (`bin/lib/model-router.mjs`,
`bin/lane-start.mjs`) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`, so the
patch is the durable delivery (same convention as `patches/80-lane-router-live-lanes/` and
`patches/198-file-leases/`).

## Provenance

| Fact | Value |
|---|---|
| Row source | `public.backlog_rows#194` (and `loop.items#194`: `repo = paystage`, target files `bin/lib/model-router.mjs`, `bin/lane-start.mjs`) |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | ops `origin/main` `cf1c6bd9b` (2027-01-01, Nexus `auto` lane primary; patch also applies to `410112673`; originally built on `b8ca9a3c8` 2026-12-31) |
| Patch | `patches/194-lane-router-quota-marker/lane-router-quota-marker.patch` (`git format-patch` mbox, one commit `53de3c120`) |
| Built in | scratch clone `/work/.wt/paystage-194/artefacts/tmp/ops-194-rebase` |
| Lane worktree | `/work/.wt/paystage-194`, branch `lane/194-recordseal-lane-router-the-holiday-10m-coold` (paystage) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/194-lane-router-quota-marker origin/main
git am /work/.wt/paystage-194/patches/194-lane-router-quota-marker/lane-router-quota-marker.patch
node patches/194-lane-router-quota-marker/verify.mjs   # or the commands below from the ops checkout
node bin/check-lane-quota-cooling.mjs
node bin/check-lane-pool.mjs
node bin/check-row-complexity-routing.mjs
node --test bin/lib/lane-quota-cooling.test.mjs bin/lib/model-router.test.mjs bin/lane-start.test.mjs
```

The row is stored as `repo = paystage`, so the dispatcher created a paystage worktree; the fix belongs
in `base-buzz/paystage-ops`. Relabel row #194 to `repo = ops` in the store and propose the ops commit
against #194.

## What it fixes

The holiday route (`runcomputer-holiday`) has a 10m cooldown after a 429. Its `lastQuotaEventId`
stayed at the old lane #2207 event (36413), so every dispatch after the cooldown expired or was
cleared re-cooled the holiday from the same old `lane-run.jsonl` 429 even though no new #2207 run
existed and the holiday had free capacity. Parallel `lane-start` runs also read-modified-wrote the
whole `docs/state/model-router-state.json` without a lock, so a stale copy could overwrite a newer
marker.

- `bin/lib/model-router.mjs`
  - `coolQuotaLaneRuns` records the processed-event marker both on the account
    (`lastQuotaEventId`) and in a top-level `quotaEvents` map keyed by the endpoint pair
    (`key_env@base_url`). The marker survives cooldown expiry and clearing/deleting the account
    cooldown; an event older than the last recorded cooldown end is also ignored when markers were
    cleared. The same old lane event therefore never re-arms the holiday cooldown.
  - `saveState` is a single writer: it takes a process lock on `<state>.lock`, re-reads the file,
    merges with the on-disk copy via `mergeRouterStates`, and writes atomically. A stale copy cannot
    move `lastQuotaEventId` or the pair marker backwards, cannot replace a newer cooldown with an
    older/no-marker cooldown, and cannot delete an account created while it was loaded. Lock timeouts
    and stale locks (30s) are bounded.
  - `loadState(path)` reads the shared state so callers can refresh before routing.
- `bin/lane-start.mjs`
  - reloads the shared state before cooling and before `chooseRoute`, keeps the merged state returned
    by `saveState`, and routes from `routerState` rather than the initial stale `r.state`. Parallel
    lane-start runs therefore see the newest marker, and below the holiday cap `chooseRoute` keeps
    selecting the holiday route (refilling the pool to the cap) until the configured concurrency cap.
  - the rebase onto current ops main keeps the Nexus-era provider-failure fallback (406/5xx no
    longer recorded as a rate-limit row; only 402/429/401/404 do) alongside the merged state write.
- `bin/lib/lane-quota-cooling.test.mjs` — five new #194 tests: expired 429 does not re-arm and the
  route refills to the cap; clearing the account cooldown does not re-arm; a stale `saveState` copy
  cannot move marker/cooldown backwards; parallel `saveState` writers serialize; and two consecutive
  `lane-start` dispatches after expiry both route holiday with no new 429. The `lane-start` deps stub
  `skipRateLimit: true` and `getLimits: async () => []` so the tests do not depend on the live
  `loop.lane_rate_limits` table (a real 429 cooldown there made the test fail under `LOOP_DB_URL`).
  The tests cool the Nexus `auto` primary (ops main since 2027-01-01) so the holiday route they are
  about is the one `chooseRoute` falls through to; the live routing order is left unchanged.

## Verification

In the scratch clone of ops `origin/main` `410112673` with the patch committed:

- `node --test bin/lib/lane-quota-cooling.test.mjs bin/lib/model-router.test.mjs bin/lane-start.test.mjs`
  — 59 tests, 58 pass, 1 fail, the only failure being the pre-existing `live config:` assertion
  below. With `--test-skip-pattern='^live config:'`: 58 tests, 58 pass, 0 fail.
- `node bin/check-lane-quota-cooling.mjs` — exit 0.
- `node bin/check-lane-pool.mjs` — exit 0.
- `node bin/check-row-complexity-routing.mjs` — exit 0.
- `node patches/194-lane-router-quota-marker/verify.mjs` — clones current ops main, applies
  cleanly, runs the three guards and the router/lane-start tests with `LOOP_DB_URL` removed from
  the test child env so the result does not depend on live rate-limit rows.

Re-verified on 2027-01-01 against ops `origin/main` `a2d12cfdc` and again after main moved to
`410112673` (the Nexus `auto` primary commits `9a902fb15` / `2022b30bd` touched the same
`bin/lane-start.mjs` probe block): the one conflict at the probe log line was resolved keeping
both the provider-failure wording and the #194 `routerState = saveState(...)` assignment, and the
five #194 tests now cool the Nexus primary so they still exercise the holiday route. Re-verified
again on 2027-01-01 against `origin/main` `cf1c6bd9b` (the only change since `410112673` is
`docs/state/host-queue.md`): patch applies cleanly, 3 guards exit 0, 58 tests pass / 0 fail.

One pre-existing test is skipped by name (`^live config:` in `bin/lib/model-router.test.mjs`):
ops `origin/main` enables the `subq-savant` free-pool entry without updating that assertion
(`freePool.filter((e) => e.provider === "runcomputer").length` expects 0), so it already fails on a
clean ops `origin/main` checkout with or without this patch. The skip is only for that unrelated
test; every #194 and router/lane-start regression test runs.

## Merge-risk note

`bin/lib/model-router.mjs` and `bin/lane-start.mjs` are the hot ops dispatcher/router files;
the patch is based on ops `origin/main` `cf1c6bd9b` (2027-01-01). It does not touch the live
`docs/state/model-router*.json` files or the separate `runcomputer-holiday` maxConcurrent
lowering note.
