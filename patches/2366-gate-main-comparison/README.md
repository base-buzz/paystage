# #2366 — a gate never needs a second slot for its main comparison (ops patch)

Row #2366 is filed against `paystage` (`loop.items.repo = paystage`), but the gate slot
pool, `gatePush`'s main-branch comparison and the push-gate ledger live in
`base-buzz/paystage-ops` (`bin/lib/pre-push-ci.mjs`, `bin/pre-push-ci.test.mjs`,
`bin/check-ci-gate-cap.mjs`, `bin/check-ci-gate-cache.mjs`). A paystage lane cannot write
`/work/.wt/ops-run`, so this patch is the durable delivery (same convention as
`patches/198-file-leases/`, `patches/199-loop-throughput-timer/` and
`patches/202-host-capacity/`).

## Provenance

| Fact | Value |
|---|---|
| Row | #2366 — A gate holds a slot while its main comparison waits for a slot: 3 gates deadlock each other and every push times out after 300s |
| Row source | `public.backlog_rows#2366`; measured 2027-01-01 22:12 NZDT: three pushes each printed `Preparing worktree (detached HEAD ...)` then `ci-gate: waiting for a gate slot (3 in use, cap 3) — queued, not refused`; ledger records `the main gate queued for a slot ... — a main-fix comparison cannot be made, so there is no exemption` |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | ops `origin/main` `f75abaac513c0f0bb3ca85a7b230a10d5ae99fe7` (2027-01-02, includes #2373 push-speed) |
| Re-verified against | ops `origin/main` `8a08ea7915fed7290c61f9748922555b6453d85d` (2027-01-02): `verify.mjs` applies cleanly, 57 pass / 0 fail |
| Patch | `patches/2366-gate-main-comparison/gate-main-comparison.patch` (`git format-patch` mbox, one commit `a1b38203a`) |
| Built in | scratch clone `/work/.wt/paystage-2366/tmp/ops-2366-rb` |
| Lane branch | `lane/2366-a-gate-holds-a-slot-while-its-main-compariso` (paystage) |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/2366-gate-main-comparison origin/main
git am /work/.wt/paystage-2366/patches/2366-gate-main-comparison/gate-main-comparison.patch
CI_GATE_ROOT=/work/tmp/ops-2366-gate TMPDIR=/work/tmp node --test bin/pre-push-ci.test.mjs
CI_GATE_ROOT=/work/tmp/ops-2366-gate TMPDIR=/work/tmp node --test bin/push-speed.test.mjs
node bin/check-pre-push-check-set.mjs
node bin/check-push-gate-ledger.mjs
node bin/check-ci-gate-cap.mjs
node bin/check-ci-gate-cache.mjs
node bin/check-push-speed.mjs
```

One-command verification from the paystage worktree (clones the local ops repo, applies the
patch at its `origin/main`, runs the five test files and seven guards):

```sh
node patches/2366-gate-main-comparison/verify.mjs
```

## What it fixes

1. **The main comparison runs without a slot.** `gatePush` called `gate({ sha: mainSha })`
   after a lane failure; that call acquired a second slot from the shared pool. With cap 3
   held by three outer gates (each running deterministic checks that themselves re-enter the
   gate, e.g. `check-pre-push-check-set` running `pre-push-ci.test.mjs`), no inner call could
   proceed and every push timed out after 300s. The main comparison and the merged main-fix
   gate now pass `noSlot: true`, so they never ask the pool for a second slot.
2. **A nested gate reuses the outer gate's slot.** `prePushCiGateInProcess` marks the check
   processes it runs with `PAYSTAGE_GATE_NESTED=1`. Any gate invoked from inside that check
   phase (`prePushCiGate`) runs without acquiring another slot, so a gate run cannot deadlock
   against its own checks. Tests that deliberately exercise the slot pool pass
   `noSlot: false` (`check-ci-gate-cap.mjs`, `check-ci-gate-cache.mjs`, the saturated-gate
   fixture in `pre-push-ci.test.mjs`).
3. **A queued main comparison is a non-verdict, never a ledger failure.** If a main
   comparison still reports `queued: true` (e.g. an injected gate), `gatePush` returns
   `{ ok:false, queued:true, fault:"queued", failed:[] }` instead of `fault:"lane"` with
   `pre-push CI failed: ... the main gate queued for a slot ...`. Every caller takes the
   existing queue path (`push-lanes`, `lane-collect`, `push-main`, `auto-merge`), so the
   ledger no longer records that phrase as a gate failure.

## Verification run in this lane (scratch ops clone at `f75abaac5`; re-verified on `95faebd08`, `49b5b97a0`, `acf0a655d`, `dcc519ed`, `9c85eb98`, `2e8e11be` and `8a08ea79`)

```sh
node --test bin/pre-push-ci.test.mjs             # 35 tests, 35 pass, 0 fail
node --test bin/check-push-gate-ledger.test.mjs  # 7 pass
node --test bin/push-lanes.test.mjs              # 4 pass
node --test bin/lib/ci-gate.test.mjs             # 4 pass
node --test bin/push-speed.test.mjs              # 7 pass
node bin/check-pre-push-check-set.mjs            # PASS
node bin/check-push-gate-ledger.mjs              # PASS
node bin/check-ci-gate-cap.mjs                   # PASS
node bin/check-ci-gate-cache.mjs                 # PASS
node bin/check-option1-gate-fix.mjs              # PASS
node bin/check-prepush-pass.mjs                  # PASS
node bin/check-push-speed.mjs                    # PASS
node patches/2366-gate-main-comparison/verify.mjs  # exit 0: 57 pass, 0 fail
```

`bin/push-main.test.mjs` was also attempted: 5 pass, 1 sudo-skip, and 7 fail in the lane
sandbox only because its scratch helper hardcodes `/work/tmp` (EACCES), not because of this
patch; the queue path it exercises is covered by `check-push-gate-ledger.test.mjs` and the
`pre-push-ci.test.mjs` queue fixtures above.

The cap-1 fixture in `bin/pre-push-ci.test.mjs` holds the only slot with a live pid and runs
`gatePush` with a real `prePushCiGate` main comparison; it finishes in ~208ms instead of
queueing for 300s. A second cap-1 fixture runs an outer gate whose deterministic check
invokes a nested gate and proves the nested gate returns `noSlot: true` without deadlock.
