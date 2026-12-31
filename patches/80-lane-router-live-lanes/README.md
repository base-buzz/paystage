# #80 — lane router counts live lanes, not taken leases (ops patch)

This is the #80 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-80`, while every file the row names (`bin/lane-start.mjs`, `bin/lib/model-router.mjs`,
`bin/lane-spawn.mjs`) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`, so
the patch is the durable delivery (same convention as `patches/78-lane-propose-runtime-files/` and
`patches/77-release-taken-lease-on-exit/`).

## Provenance

| Fact | Value |
|---|---|
| Row source | `public.backlog_rows#80` ("activeRouteAccounts counts taken rows with unexpired leases, so stale leases read as holiday capacity full (active 10 when only 5 lanes lived) — count live lanes instead") |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | ops `origin/main` `7fa0168462ed789d9a3326ddb4bfb1b9919a45a5` (2026-12-30) |
| Patch | `patches/80-lane-router-live-lanes/lane-router-live-lanes.patch` (`git format-patch` mbox, one commit) |
| Built in | a scratch clone under the lane's ignored `.tmp/ops-80` |
| Lane worktree | `/work/.wt/paystage-80`, branch `lane/80-recordseal-lane-router-activerouteaccounts-c` (paystage) |
| Row state | `taken` by `session-c9aec041-ea20-46e8-b46e-49b958ec7fca`; this lane is `session-18d4f65e-d9bd-400c-8601-ea9be66c3d9c`, so it can deliver but not relabel the row |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/80-lane-router-live-lanes origin/main
git am /work/.wt/paystage-80/patches/80-lane-router-live-lanes/lane-router-live-lanes.patch
node bin/check-lane-pool.mjs
TMPDIR=/tmp node --test bin/lib/model-router.test.mjs bin/model-router-pool.test.mjs bin/lane-start.test.mjs
```

The row is stored as `repo = paystage`, so the dispatcher created a paystage worktree; the fix belongs
in `base-buzz/paystage-ops`. Relabel row #80 to `repo = ops` in the store and propose the ops commit
against #80.

## What it fixes

`bin/lane-start.mjs` `activeRouteAccounts()` counted route concurrency as `loop.items` rows with
`state = 'taken'` and an unexpired lease, joined to the latest `lane_spawn` `route_account`. A lane
that finished but has not been collected yet (or a dead lane whose lease has not expired) keeps its
row `taken` with a live lease, so the holiday route read 10 active lanes against its 8-concurrent cap
when only 5 lanes were actually alive; `chooseRoute()` then saw the route at capacity and spilled
every new lane to `account-3`.

The patch:

- extracts the store read for taken rows (latest started event's `pid`/`worktree` plus latest
  `lane_spawn` `route_account`) in `bin/lib/lane-pool.mjs` so `livePoolFromStore()` and the new
  `liveRouteAccountsFromStore()` use the same query and the same #2024 `buildLaneOccupancy` /
  `buildRowAlive` liveness rule (`lane-spawn`'s `liveLeases` rule: live pid or advancing lane-run
  occupies; expired lease or final lane-run past the 5-minute grace window is a free slot);
- changes `activeRouteAccounts()` in `bin/lane-start.mjs` to call `liveRouteAccountsFromStore(db)`
  instead of the taken-lease `count(*)` query, keeping the "unreadable = caps not enforced this run"
  fallback (`null`);
- extends `bin/check-lane-pool.mjs` with the #80 fixture (10 taken / 5 live holiday rows → active 5,
  `chooseRoute` keeps `runcomputer-holiday` under the 8-concurrent cap, 8 live still spills to
  `account-3`) and a static guard that `lane-start.mjs` counts through `liveRouteAccountsFromStore`
  and no longer has the `lease_expires_at > now()` count.

`bin/lib/model-router.mjs` `chooseRoute()` and `bin/lane-spawn.mjs` `liveLeases()` needed no code
change: `chooseRoute()` already consumes `activeByAccount`, and `lane-spawn` already counts through
`livePoolFromStore`; the bug was the lease-based input `activeRouteAccounts()` fed it.

## Verification

In the scratch clone of ops `origin/main` `7fa016846` with the patch committed
(`.tmp/ops-80`), and a clean base clone (`.tmp/ops-80-base`):

- `node bin/check-lane-pool.mjs` — exit 0, prints
  `lane-pool: ok — 78 taken / 2 alive / cap 100 admits 98, final+grace frees a slot, expired leases do not occupy, and both admission paths use the shared pool`;
- `node bin/check-lane-quota-cooling.mjs` — exit 0;
- `node bin/check-row-complexity-routing.mjs` — exit 0;
- `node --check bin/lane-start.mjs bin/lib/lane-pool.mjs bin/check-lane-pool.mjs` — clean;
- `git -C /work/.wt/ops-run apply --check <patch>` — clean;
- `node --test bin/lib/model-router.test.mjs` — 9 pass, 6 fail (same failures as untouched base: the
  tests still expect the pre-holiday `runcomputer-subq` primary route while the committed config names
  the holiday route);
- `node --test bin/model-router-pool.test.mjs` — 3 pass, 3 fail (same failures on untouched base,
  same stale expectations);
- `node --test bin/lane-start.test.mjs` — 17 pass, 4 fail on patched vs 16 pass, 5 fail on untouched
  base, failing the same four pre-existing tests (reclaim summary, preflight refusal relay, dry-run
  no-event, route overlays/handoff). The base clone's extra failure count is the pre-existing
  route-config mismatch, not a new failure;
- `git diff --check HEAD~1..HEAD` — clean.
