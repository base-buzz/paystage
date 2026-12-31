# #202 — RecordSeal host capacity: measure Z440 per-lane RAM/CPU/disk and ci-gate queue (ops patch)

This is the #202 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-202`, while every file the row names (`bin/lane-cap.mjs`, `bin/lib/pre-push-ci.mjs`,
`docs/state/host-capacity.md`) lives only in the ops repo. This lane cannot write `/work/.wt/ops-run`, so
the patch is the durable delivery (same convention as `patches/78-lane-propose-runtime-files/` and earlier
ops-patch deliveries).

## Provenance

| Fact | Value |
|---|---|
| Row source | `public.backlog_rows#202` — measured per-lane RAM, CPU and disk plus ci-gate slot/queue depth on the Z440; a written ceiling for concurrent lanes with the limiting factor named; the cap is set from the measurement |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | ops `origin/main` `7fa0168462ed789d9a3326ddb4bfb1b9919a45a5` (2026-12-30) |
| Patch | `patches/202-host-capacity/host-capacity.patch` (`git format-patch` mbox, one commit `56b97c50b`) |
| Built in | a scratch clone under the lane's ignored `artefacts/ops-202-fresh` (`/work/.wt/paystage-202/artefacts/ops-202-fresh`) |
| Lane worktree | `/work/.wt/paystage-202`, branch `lane/202-recordseal-host-capacity-measure-z440-ram-cp` (paystage) |
| Row state | `taken` by `session-c9aec041-ea20-46e8-b46e-49b958ec7fca`; this lane is the same session, so the row can be relabelled to `repo = ops` and proposed on the ops branch |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/202-host-capacity origin/main
git am /work/.wt/paystage-202/patches/202-host-capacity/host-capacity.patch
```

Then relabel row #202 to `repo = ops` in the store and propose the ops commit against #202. The row is
currently mislabelled `paystage`; the patch is the durable delivery until it is relabelled.

## Measured on the Z440 (2026-12-31 04:58–04:59Z, 60 s whole-tree sample; corroborated by 04:46–04:48Z and 04:53–04:54Z)

Each lane is its `dsh --profile headless` process **plus every descendant** (shell, git, node, local
tests/builds); memory is summed from `smaps_rollup` PSS with RSS also recorded. Steady state is the median
over samples; peak is the max sample with the largest child process named.

| resource | per lane (whole tree) | 100 lanes | ceiling on this host |
|---|---|---|---|
| RAM | steady-state median PSS 0.4–0.9 GB (all-lane avg 0.45–0.71 GB/lane); busy peak 1.0 GB build, 1.5–3.0 GB local test run | 100 GB at 1.0 GB/lane | **45 lanes** (45.5 GB budget ÷ 1.0 GB/lane) |
| Disk | p95 lane worktree 2.3 GB (60 of 532 sampled); /work 211.6 GB free, 25% reserve → 158.7 GB budget | 230 GB | 68 lanes |
| CPU | 0.5 core/lane budget; all live lanes together 137–278% of one core (0.14–0.68 core/lane avg); a busy test/build lane peaks at 1.2–5.9 cores | 50 cores | 72 lanes at 0.5/lane (≈18 if every lane ran tests at the 2-core busy peak) |
| ci-gate | 3 slots (measured-memory cap, 3.55 GB peak reference); 1–3 held, 0 waiters / queue depth 0–1 at sample; a single gate worktree peaked at 4.9 GB PSS / 9.1 cores (build/test) | 3 concurrent gate runs | throughput/queue limit, not a lane-count limit; the gate worktree is the largest single memory/CPU spike |
| Load | 1m 13.0–17.3 (avg 15.0) on 36 cores (ceiling 36) | — | headroom |

**Ceiling: 45 concurrent lanes, memory-bound.**

100 concurrent lanes is not realistic on the current 60.7 GB Z440. Memory allows 45 (45.5 GB lane budget
after a 25% reserve ÷ 1.0 GB/lane); 100 lanes would need 100 GB against that 45.5 GB budget. The second
limit is disk (68 lanes at the current 2.3 GB p95 worktree and 25% reserve; 100 lanes would need ~230 GB),
then CPU (72 lanes at 0.5 core/lane; 36 at 1.0 core/lane; if every lane ran local tests/builds at the
measured busy peak the CPU term would bind around 18 lanes). The per-lane 1.0 GB budget covers steady-state
agents and common busy states; the 25% reserve absorbs transient per-lane peaks (one lane's local test tree
peaked at 3.0 GB in the final sample), so 45 is a ceiling for a normal mix, not 45 simultaneous full builds.

**Lanes or the ci-gate?** The shared ci-gate is the largest *single* spike: one gate worktree (a `next
build`/test run) peaked at 4.9 GB PSS and 9.1 cores, larger than the largest lane tree (3.0 GB / 5.9 cores)
and briefly larger than the sum of all live lanes (gate 5.2 GB max vs lanes 5.1 GB max). Across the 60 s
sample the 4.1 average live lanes still held more average memory/CPU than the 1 gate worktree present
(lanes 2.9 GB avg PSS / 278% CPU vs gate 1.2 GB / 234%; gate = 29% of PSS, 46% of CPU). So the gate's
3-slot cap limits concurrent gate spikes (up to 3 such worktrees, which is why the earlier gate peak
reference is 3.55 GB), while the lanes' aggregate steady state and the 45-lane memory budget set the lane
count ceiling. 100 lanes would queue on the 3-slot gate rather than fail on memory alone.

The cap was changed from the operator's 0.455 GB/lane target (which derived 100 from idle-only RSS) to the
measured 1.0 GB/lane whole-tree budget, so the derived cap is 45 rather than a hard-coded 100.

## What it changes

- `bin/lib/lane-cap.mjs`: `MEM_PER_LANE_BYTES` default 0.455 → 1.0 GB/lane from the measurement; adds
  `disk_budget_bytes = worktree_free − 25% reserve` over the p95 worktree size and
  `cpu_cores ÷ cpu_per_lane_cores` (0.5) to the derived cap; validates and re-derives all four terms
  (`tmpfs`, `disk`, `cpu`, `memory`) from the recorded arithmetic; keeps schema `lane-cap/v2`.
- `bin/lane-cap.mjs`: `--capacity` samples each live headless lane's whole process tree (RSS + PSS,
  steady-state median and peak, peak driver process) and each ci-gate worktree tree, plus gate slot/queue
  depth, host load/memory and gate-vs-lane correlation, and writes `docs/state/host-capacity.md`;
  `--write` records the new arithmetic.
- `bin/lib/ci-gate.mjs` + `bin/lib/pre-push-ci.mjs`: waiter markers and `readGateQueue()` expose the
  ci-gate slot/queue depth; a gate slot carries `waitedMs` and the queue reading.
- `docs/state/lane-cap.json`: regenerated by `node bin/lane-cap.mjs --write` — cap 45, memory-bound
  (disk 68, cpu 72, memory 45).
- `docs/state/host-capacity.md`: the measured report (host, per-lane whole tree steady/peak, gate driver
  comparison, gate per-worktree table, ceiling).
- `bin/lib/lane-cap.test.mjs`: derivation/validation fixtures (memory/disk/cpu/tmpfs binding, tamper refusal).

## Verification

In the scratch clone of ops `origin/main` `7fa016846` with the patch applied (`artefacts/ops-202-fresh`,
commit `56b97c50b`):

- `node --test bin/lib/lane-cap.test.mjs bin/lane-spawn-load.test.mjs bin/lib/alive-lanes.test.mjs` — **21 pass, 0 fail**;
- `node bin/check-ci-gate-cap.mjs` — PASS (cap 3/3 on this host, 3.55 GB measured peak; 3 concurrent completed, 4-run max 3);
- `OPS_ROOT=… LOOP_DB_URL=… node bin/check-lane-cap.mjs` — exit 0 (45 memory-bound, 6 live lanes, disk 68, cpu 72);
- `node bin/check-queue-health.mjs` — ok;
- `node bin/check-ci-gate-cache.mjs` — PASS;
- `node bin/check-lane-alive.mjs` — PASS;
- `node bin/check-lane-pool.mjs` — ok;
- `node bin/check-loop-api-claims.mjs` — ok;
- `node bin/lane-cap.mjs --capacity --write --json --samples 30 --interval-ms 2000` — regenerated `docs/state/host-capacity.md` and printed the JSON sample (30 samples, 60 s).

### Re-verified against ops main `d95b6e776` (2026-12-31 10:17–10:19Z)

`git am patches/202-host-capacity/host-capacity.patch` applied cleanly to a fresh export of ops `origin/main`
`d95b6e7768bcfc58a51e393f4aedbc16011351c3` (2026-12-31), and all checks were re-run in that tree:
`node --test bin/lib/lane-cap.test.mjs bin/lane-spawn-load.test.mjs bin/lib/alive-lanes.test.mjs` — 24 pass, 0 fail
(TMPDIR set to a writable scratch dir); `node bin/check-lane-cap.mjs` — exit 0, `lane-cap: 45 (memory-bound) … disk 68,
cpu 72, memory 45`; `node bin/check-ci-gate-cap.mjs` — PASS; `check-queue-health`, `check-ci-gate-cache`,
`check-lane-alive`, `check-lane-pool` and `check-loop-api-claims` — all ok. The unpatched ops main still reports
`cap 100` at 0.455 GB/lane, so the patch is still required to set the measured cap.
