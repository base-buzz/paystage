# Why preflight runs before signing, not after settlement

An x402 payment is a signature over an authorization. Once the facilitator
settles it, the funds have moved and there is no cancel step. PayStage therefore
evaluates the proposed payment *before* the agent signs.

## The window that matters

A wallet enforces signing; it does not enforce intent. There is no approval step
between "the agent decided to pay" and "the payment is irreversible" —
[`apps/console/src/app/page.tsx`](../apps/console/src/app/page.tsx) states this
directly.

Settlement is the wrong place to check for the same reason. The hosted layer's
own SLO says settlement "is not idempotent at this layer; it belongs to the x402
flow" — [SLO.md](../apps/hosted/SLO.md). A verdict computed after settlement
describes money already spent.

## What a pre-signing gate can still change

A verdict returned before the signature is still actionable. `evaluatePayment`
returns `pay`, `review`, or `do_not_pay`, with the rule that fired —
[`packages/preflight/src/evaluate.ts`](../packages/preflight/src/evaluate.ts).
`do_not_pay` stops the call. Neither outcome exists once settlement has occurred.

`review` is the middle verdict: the payment is not refused, but it needs stronger
attestation before it is signed. Two policy rules produce it. `require_human_above`
always asks a person. `step_up` (#414) asks only where risk is — a payment above
`step_up.amount_above`, a payee the payer has not recorded paying, or the payer's
first payment — and the reason names the threshold that fired (`step_up.amount`,
`step_up.unknown_payee`, `step_up.first_payment`). A step-up is answerable by the
principal **without a browser**: a pre-signed allowance, a second key, or a bounded
auto-approve, listed in `step_up.answers` and carried on the result as
`stepUp.answers`. Human approval is the fallback (`stepUp.fallback: "human"`), not
the only path. The evaluator names the requirement; it does not verify the
allowance or co-signature — that belongs to the signer.

The check also has to be local. The hosted evaluate endpoint is documented as
"read-only and idempotent — it evaluates, it does not settle"
([SLO.md](../apps/hosted/SLO.md)), so a slow or unreachable dependency cannot
turn a deny into a pay: the documented behavior on timeout is to fail closed.

## Deny-listing only works before the money moves

Rule 7a in `evaluate.ts` checks the curated drainer list *before* the
`unknown_payee` review path, so a listed payee returns `do_not_pay`. Those
entries carry a public citation each, retrieved on a stated date — see
[`packages/preflight/KNOWN_DRAINERS.md`](../packages/preflight/KNOWN_DRAINERS.md)
(e.g. the MEW darklist and 0xCERT IOC feeds, both retrieved 2026-11-02 NZDT).
A post-settlement check could name the drainer, but not recover the payment.

## Who enforces the policy

`evaluatePayment` is a pure evaluator, not an enforcement point: it returns a
verdict, and the signer decides whether the payment is signed. The trust
boundary is wherever the key is held. There are three places the policy can be
evaluated, and only one of them holds the boundary.

### Agent process — bypassable; a bypass is a bug

[`evaluatePayment`](../packages/preflight/src/evaluate.ts) runs wherever its
caller runs. The MCP tools ([`packages/mcp/src/tools.ts`](../packages/mcp/src/tools.ts))
and the client guard ([`packages/x402-guard/src/index.ts`](../packages/x402-guard/src/index.ts))
are convenience wrappers in that same process, not a security boundary: an
agent that holds the signing key can skip the call and sign directly.
[`SECURITY.md`](../SECURITY.md) treats a preflight bypass as a security bug,
which is also an admission that the bypass exists. The signer-side adapter
([`packages/x402-guard/src/signer.ts`](../packages/x402-guard/src/signer.ts))
hardens one wrapped account object and states its own limit: an agent holding
the same key can call the unwrapped signer.

### Gateway or signer holding the key — the boundary holds

When the key lives in a separate gateway or signer and the agent cannot call
the raw signer, the evaluator becomes an enforcement point: the gateway runs
`evaluatePayment` over the exact terms about to be signed, refuses any verdict
other than `pay` (including `review` unless a pre-arranged step-up is
verified), and only then invokes the key. The shipped pieces are the signer
adapter ([`packages/x402-guard/src/signer.ts`](../packages/x402-guard/src/signer.ts)),
the payment-terms digest that binds a receipt to scheme, network, asset,
amount and payee ([`packages/preflight/src/payment-digest.ts`](../packages/preflight/src/payment-digest.ts))
and `@paystage/receipt-verify`. [`SECURITY.md`](../SECURITY.md) states that
PayStage holds no keys and never signs; the boundary holds only while the key
stays on the signer side and every signing path passes through the gate.

### Hosted evaluate — advisory only, fails closed

[`apps/hosted/src/routes/evaluate.ts`](../apps/hosted/src/routes/evaluate.ts)
returns a verdict and a receipt, but it holds no key and cannot stop a caller
that ignores the answer or signs without asking. It is an independent check,
not a boundary around the agent's wallet. On its own failures it fails closed:
malformed requests and invalid policies get a non-200, and
[`apps/hosted/SLO.md`](../apps/hosted/SLO.md) says a caller must treat any
non-200 as "do not proceed" (a slow or unreachable service returns `503`, never
a silent `pay`). [`SECURITY.md`](../SECURITY.md) is where a bypass of the
evaluator itself is reported.

**We ship no signer.** PayStage ships no reference signer. The signing-gateway
example ([`examples/signing-gateway/`](../examples/signing-gateway/README.md))
is the missing piece: a sketch of the gateway that would hold the key, evaluate
the terms and sign only on `pay`, not a shipped implementation. Until a real
signer exists, the policy lives on the signer side only where you put a signer
there; the MCP tools and hosted evaluate remain convenience and advice.

## What this page does not claim

It does not claim preflight is bypass-proof; [`SECURITY.md`](../SECURITY.md)
treats a bypass as a bug, which means one is possible. It does not claim the
drainer list is complete — KNOWN_DRAINERS.md says precision is preferred over
recall. It does not claim any evaluation has been run against a live adversary
in this document.
