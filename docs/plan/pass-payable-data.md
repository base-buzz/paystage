# Pass-payable intel402 data endpoints (#667)

**Scope.** The three priced data routes served by `apps/hosted` on
`api.paystage.xyz` — `POST /v1/intel402/seller` ($0.02),
`POST /v1/intel402/category` ($0.03) and `POST /v1/intel402/cost` ($0.01).
The pass allowlist is published by VouchGuard and by the PayStage agent
manifest, both reading one shared JSON file.

## How a pass authorises a call

A pass holder sends the pass id in `X-VouchGuard-Pass` and no x402 payment
signature. `apps/hosted/src/pass-authorisation.ts` looks the id up in
`vouchguard_passes` and decides, before the x402 middleware runs:

1. the row exists and is not `revoked_at`;
2. `expires_at` is after the request time;
3. the merchant host (`api.paystage.xyz`) is in the row's `payees`;
4. the route's atomic USDC price is **at or below** `max_per_call_usdc`.

A pass-authorised request skips the x402 middleware through a context flag
(`intel402Pass`). A request that carries a payment signature is handed to the
existing x402 rail unchanged, so a caller cannot accidentally get both an
authorisation and a settlement.

The pass id is an opaque bearer token, not a signed document. No key, no
signature and no new secret is introduced; the row is the authority and the
check is a store read. A deployment with no pass store refuses every pass call
with `pass_store_not_configured` rather than treating an unknown pass as valid.

## Where the cap is checked

In `evaluatePassCall`, a pure function in `pass-authorisation.ts`, using
`BigInt` atomic USDC (6 decimals) so `$0.03 > $0.02` cannot become a float
rounding accident. The check runs after revoke/expiry/allowlist so the reason
names the first failing rule. The route price comes from the existing
`INTEL402_PRICES` table; the allowlist JSON is asserted against those constants
in a test.

The refusal is a `403` with a body, not a generic `402`: `error:
"pass_cap_exceeded"`, the pass id, the merchant, `cap_usdc`, `amount_usdc` and a
`reason` sentence a human can read. An expired or revoked pass gets the same
shape with `pass_expired` / `pass_revoked`.

## What the receipt carries

`intel402ReceiptMiddleware` already adds the x402 settlement receipt to the
200 body. For a pass call it adds a different receipt:

```json
{
  "authorisation": "vouchguard_pass",
  "pass_id": "…",
  "per_purchase_cap_usdc": "0.02",
  "amount_usdc": "0.02",
  "merchant": "api.paystage.xyz",
  "authorised_at": "…"
}
```

No `tx` field: no money moved. The receipt says which pass authorised the call
and under which cap, and does not pretend a settlement happened.

## The allowlist

`data/payees/intel402-approved.json` is the one list, read by:

- `apps/vouchguard/src/app/.well-known/vouchguard.json/route.ts` (the pass
  surface an agent reads), and
- `apps/console/src/lib/agent-manifest.ts` (the PayStage agent manifest).

It names `api.paystage.xyz`, its per-purchase cap of `$0.03` (the highest route
price), and each endpoint with its own price. A pass must still name
`api.paystage.xyz` in its row's `payees`; the manifest advertises the merchant,
it does not widen a holder's pass.

## Tests (offline)

`apps/hosted/tests/intel402-pass.test.ts` injects an in-memory pass store, no
network and no facilitator settlement:

- under cap → 200, receipt carries the pass id and cap;
- over cap → 403, `pass_cap_exceeded`, exact readable reason;
- expired → 403, `pass_expired`;
- revoked → 403, `pass_revoked`;
- manifest lists the payee, its endpoints and their caps (shared JSON and the
  console manifest).

## Deliberately not changed

- **The settlement rail.** `@x402/hono`, `PAYMENT-REQUIRED`, the facilitator,
  `PAYMENT-RESPONSE` and prices are untouched. The pass is an authorisation
  layer above x402, not a replacement for it.
- **No money movement, key handling or signing.** The pass id is looked up; no
  wallet, transfer, on-chain call or signature is involved.
- **The 24-hour ceiling is not enforced on this endpoint.** The row carries
  `max_per_day_usdc`, and the manifest repeats it, but this service has no
  per-pass spend ledger to subtract from. Per-purchase, expiry, revoke and
  allowlist are enforced; a rolling daily total needs a written spend record
  and is named as the remaining blocker rather than faked with a zero.
- **Issue/revoke UI, the `.pkpass` signer, and the dashboard.** The token is the
  pass row id already returned by the pass store; this lane does not add a new
  secret or change how a pass is issued.
- **The free tier.** The intel402 routes are not in `FREE_PATHS`, so no free
  call can consume a pass allowance or vice versa.

## Rollout

Code only. No deploy, no push, no npm publish. The operator reviews the diff and
the refusal strings before either service is deployed. The `vouchguard_passes`
DDL is in `docs/specs/vouchguard-passes.md`; this lane does not apply it.
