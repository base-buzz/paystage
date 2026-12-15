# VouchGuard entry for `proofofian/x402-budget-conformance` — not scored

Upstream: <https://github.com/proofofian/x402-budget-conformance> at commit
`b43cf9666350c051bd1d187bbdf6328c7a7e6ded` (11 December 2026, MIT).

Applied here as a patch rather than a pull request because this lane does not push to a third-party repository. The
suite was cloned and run locally at that commit; the four published adapters reproduced the published 9 December 2026
scorecard (x402-nopolicy 2 pass · x402-spendcontrols 4 pass · cdp-spendcontrols 5 pass, 1 let through on c_cum-03 ·
metamask-delegation 7 pass), so the local network and suite work. VouchGuard has no adapter and no line.

## Why there is no scorecard line

VouchGuard is a wallet pass that records a spending mandate (`max_per_call_usdc`, `max_per_day_usdc`, `expires_at`,
`payees`) — not an x402 client or wallet. It holds no key, signs nothing and sends no payment, and no code in
`packages/` or `apps/hosted` reads a `vouchguard_passes` row at payment time. `public.events` has no `mandate_serial`
column, so a settled payment cannot be joined to a pass. An adapter would have to wrap a guard we wrote for the test,
which scores our adapter, not VouchGuard. The row (`#1312`) forbids a conformance claim without a run; the record is
[`docs/conformance/vouchguard-x402-budget-conformance.md`](../../docs/conformance/vouchguard-x402-budget-conformance.md).

The two named behaviours, stated plainly:

- **W-03 (kept payment settled after the authority ends): not expressible.** The pass has `expires_at`, but nothing
  reads it at payment time and no rule ties the 402's `maxTimeoutSeconds` to it. In the suite's run the three
  client-side adapters show W-03 as not expressible and their kept authorizations settled 1800 s after signing; only
  MetaMask's on-chain timestamp caveat refused it.
- **c_cum-03 (budget survives an agent restart): not expressible.** There is no per-pass ledger and the mandate window
  is rolling; the evaluator keeps no cross-call history. CDP's in-memory ledger is the suite's one LET THROUGH: 1.35
  USDC paid against a 1.00 USDC lifetime cap after a restart.

Tracked as the enforcement-point row **#1319**: a guard that reads the pass before signing, a W-03 rule, and a
persistent per-pass ledger. Once that exists, add a live adapter and a scorecard line from an actual run.

## The patch

`landscape-and-readme.patch` applies to the suite at `b43cf9666350c051bd1d187bbdf6328c7a7e6ded`:

- `docs/LANDSCAPE.md` — adds item 8, VouchGuard (not scored), with the field-by-field map and what a future adapter
  needs.
- `README.md` — adds a short "VouchGuard — not scored (15 December 2026)" note under Results recording why the pass
  cannot be scored on the same envelope.

## Verify

```sh
git clone https://github.com/proofofian/x402-budget-conformance
cd x402-budget-conformance
git checkout b43cf9666350c051bd1d187bbdf6328c7a7e6ded
git apply --check /path/to/paystage/patches/x402-budget-conformance-vouchguard/landscape-and-readme.patch
python3 -m unittest discover -s tests     # 45 tests, OK
python3 -m x402check                      # mock table unchanged
```

The live rerun (local Anvil 1.10.1, chain 31337) is recorded in
[`docs/conformance/x402-budget-conformance-run-2026-12-15.json`](../../docs/conformance/x402-budget-conformance-run-2026-12-15.json).
