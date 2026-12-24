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

## Who enforces the policy

The policy is evaluated before signing, but the signer is what enforces it.
`evaluatePayment` returns `pay`, `review` or `do_not_pay` and holds no key
([`evaluate.ts`](../packages/preflight/src/evaluate.ts)); only the component that
holds the key can refuse to produce a signature. Where the check sits decides
whether a bypass is a bug in our code or a fact about someone else's:

- **Agent process — bypassable, and a bypass is a bug.** If the check runs inside
  the agent that holds the key, through `guardFetch`, the client hook, or a direct
  call to `evaluatePayment`, the agent can skip it and sign anyway. The signer-side
  adapter says so in its own words: the hooks "cannot stop an agent that skips the
  call and signs" ([`signer.ts`](../packages/x402-guard/src/signer.ts)). That is why
  [`SECURITY.md`](../SECURITY.md) treats a preflight bypass as a security bug — the
  check is safety only when the signer cannot go around it.
- **Gateway or signer holding the key — the boundary holds.** When the check sits at
  the signer that holds the key, the payment is signed only after a verified verdict:
  the signer-side adapter produces no signature unless a verified receipt covers
  exactly these payment terms ([`signer.ts`](../packages/x402-guard/src/signer.ts)).
  The hosted route describes the same split — signatures are verified before it
  "because this synchronous evaluator holds no keys"
  ([`routes/evaluate.ts`](../apps/hosted/src/routes/evaluate.ts)).
  [`SECURITY.md`](../SECURITY.md) states that the packages never hold keys and never
  sign, so the boundary is whichever component has the key, and the policy binds only
  when the key sits behind it.
- **Hosted evaluate — advisory only, and it fails closed.** The hosted route returns
  a verdict and never signs
  ([`routes/evaluate.ts`](../apps/hosted/src/routes/evaluate.ts)); its SLO says it
  "evaluates, it does not settle", and the documented behavior on timeout is to fail
  closed ([`SLO.md`](../apps/hosted/SLO.md)). A caller that ignores the answer can
  still pay: the endpoint cannot stop a signature it does not produce.
  [`SECURITY.md`](../SECURITY.md) treats that as a bypass to report, not a promise
  the endpoint made.

PayStage ships no reference signer. The evaluator returns a verdict and holds no
key, and the shipped signer-side adapter wraps an account you supply rather than
holding one; the signing-gateway example —
[`docs/signing-gateway.md`](signing-gateway.md) — is the missing piece: it shows a
gateway holding the key refusing to sign anything but an answered `pay` verdict,
and it is a sketch, not a shipped component.

## Deny-listing only works before the money moves

Rule 7a in `evaluate.ts` checks the curated drainer list *before* the
`unknown_payee` review path, so a listed payee returns `do_not_pay`. Those
entries carry a public citation each, retrieved on a stated date — see
[`packages/preflight/KNOWN_DRAINERS.md`](../packages/preflight/KNOWN_DRAINERS.md)
(e.g. the MEW darklist and 0xCERT IOC feeds, both retrieved 2026-11-02 NZDT).
A post-settlement check could name the drainer, but not recover the payment.

## What this page does not claim

It does not claim preflight is bypass-proof; [`SECURITY.md`](../SECURITY.md)
treats a bypass as a bug, which means one is possible. It does not claim the
drainer list is complete — KNOWN_DRAINERS.md says precision is preferred over
recall. It does not claim any evaluation has been run against a live adversary
in this document.
