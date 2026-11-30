# vAPI — evaluate before `payRequest` signs

vAPI (`vAPI-Network/vapi-network`, 6,004★, v0.16.0 2026-11-24) pays x402 services under **spend caps**. A spend cap is a *limit*, not a
policy: a drainer payee that charges under the cap passes it. That gap is ours.

## The seam, as their code has it

`payRequest` (`packages/core/src/x402-pay.ts:176`) does the whole dance: send the request, and **only when it receives HTTP 402** complete
the payment flow. There is no documented pre-sign hook to inject into, so the adapter is a **wrapper around the challenge**, not a patch:

1. `fetch` the URL once and keep the 402 challenge it returns;
2. evaluate that challenge with `@paystage/preflight` **before** any wallet work;
3. on `do_not_pay` — stop. The wallet is never touched, no `payRequest` call happens, and the refusal carries the reasons;
4. on `pay` — call `payRequest` with the same URL, and attach our signed receipt to the result.

Step 3 is the point. A refusal that happens after `payRequest` has signed is a log, not a gate.

## What this does not claim

We do not fork vAPI, do not monkey-patch `payRequest`, and do not claim their cap is wrong — a cap and a payee policy answer different
questions, and both are worth having. The adapter is additive: it sits in front of their call.

## Status: shipped

`gate.mjs` is the wrapper, and `gate.test.mjs` proves the claim without a wallet, a chain or a network:

| test | assertion |
|---|---|
| drainer payee, `do_not_pay` | `refused: true`, reasons carried, **`pay()` called 0 times** |
| `review` | also refuses (`review_requires_operator`) — vAPI has no prompt channel, so allowing it would turn a gate into a log |
| `pay` | reaches the payment function exactly once |
| non-402 response | passed through untouched, nothing paid |

```
node --test integrations/vapi/gate.test.mjs
```

The evaluator is **injected**, not imported, so this file has no build dependency and the test needs nothing installed. Wire it to
`@paystage/preflight`'s `evaluatePayment` in a real integration.
