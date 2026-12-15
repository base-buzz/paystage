# Signing gateway — a sketch of the missing signer

**Sketch only. This is not a runnable signer and not code to copy into production.**
PayStage ships no reference signer. This directory makes the missing piece concrete:
a gateway that holds the signing key and enforces the policy verdict at the moment a
signature is produced. No key management, authentication, replay protection or
deployment is implemented here.

## Why this exists

[`docs/why-preflight.md`](../../docs/why-preflight.md#who-enforces-the-policy) separates
the evaluator from the signer. `evaluatePayment` returns `pay`, `review` or `do_not_pay`;
it cannot stop a signature that never asks it. `@paystage/x402-guard/signer` wraps one
account object and requires a verified receipt bound by `paymentTermsDigest`, but it is
an adapter, not a key-holding service. The boundary holds only when the key is held
somewhere the agent cannot call directly and every signature path goes through the check.

## Shape

```
agent (holds no key)              signing gateway (holds the key)
        |                                   |
        | -- request signature for terms -> |
        |                                   | 1. authenticate the caller
        |                                   | 2. derive terms from the typed data
        |                                   | 3. evaluatePayment(terms, gateway policy)
        |                                   | 4. pay only -> sign; else refuse
        | <- signature or refusal -------- |
```

The agent never sees the key. If the agent holds the key too, this collapses to the
agent-process placement in [`docs/why-preflight.md`](../../docs/why-preflight.md#who-enforces-the-policy),
where a bypass is possible and [`SECURITY.md`](../../SECURITY.md) calls a bypass a bug.

## Sketch

The code names the real pieces and marks the parts that do not exist. It is deliberately
not a runnable file.

```ts
// SKETCH ONLY — functions marked "omitted" do not exist in this repository.
import { evaluatePayment, paymentTermsDigest } from "@paystage/preflight";
import { paymentFromTypedData } from "@paystage/x402-guard/signer";

// The gateway is the only process that can use these bytes.
const signerKey = await kms.loadKey(KEY_ID); // omitted: key custody and rotation

export async function signPayment(request, typedData) {
  await authenticateAgent(request); // omitted: who may ask this gateway to sign

  // Derive the terms from the same typed data the signature will cover, so the
  // evaluated payment and the signed payment cannot disagree.
  const payment = paymentFromTypedData(typedData);
  const digest = await paymentTermsDigest({
    scheme: payment.scheme,
    network: payment.network,
    asset: payment.asset,
    amount: payment.amount,
    payee: payment.payTo,
  });

  // The gateway owns the policy; never accept one from the agent.
  const challenge = challengeFromPayment(payment); // omitted: normalize a PaymentRequired shape
  const verdict = evaluatePayment(challenge, gatewayPolicy, {
    paymentHistory: await historyFor(payment.from), // omitted: stateless evaluator needs caller history
  });

  if (verdict.decision !== "pay") {
    // `review` is not an approval unless a pre-arranged step-up is verified here.
    return {
      refused: true,
      decision: verdict.decision,
      reasons: verdict.reasons,
      stepUp: verdict.stepUp,
    };
  }

  const signature = await signerKey.signTypedData(typedData); // key never leaves the gateway
  await recordDecision({ digest, decision: "pay", reasons: verdict.reasons }); // omitted: audit trail
  return { signature, digest, decision: "pay" };
}
```

## What this sketch does not implement

- key custody, KMS integration, rotation and revocation
- caller authentication and per-agent authorization
- policy distribution, versioning and pinning from a source the agent cannot rewrite
- verification of the step-up answers (`pre_signed_allowance`, `second_key`,
  `bounded_auto_approve`) before a `review` becomes a signature
- per-session budget and payment-history storage (the evaluator is stateless)
- replay protection for signed authorizations
- signed verdict receipts compatible with `@paystage/x402-guard/signer` and
  `@paystage/receipt-verify`
- rate limiting, logging, monitoring and deployment hardening

## What would make this a reference signer

A runnable service with tests proving that a `do_not_pay` or unstepped `review` produces
no signature, that the key never enters the agent process, and that a receipt is bound to
the exact payment terms by `paymentTermsDigest`. Until that exists, `docs/why-preflight.md`
keeps the "We ship no signer" sentence; when it ships, that sentence is replaced by a link
to the signer.
