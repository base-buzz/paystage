# #189 — NVIDIA chat models as a capped 1-2 lane overflow fallback (ops patch)

This is the #189 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in
the paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher
created `/work/.wt/paystage-189`, while the code the row names
(`bin/lib/model-router.mjs`, `docs/state/model-router.json`, `docs/state/model-routing-config.json`,
`bin/lane-start.mjs`) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`
(`touch` -> Permission denied). The patch is the durable delivery (same convention as
`patches/1894-per-accept-payee-mode/` and `patches/1701-lane-collect-mid-work/`).

## Provenance

| Fact | Value |
|---|---|
| Row source | `loop.backlog_rows` #189 (operator Dave 2026-12-31 09:18 NZDT via gb; NVIDIA overflow fallback approved) |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | `origin/main` `7fa016846` in a scratch clone of the ops repo (`/tmp/ops-189`); `git am` clean |
| Patch | `patches/189-nvidia-lane-overflow/nvidia-lane-overflow.patch` (`git format-patch` mbox) |
| Row state before delivery | `taken`, labelled `repo=paystage` |
| Live smoke evidence | `./bin/with-secret RC_NVIDIA_DEVELOPER node bin/nvidia-overflow-smoke.mjs --json` on 2026-12-30T21:01:53Z: `z-ai/glm-5.3-flash` 200 (7003ms), `nvidia/nemotron-3-ultra-550b-a55b` 200 (783ms), `qwen/qwen4-35b-a3b` 200 (1777ms); `moonshotai/kimi-k3.1-pro` absent from config/preferences |
| Re-verified | 2026-12-30T22:40Z against ops `origin/main` `7fa016846`: `git am` clean and tree-identical; `node bin/check-nvidia-overflow.mjs` exit 0; `node --test bin/lib/model-router.test.mjs bin/model-router-pool.test.mjs bin/lane-start.test.mjs` 42 pass 0 fail; `node bin/check-lane-quota-cooling.mjs` and `node bin/check-runcomputer-free-only.mjs` exit 0; live smoke 3×200 (`z-ai/glm-5.3-flash` 681ms, `nvidia/nemotron-3-ultra-550b-a55b` 783ms, `qwen/qwen4-35b-a3b` 696ms) with kimi absent |
| Re-verified again | 2026-12-31T16:30Z against ops `origin/main` `be8a8a5c2`: `git am` clean; `node bin/check-nvidia-overflow.mjs` exit 0; `node --test bin/lib/model-router.test.mjs bin/model-router-pool.test.mjs bin/lane-start.test.mjs` 43 pass 0 fail; `node bin/check-lane-quota-cooling.mjs` exit 0. Live smoke at 16:33Z: `nvidia/nemotron-3-ultra-550b-a55b` 200 (912ms), `qwen/qwen4-35b-a3b` 200 (1013ms), `z-ai/glm-5.3-flash` timed out at 25s/90s (no response headers; it answered 200 in ~680ms on 2026-12-30T22:40Z) — an upstream provider hang recorded as ANOMALY, not a router failure |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/189-nvidia-lane-overflow origin/main
git am /work/.wt/paystage-189/patches/189-nvidia-lane-overflow/nvidia-lane-overflow.patch
node --test bin/lib/model-router.test.mjs bin/model-router-pool.test.mjs bin/lane-start.test.mjs
node bin/check-nvidia-overflow.mjs
```

Then relabel row #189 to `repo = ops` and propose the ops commit against #189. A lane cannot
relabel its own row.

## What it wires

The three NVIDIA chat models route as a capped 1-2 lane overflow fallback:

- **Endpoint/key**: `https://integrate.api.nvidia.com/v1` with vault alias `RC_NVIDIA_DEVELOPER`.
- **Order**: `runcomputer-holiday` (primary) -> `account-2` -> `nvidia-glm` (`z-ai/glm-5.3-flash`)
  -> `nvidia-nemotron` (`nvidia/nemotron-3-ultra-550b-a55b`) -> `nvidia-qwen` (`qwen/qwen4-35b-a3b`)
  -> `account-3`. So the overflow sits behind the holiday and ahead of account-3 (and carries the
  lane whenever account-3 is cooling).
- **Cap**: 1 lane per NVIDIA model (`maxConcurrent: 1`), and a shared `capGroups.nvidia-overflow`
  cap of `maxConcurrent: 2` counted across the three accounts in `atRouteCapacity()`.
- **429**: NVIDIA returns no `Retry-After`; `markAccountCooldown()` honours a present
  `retryAfterMs`, otherwise cools 10 minutes then doubles per consecutive 429 up to a 6-hour cap
  (a 402 still keeps the 5-hour default).
- **Exclusion**: `moonshotai/kimi-k3.1-pro` is not configured and `nvidiaRefusal()` refuses it at
  routing and overlay time (it timed out on a live probe 2026-12-30).
- **lane-start**: `RC_NVIDIA_DEVELOPER` is added to `PRIVATE_ENV`, so the spawned lane child never
  inherits it; only `bin/with-secret` injects the one route key.
- **Overlay**: `writeRouteOverlay()` writes the NVIDIA provider block with a retryPolicy that
  includes `RATE_LIMIT`, so a lane-level 429 retries inside the session.

## Verification

The offline route-decision test is `bin/check-nvidia-overflow.mjs` (also the new guard); the live
smoke is `bin/nvidia-overflow-smoke.mjs`.

```sh
node --test bin/lib/model-router.test.mjs bin/model-router-pool.test.mjs bin/lane-start.test.mjs   # 42 pass, 0 fail
node bin/check-nvidia-overflow.mjs           # exit 0
./bin/with-secret RC_NVIDIA_DEVELOPER node bin/nvidia-overflow-smoke.mjs   # exit 0, three 200s
node bin/check-lane-quota-cooling.mjs        # exit 0
node bin/check-runcomputer-free-only.mjs     # exit 0
```
