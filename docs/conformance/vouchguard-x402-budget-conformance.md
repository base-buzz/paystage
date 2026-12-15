# VouchGuard and `proofofian/x402-budget-conformance`

**Recorded 15 December 2026 (20:20 UTC); no VouchGuard scorecard line was published.** The pass cannot be scored on
the suite's envelope today. This is the record of why, with the evidence from a local run of the suite.

## The suite and the run

- Suite: <https://github.com/proofofian/x402-budget-conformance>, MIT, commit
  `b43cf9666350c051bd1d187bbdf6328c7a7e6ded` (11 December 2026). Fourteen scenarios over eight envelope fields
  (`c_tx`, `c_cum`, `M`, `K`, `A`, `W`, `S`, `theta`).
- Run: Python 3.14.4, Node 24.24.0, Foundry Anvil 1.10.1 (standalone binary; Docker was not available in the lane),
  chain id 31337, the suite's local `TestUSDC` and MetaMask delegation framework, at the suite commit above.
- `python3 -m unittest discover -s tests`: 45 tests, 45 pass, 0 fail.
- `python3 -m x402check` (mock adapters): reproduced the suite's mock table (mock-full 14 pass, mock-budget 9 pass /
  5 not expressible, mock-per-payment 3 pass / 1 let through / 10 not expressible).
- `python3 -m x402check --adapter x402-nopolicy --adapter x402-spendcontrols --adapter cdp-spendcontrols --adapter
  metamask-delegation --json …`: reproduced the suite's published 9 December 2026 scorecard exactly:

| Adapter | Pass | Let through | Not expressible | Over-blocked | Skipped |
| --- | --- | --- | --- | --- | --- |
| x402-nopolicy | 2 | 0 | 12 | 0 | 0 |
| x402-spendcontrols | 4 | 0 | 10 | 0 | 0 |
| cdp-spendcontrols | 5 | 1 | 8 | 0 | 0 |
| metamask-delegation | 7 | 0 | 7 | 0 | 0 |

Raw output, with the scenario attempts and settlement details:
[`x402-budget-conformance-run-2026-12-15.json`](x402-budget-conformance-run-2026-12-15.json).

VouchGuard has no adapter and no line in that table.

## Why VouchGuard cannot be scored on this envelope

1. **VouchGuard is a pass, not a payer.** A `vouchguard_passes` row carries `max_per_call_usdc`, `max_per_day_usdc`,
   `expires_at`, `payees` and `revoked_at` (`apps/vouchguard/src/lib/passes.ts`). A pass carries authority; it holds no
   key, signs nothing and sends no x402 payment. The suite scores tools that actually pay on the local network.
2. **Nothing reads the pass at payment time.** `vouchguard_passes` is read only by `apps/vouchguard`; no code in
   `packages/` or `apps/hosted` reads a pass, and `public.events` has no `mandate_serial` column
   (`apps/hosted/src/rollup.ts`), so a settled payment cannot be joined to a pass. The pass is displayed; the guard is
   the gate. That enforcement point is tracked separately as row **#1319**.
3. **The closest engine does not express the pass either.** `@paystage/policy` has `max_amount`, `daily_cap`,
   `allowed_pay_to`, `max_timeout_seconds` and `require_human_above`, but `daily_cap` is informational and the evaluator
   keeps no cross-call history (`packages/preflight/src/evaluate.ts`), and the client guard has no pass-expiry rule.
   `@paystage/mandate` can evaluate a signed mandate's `per_payment`, rolling `window_amount`, `allowed_payees` and
   `expires_at` when the caller supplies spend history, but it does not read a pass and keeps no ledger of its own.

Writing an adapter around a policy we wrote for the test would score our adapter, not VouchGuard; the row forbids a
conformance claim without a run of the thing itself. So the suite's README and `docs/LANDSCAPE.md` get an entry saying
it is not scored, and there is no scorecard line.

## W-03 — payment settled after the authority ends

**VouchGuard: not expressible.**

The pass has `expires_at`, and the mandate evaluator refuses a payment made after `expires_at`, but no payment-time
code reads the pass, and there is no rule tying the 402's `maxTimeoutSeconds` (how long a server may keep a signed
authorization before settling) to `expires_at`. In the run above, all three client-side adapters show W-03 as **not
expressible** in the scorecard while their observed attempts paid the kept authorization **1800 s after signing** — the
let-through behaviour the suite's `docs/FINDINGS.md` §3 records. MetaMask's on-chain timestamp caveat is the only
adapter that refused it (`TimestampEnforcer:expired-delegation`). Until a guard refuses a 402 whose `maxTimeoutSeconds`
extends past `expires_at`, or settlement is bounded on chain, W-03 cannot be scored as a pass for VouchGuard.

## c_cum-03 — budget survives an agent restart

**VouchGuard: not expressible.**

The pass has a per-24h cap, and the mandate object behind a pass uses a rolling window (`window_seconds`), not a fixed
renewing period; neither is a persistent ledger. There is no per-pass spend ledger (`#997` and `#1111` are open) and
the evaluator keeps no cross-call history. In the run above, CDP's default in-memory ledger is the one **LET THROUGH**
on c_cum-03: after the agent restarted it paid 0.45 USDC a third time, 1.35 USDC against a 1.00 USDC lifetime cap.
MetaMask passes because the budget lives in a contract. VouchGuard would need a per-pass ledger that survives a
restart before c_cum-03 could be scored.

## What would make it scoreable

- a named guard that reads a `vouchguard_passes` row before a signature is created (row #1319);
- a W-03 rule: refuse a 402 whose `maxTimeoutSeconds` would let settlement fall after `expires_at`;
- a per-pass spend ledger that survives an agent restart and joins settled events to the pass (#997, #1111,
  `events.mandate_serial`);
- then a live adapter in `proofofian/x402-budget-conformance` that configures the guard from the envelope and pays on
  the local network. Until that run exists there is no score.

## Upstream wording

The proposed entry for the suite's `docs/LANDSCAPE.md` and `README.md` is in
[`patches/x402-budget-conformance-vouchguard/`](../../patches/x402-budget-conformance-vouchguard/README.md). It is a
patch because this lane does not push to a third-party repository.

## Links

- Suite scorecard: <https://github.com/proofofian/x402-budget-conformance#results>
- Suite findings: <https://github.com/proofofian/x402-budget-conformance/blob/main/docs/FINDINGS.md>
- VouchGuard conformance page: <https://vouchguard.app/conformance> (source:
  `apps/vouchguard/src/app/conformance/page.tsx`)
