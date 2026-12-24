# Signing gateway — reference sketch

**This is a sketch, not a shipped component.** PayStage ships no reference signer.
This page is the missing piece: the shape a gateway that holds the key and enforces
the policy should take. Nothing here is a package, a binary, or a deployment, and
no test in this repo runs it.

## What the gateway is

A signing gateway is the component that holds the key and produces the x402
signature. It is the only placement where a verdict can actually stop a payment:
the evaluator returns a verdict and holds no key
([`evaluatePayment`](../packages/preflight/src/evaluate.ts)), so a check that runs
before the gateway, or a hosted answer that is never acted on, cannot take the key
away. The three placements and who each one binds are in
[`docs/why-preflight.md`](why-preflight.md#who-enforces-the-policy).

## The minimum shape

1. The agent sends the payment challenge to the gateway. The agent's own wallet
   never signs; the key does not leave the gateway.
2. The gateway evaluates the challenge against the policy. It either embeds
   `@paystage/preflight` and calls `evaluatePayment` locally, or calls the hosted
   endpoint ([`routes/evaluate.ts`](../apps/hosted/src/routes/evaluate.ts)). Local
   evaluation is the default; a hosted call is advisory and must fail closed.
3. The gateway signs only when the verdict is `pay`, or when a `review` has been
   answered — the evaluator carries the step-up requirement on
   `stepUp` with its `stepUp.answers`. A `do_not_pay`, an unanswered `review`, a
   timeout, or a malformed answer is a refusal. Never read "unknown" as `pay`.
4. The signature is bound to the terms the verdict covered. The shipped signer
   adapter implements that binding — it produces no signature unless a verified
   receipt covers exactly these payment terms
   ([`signer.ts`](../packages/x402-guard/src/signer.ts)) — but it wraps an account
   you pass to it and does not itself hold a key or run a gateway. A gateway that
   signs directly must do the same terms check itself.

```ts
// Sketch only — not shipped, not runnable, and contains no key.
// `evaluatePayment` is the real evaluator; `gateway` is the key-holding component.
async function signFor(gateway, challenge, policy) {
  const verdict = await evaluatePayment(challenge, policy);
  if (verdict.decision === "do_not_pay") return { refused: verdict.reasons };
  if (verdict.decision === "review" && !stepUpAnswered(verdict.stepUp)) {
    return { refused: verdict.reasons };
  }
  // Only now does the component that holds the key produce a signature.
  return { signature: await gateway.signTypedData(/* the verified terms */) };
}
```

## What it must not do

- let the agent reach the raw key or an unwrapped `signTypedData`;
- sign on a `review` that has no answer, or on a missing or unreachable evaluation;
- treat the hosted evaluation as enforcement — it evaluates, it does not settle
  ([`SLO.md`](../apps/hosted/SLO.md));
- claim the terms binding covers the nonce, payer, or validity window: it covers
  scheme, network, asset, amount, and payee.

## What this sketch does not claim

It is not a shipped signer, a package, or a guarantee. The key-holding gateway is
the only placement where the boundary holds; as
[`SECURITY.md`](../SECURITY.md) says, a preflight bypass is a security bug, and
this page is a sketch of the component that would make a bypass require the key
rather than the agent's compliance.
