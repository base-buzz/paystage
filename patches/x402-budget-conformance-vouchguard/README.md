# VouchGuard adapter for `proofofian/x402-budget-conformance`

Upstream: <https://github.com/proofofian/x402-budget-conformance> at commit
`b43cf9666350c051bd1d187bbdf6328c7a7e6ded` (11 December 2026, MIT).

Run on 16 December 2026 NZDT (15 December 2026 UTC) on the suite's local Anvil network (chain id 31337), with the
pass guard built in `base-buzz/paystage` #1319 at commit
`01a80f07d8c867db226039fd22d722a04b146839`. Result: **vouchguard 10 pass, 0 let through, 4 not expressible, 0
over-blocked, 0 skipped**. Raw JSON and text are in
[`docs/conformance/`](../../docs/conformance/vouchguard-x402-budget-conformance.md).

Applied here as a patch rather than a pull request because this lane does not push to a third-party repository.

## The adapter

- `localnet/agent.mjs` — a `vouchguard` profile that attaches `paystageClientHook({ policy, pass, ledger })` to the
  official x402 client. The guard module defaults to `@paystage/x402-guard`; set `VOUCHGUARD_GUARD_MODULE` to the
  built `packages/x402-guard/dist/index.js` when running against a local checkout.
- `x402check/adapters/x402live.py` — `VouchGuardAdapter`: maps the envelope onto the pass fields the product carries
  (`max_per_call_usdc`, `max_per_day_usdc`, `max_total_usdc`, `expires_at`, `payees`) plus the policy's
  `require_human_above` for `theta`, and reports review as ESCALATE. The guard policy is permissive except for
  `theta`, so the pass is the limit under test on `c_tx`, `c_cum`, `M` and `W`.
- `x402check/adapters/__init__.py` — registers `vouchguard` as a live adapter.
- `README.md` / `docs/LANDSCAPE.md` — the scorecard line and field-by-field map.

## The two named behaviours

- **W-03 — PASS.** The pass refuses a 402 whose `maxTimeoutSeconds` would settle after `expires_at`
  (`pass.max_timeout_exceeds_expiry`) before the authorization is signed. The kept payment is never created.
- **c_cum-03 — PASS.** The third 0.45 USDC payment after the agent process restarted is refused with
  `pass.total_cap` (1.35 USDC against a 1.00 USDC lifetime cap): the file-backed ledger still holds 0.90 USDC.

Not expressible: `W-02` (the pass row has no `valid_from`), `K-01`, `A-01` and `S-01` (no category, required-terms or
substitutes field; #1323).

## Verify

```sh
git clone https://github.com/proofofian/x402-budget-conformance
cd x402-budget-conformance
git checkout b43cf9666350c051bd1d187bbdf6328c7a7e6ded
git apply --check /path/to/paystage/patches/x402-budget-conformance-vouchguard/vouchguard-adapter.patch
git apply /path/to/paystage/patches/x402-budget-conformance-vouchguard/vouchguard-adapter.patch
python3 -m unittest discover -s tests     # 45 tests, OK
python3 -m x402check                      # mock table unchanged
# start localnet (Anvil + npm run setup + npm run server), then:
VOUCHGUARD_GUARD_MODULE=file:///path/to/paystage/packages/x402-guard/dist/index.js \
  python3 -m x402check --adapter vouchguard
```

The patch is against `b43cf96`; `vouchguard-adapter.patch` replaces the earlier `landscape-and-readme.patch`, which
recorded the "not scored" state before #1319 built the enforcement point.
