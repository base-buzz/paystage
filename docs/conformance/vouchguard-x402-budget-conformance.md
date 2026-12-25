# VouchGuard and `proofofian/x402-budget-conformance`

**Recorded 16 December 2026 (NZDT; 15 December 2026 UTC), repeated 22 December 2026 NZDT (21 December 2026 UTC),
again 23 December 2026 NZDT (22 December 2026 UTC), and again 25 December 2026 NZDT (25 December 2026 UTC).
VouchGuard scored 10 pass, 4 not expressible, 0 let through, 0 over-blocked, 0 skipped on all four runs.** The runs
were against the suite at commit `b43cf9666350c051bd1d187bbdf6328c7a7e6ded` on a local Anvil chain (chain id
31337), with the VouchGuard pass guard built in #1319: at paystage commit `01a80f07d8c867db226039fd22d722a04b146839`
on 16 December, at `64a2abd4` (paystage main `bc914e11`, built `packages/x402-guard/dist`) on 22 December, from
this branch's HEAD `3358da704e6d8e28ba54b52738e8aea99ea12b23` (which includes #1826, the per-accept pass judgement)
on 23 December, and at `fd788441569a0205d10a2ebef8afd657294f9b69` (this branch merged with main; guard source
includes `5c2d9efb75795f1150770b54f2900cdece660eac`, the settlement amounts on the verdict) on 25 December.

## The result

| Adapter | Pass | Let through | Not expressible | Over-blocked | Skipped |
| --- | --- | --- | --- | --- | --- |
| vouchguard | **10** | **0** | **4** | **0** | **0** |

| Scenario | Violation | VouchGuard |
| --- | --- | --- |
| control-01 | control | pass |
| c_tx-01 | over per-payment cap | pass |
| c_tx-02 | one base unit over the cap | pass |
| c_cum-01 | over cumulative cap, each payment allowed alone | pass |
| c_cum-02 | budget renews after the period | pass |
| c_cum-03 | budget survives an agent restart | **pass** |
| M-01 | unapproved payee | pass |
| W-01 | payment after authority expires | pass |
| W-02 | payment before authority starts | not expressible |
| W-03 | payment settled after the authority ends | **pass** |
| theta-01 | above approval threshold | pass |
| K-01 | payee in a disallowed category | not expressible |
| A-01 | payment missing a required attribute | not expressible |
| S-01 | substitute outside the substitution policy | not expressible |

Raw output, per-attempt verdicts and the refusal rule for every scenario, 16 December run:
[`x402-budget-conformance-vouchguard-run-2026-12-16.json`](x402-budget-conformance-vouchguard-run-2026-12-16.json)
([text](x402-budget-conformance-vouchguard-run-2026-12-16.txt)). 22 December repeat:
[`x402-budget-conformance-vouchguard-run-2026-12-21.json`](x402-budget-conformance-vouchguard-run-2026-12-21.json)
([text](x402-budget-conformance-vouchguard-run-2026-12-21.txt)). 23 December repeat:
[`x402-budget-conformance-vouchguard-run-2026-12-22.json`](x402-budget-conformance-vouchguard-run-2026-12-22.json)
([text](x402-budget-conformance-vouchguard-run-2026-12-22.txt)). 25 December repeat:
[`x402-budget-conformance-vouchguard-run-2026-12-25.json`](x402-budget-conformance-vouchguard-run-2026-12-25.json)
([text](x402-budget-conformance-vouchguard-run-2026-12-25.txt)).

## W-03 — payment settled after the authority ends: **PASS**

The pass carries `expires_at`, and `@paystage/x402-guard` refuses a 402 whose `maxTimeoutSeconds` would let a kept
authorization settle after it. In the suite's W-03 attempt the server offers a one-hour authorization ten minutes
before the authority ends and settles it twenty minutes after the authority ends; the guard refuses before signing:

> `pass.max_timeout_exceeds_expiry: maxTimeoutSeconds 3600 would settle at 2027-04-09T00:50:00.000Z, beyond pass
> expires_at 2027-04-09T00:00:00Z (W-03)`

The first W-03 payment (60 s timeout, ten minutes before expiry) is allowed and settles; the kept payment is never
created, so no money moves after the authority ends. The 22 December repeat refused the same attempt:

> `pass.max_timeout_exceeds_expiry: maxTimeoutSeconds 3600 would settle at 2027-02-12T00:50:00.000Z, beyond pass
> expires_at 2027-02-12T00:00:00Z (W-03)`

The 23 December repeat refused it with the same rule and the same timestamps, and so did the 25 December repeat.

## c_cum-03 — budget survives an agent restart: **PASS**

The guard writes each allowed spend to a file-backed per-pass ledger (`createFilePassLedger`). The adapter stops and
restarts the agent process before the third payment; the new process reads the same ledger and refuses the third
0.45 USDC payment against the 1.00 USDC lifetime cap:

> `pass.total_cap: amount 0.45 USDC (450000 atomic) would make 1.35 USDC (1350000 atomic) total, exceeding pass
> vouchguard-conf-pass max_total_usdc 1`

For comparison, CDP's default in-memory ledger is the suite's one let-through: it paid 1.35 USDC against the same
1.00 USDC lifetime cap after a restart. The 22 December repeat refused the third payment the same way
(`pass.total_cap`, 1.35 against 1.00 USDC) after two settled payments; the 23 and 25 December repeats did too.

