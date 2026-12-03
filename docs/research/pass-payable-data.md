# Pass-payable intel402 data endpoints — reviewer note (#667)

**What is new.** `POST /v1/intel402/seller`, `/category` and `/cost` accept a
VouchGuard pass in `X-VouchGuard-Pass` (the pass row id). The pass layer reads
`vouchguard_passes`, checks revoked, expired, payee allowlist and per-purchase
cap, and lets the call through without x402. A pass call returns an
authorisation receipt naming the pass and its cap. No money moves, no key is
read and no signature is produced.

**What a reviewer must check on the payment path**

1. **The settlement rail is unchanged.** `apps/hosted/src/x402.ts`,
   `PAYMENT-REQUIRED`, the facilitator client, `PAYMENT-RESPONSE` and route
   prices are untouched. The only gate change is an extra skip condition in
   `apps/hosted/src/app.ts` for `intel402Pass`.
2. **A pass call is not also a paid call.** If a request carries any payment
   signature, `intel402PassMiddleware` hands it to x402 and never reads the pass
   store. A request with only a pass header skips `payMw`.
3. **The cap is the pass's, not the caller's.** `evaluatePassCall` compares the
   route's `INTEL402_PRICES` atomic amount with the row's `max_per_call_usdc`
   using `BigInt`; an over-cap call is `403 pass_cap_exceeded`, with the reason
   `the /v1/intel402/category route costs $0.03, which is over this pass's $0.02
   per-purchase cap; no call was authorised.` It is not a generic 402.
4. **The receipt cannot be mistaken for a settlement.** A pass receipt has
   `authorisation: "vouchguard_pass"`, `pass_id`, `per_purchase_cap_usdc`,
   `amount_usdc`, `merchant`, `authorised_at`, and **no `tx`**. The x402 receipt
   path still adds `tx` only when `PAYMENT-RESPONSE` carries one.
5. **The store read is narrow.** The Supabase query selects only
   `id,max_per_call_usdc,max_per_day_usdc,expires_at,revoked_at,payees` and
   filters by exact id. No owner id, email hash or other tenant field is
   selected, returned or logged. A missing store binding refuses with 503
   `pass_store_not_configured`; an unknown id is 403 `pass_unknown`, never valid.
6. **Manifest parity.** `data/payees/intel402-approved.json` is read by both
   `apps/vouchguard/src/app/.well-known/vouchguard.json/route.ts` and
   `apps/console/src/lib/agent-manifest.ts`; tests assert the payee, the three
   endpoints and the `$0.03` cap.
7. **No secret in the diff.** No `.env`, key, token, mnemonic or credential is
   added. The production source uses the existing `SUPABASE_URL` /
   `SUPABASE_SERVICE_ROLE_KEY` bindings, the same way the other hosted stores do.

**What is deliberately not enforced.** The row's `max_per_day_usdc` is carried
and published but not subtracted from a spend ledger here: this service has no
per-pass rolling total to read. Per-purchase, expiry, revoke and allowlist are
enforced. A daily check needs a written spend record and is the remaining
blocker, not a number this lane should fake.

**Not deployed.** The branch is local. `vouchguard_passes` DDL is in
`docs/specs/vouchguard-passes.md`; this lane does not apply it.
