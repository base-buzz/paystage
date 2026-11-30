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

## Status

- **written:** this note and the seam, read from their source at v0.16.0.
- **next:** `gate.mjs` (the wrapper), and a demo against a local 402 server with a drainer payee proving **no `payRequest` call** on
  `do_not_pay`. The demo needs no wallet and no chain: the assertion is that the wrapper returns the refusal and never reaches the payment
  function.
