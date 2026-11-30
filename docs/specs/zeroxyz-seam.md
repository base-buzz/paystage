# `@zeroxyz/sdk` — the pre-payment seam, measured

2026-11-30. Evidence from the published tarball, not from the docs: `npm pack @zeroxyz/sdk` → `zeroxyz-sdk-0.32.0.tgz`,
`dist/agent-credentials-CzcI1pSQ.d.ts` and `dist/chunk-SJP4OSG4.js`.

## The claim, tested

**A client can refuse a payment before it is signed, without patching the package** — by passing `onPaymentChallenge` in the `PayInput` and
throwing from it.

Two facts from the shipped code:

1. **It is part of the public input type.** `PayInput` carries
   `onPaymentChallenge?: (response: Response) => Promise<void>` (`dist/agent-credentials-CzcI1pSQ.d.ts:48–49`). It is reachable without
   touching internals — a caller supplies it in the same object as `url`, `maxPay` and `account`.
2. **Throwing aborts the request.** The hook is `await`ed in the fetch path, before the 402 response is returned to the payment code
   (`dist/chunk-SJP4OSG4.js:425–426`):
   ```js
   if (response.status === 402 && overrides?.onPaymentChallenge) {
     await overrides.onPaymentChallenge(response.clone());
   }
   ```
   The only local `catch` handles `AbortError`; anything else propagates out of the call. A throw there means the payment code never receives a
   challenge to sign.

## What that is worth, and what it costs

| | |
|---|---|
| **the seam exists** | yes — public input, on the 402 path, before signing |
| **supported** | **no.** Both the type and the field are annotated `@internal`: *"Observe unpaid challenges to retain seller enrollment identity."* The contract is bookkeeping; aborting by throwing works because of how the `await` is placed, not because it is promised |
| **risk** | a patch release could wrap that `await` in a `try`, or move the hook after signing, and our refusal would silently become a no-op. That is the failure mode to watch |

## The wrapper we can ship today

```ts
await client.pay({
  url,
  maxPay: policy.maxAmount.value,
  onPaymentChallenge: async (response) => {
    const verdict = await evaluate(await response.json(), policy); // @paystage/preflight
    if (verdict.decision === "do_not_pay") throw new Error(`PayStage refused: ${verdict.reasons.join("; ")}`);
    // review: throw too — the SDK has no "ask the user" channel, so review must fail closed here
  },
});
```

Two rules for anyone using it: **`review` must throw as well** (the SDK has no prompt channel, so allowing a review to pass turns a gate into a
log), and the wrapper must be tested against a real 402 so a change in the SDK's `await` placement fails loudly rather than quietly.

## The upstream ask

Make `onPaymentChallenge`'s ability to abort a documented contract — a hook that is awaited and whose throw cancels the payment, with a name
that says so (`beforeSign`) rather than one that says "observe". Until then, this is a documented wrapper with a named risk, not a supported seam.

## What this closes

Backlog #445 asked whether a client can gate `client.pay()` without patching the SDK. **Yes, through an `@internal` field, with the risk
written down** — so the row closes on the wrapper and the risk, and an upstream request is the follow-up.