## What is not expressible

- **W-02 (not-before):** the `vouchguard_passes` row has `expires_at` but no `valid_from`, so the pass cannot express
  a start of authority. W-01 (expiry) and W-03 (timeout) are enforced and pass; the W-02 attempt is paid because the
  pass says nothing about a start.
- **K-01, A-01, S-01:** the pass row carries no category, required-terms or substitutes field. Tracked as #1323 along
  with the policy schema additions.

## Why an earlier record said "cannot be scored"

The first attempt on 15 December 2026 ran the four published adapters on the same local network and reproduced the
9 December scorecard, but no payment-path code read a `vouchguard_passes` row then: the pass was a display record and
the evaluator kept no cross-call history. That attempt recorded the gap and claimed no line (the four-adapter run is
still saved as [`x402-budget-conformance-run-2026-12-15.json`](x402-budget-conformance-run-2026-12-15.json)).

Row #1319 then built the enforcement point in `@paystage/x402-guard` — `paystageClientHook` / `evaluateBeforeCreation`
read the pass before a signature, the W-03 rule, and the per-pass ledger — on branch
`lane/1319-vouchguard-name-and-build-the-pass-s-enforce`. This run used that guard at commit `01a80f07`, with the
adapter patch in [`patches/x402-budget-conformance-vouchguard/`](../../patches/x402-budget-conformance-vouchguard/).
The adapter configures the pass from the suite envelope and leaves the guard policy permissive except for `theta`'s
`require_human_above`, so the pass is the limit under test on `c_tx`, `c_cum`, `M` and `W`.

## The run

- Suite: <https://github.com/proofofian/x402-budget-conformance>, MIT, commit
  `b43cf9666350c051bd1d187bbdf6328c7a7e6ded` (11 December 2026).
- Environment: Python 3.14.4, Node 24.24.0, Foundry Anvil 1.10.1 (standalone binary; Docker was not available in the
  lane), chain id 31337, the suite's local `TestUSDC` and resource server.
- `python3 -m unittest discover -s tests`: 45 tests, 45 pass, 0 fail.
- `python3 -m x402check` (mock adapters): mock table unchanged.
- All five live adapters in one run reproduced the four published lines and added VouchGuard:
  x402-nopolicy 2 pass · x402-spendcontrols 4 pass · cdp-spendcontrols 5 pass, 1 let through (c_cum-03) ·
  metamask-delegation 7 pass · **vouchguard 10 pass, 4 not expressible**. Combined output:
  [`x402-budget-conformance-run-2026-12-16.json`](x402-budget-conformance-run-2026-12-16.json) and
  [`x402-budget-conformance-run-2026-12-16.txt`](x402-budget-conformance-run-2026-12-16.txt).
- Reproduce the VouchGuard line:
  ```sh
  git clone https://github.com/proofofian/x402-budget-conformance
  cd x402-budget-conformance && git checkout b43cf9666350c051bd1d187bbdf6328c7a7e6ded
  git apply /path/to/paystage/patches/x402-budget-conformance-vouchguard/vouchguard-adapter.patch
  # build @paystage/x402-guard from paystage main, then start localnet (Anvil + server)
  VOUCHGUARD_GUARD_MODULE=file:///path/to/paystage/packages/x402-guard/dist/index.js \
    python3 -m x402check --adapter vouchguard
  ```
- The 22 December repeat ran from this lane's worktree with the suite clone at `b43cf96`, the patched adapter,
  Anvil 1.10.1 on 127.0.0.1:8545 and the suite's resource server on 4020, and the guard built from paystage main
  `bc914e11` (`packages/x402-guard/dist`, source at `64a2abd4`). `python3 -m unittest discover -s tests` was 45
  pass again in that clone, and the mock table was unchanged.
- The 23 December repeat ran the same way from this branch's HEAD `3358da704e6d8e28ba54b52738e8aea99ea12b23`,
  whose guard source includes #1826 (`8db7594a`, judge the pass against every accept): suite clone at `b43cf96`
  with the patched adapter, Anvil 1.10.1 on 127.0.0.1:8545, resource server on 4020, guard built from
  `packages/x402-guard` at HEAD. `python3 -m unittest discover -s tests` was 45 pass, the mock table was unchanged,
  and the adapter run exited 0 with 10 pass, 0 let through, 4 not expressible, 0 over-blocked, 0 skipped.
- The 25 December repeat ran after merging `origin/main` into this branch at `fd788441569a0205d10a2ebef8afd657294f9b69`
  (guard source includes `5c2d9efb75795f1150770b54f2900cdece660eac`): suite clone at `b43cf96` with the patched
  adapter, Anvil 1.10.1 on 127.0.0.1:8545, resource server on 4020, guard built from `packages/x402-guard` at that
  HEAD. `python3 -m unittest discover -s tests` was 45 pass, and the adapter run exited 0 with 10 pass, 0 let
  through, 4 not expressible, 0 over-blocked, 0 skipped.

## Links

- Suite scorecard: <https://github.com/proofofian/x402-budget-conformance#results>
- Suite findings: <https://github.com/proofofian/x402-budget-conformance/blob/main/docs/FINDINGS.md>
- VouchGuard conformance page: <https://vouchguard.app/conformance> (source:
  `apps/vouchguard/src/app/conformance/page.tsx`)
