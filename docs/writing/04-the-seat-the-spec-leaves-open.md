# The seat the spec leaves open

*Part 4 of four. The project team, 30 November 2026. External sources were read on the date shown beside each link.*

The previous articles established a split between authorisation and settlement, a governance structure with a date and a membership list, and a status code that waited twenty-five years for a mechanism. This article is about the part none of those settles: who decides, for an individual payment, whether it should be signed.

The x402 specification does not leave that question entirely blank. It defines where a refusal can happen, and it defines places to put a record. What it does not do is name a party obliged to make the decision or to read the record.

## The socket: refusal before creation

The client library runs a hook before it creates a payment payload. `onBeforePaymentCreation` is typed to return either nothing or an abort instruction:

```ts
export type BeforePaymentCreationHook = (
  context: PaymentCreationContext,
) => Promise<void | { abort: true; reason: string }>;
```

When a hook returns `{ abort: true, reason }`, `createPaymentPayload` throws `Payment creation aborted: ${reason}` before the scheme creates the payload ([`x402Client.ts`, read 2026-11-30](https://raw.githubusercontent.com/x402-foundation/x402/main/typescript/packages/core/src/client/x402Client.ts)). The hook also runs after payment requirements have been selected, so it sees the terms it is being asked to accept.

That is a real socket for a refusal. It is not a policy. The specification defines the hook and the abort path; it does not say what the hook should check, who writes it, or what evidence a refusal should carry. A client that registers no hook gets no check, and a hook that returns nothing allows the payment.

This is the same shape as the rest of the protocol: mechanism, not mandate.

## The record: three extensions

The specification also defines where a payment's evidence can live. Three extensions matter for this argument.

**Offer and receipt.** The offer-and-receipt extension adds server-side signatures: the resource server can "cryptographically commit to the payment terms it presents in `accepts[]`", and after successful payment and delivery it "can return a signed receipt confirming the transaction". The extension names "dispute evidence and auditability" among its uses ([offer and receipt extension, read 2026-11-30](https://raw.githubusercontent.com/x402-foundation/x402/main/specs/extensions/extension-offer-and-receipt.md)).

**Payment identifier.** The `payment-identifier` extension gives the client an `id` that "serves as an idempotency key", so repeated submissions can be deduplicated and cached responses returned ([payment-identifier extension, read 2026-11-30](https://raw.githubusercontent.com/x402-foundation/x402/main/specs/extensions/payment_identifier.md)).

**Bazaar.** The `bazaar` extension lets a resource server declare its endpoint specification so that facilitators "can catalog and index them in a discovery service" ([bazaar extension, read 2026-11-30](https://raw.githubusercontent.com/x402-foundation/x402/main/specs/extensions/bazaar.md)).

Read together, the three extensions give a payment a signed record, an identity and a catalogue entry. They do not give it an adjudicator. A signed receipt is evidence that a payment happened; it is not a decision that the payment should have happened. An idempotency key prevents a double charge; it does not judge the first charge. A catalogue entry helps a client find a seller; it does not tell the client whether the seller is safe to pay.

## The seat, and the industry around it

The gap is not unique to x402. Other efforts are building the layers around agent payments, and they are worth naming because they show how the industry is dividing the question.

On 26 May 2026 the FIDO Alliance described the contribution of Google's Agent Payments Protocol (AP2) and Mastercard's Verifiable Intent — co-developed with Google — into the Alliance. The post draws the division explicitly: "AP2 standardizes how consent and delegation are defined and communicated" while "VI standardizes how that consent is represented and verified as evidence", and "Together, they form the foundation of a coherent and scalable trust model for agentic payments" ([FIDO Alliance, 26 May 2026, read 2026-11-30](https://fidoalliance.org/building-the-trust-layer-for-agentic-payments-with-ap2-and-verifiable-intent/)).

Visa's newsroom lists "Visa Expands Agentic Ready to Help Scale Trusted AI Commerce Globally" dated 18 November 2026. The release describes expanding the Agentic Ready programme to the acceptance ecosystem — merchants, payment service providers and acquirers — "with more than 140 participants", alongside "175+ issuers already participating in Agentic Ready across 45 markets" ([Visa newsroom, 18 November 2026, read 2026-11-30](https://usa.visa.com/about-visa/newsroom/press-releases.html); [release, read 2026-11-30](https://usa.visa.com/about-visa/newsroom/press-releases.releaseId.22986.html)). The release body carries a Nov. 17, 2026 dateline; the newsroom listing above it is dated 18 November 2026. Both dates are stated here rather than collapsed into one.

These efforts answer different questions: who authorised the agent, what evidence of that authorisation travels with the payment, and which merchants and acquirers can process it. None of them is the same as the decision on an individual payment before it is signed. That decision is the seat.

## Who can occupy it

The seat has a property the others do not: to be credible, the party in it must not benefit from the answer. A wallet that holds the keys and approves the spend is the party whose convenience depends on a yes. A seller that verifies its own delivery is the party whose revenue depends on a yes. A protocol foundation stewards the rail; it does not adjudicate each payment over it.

PayStage's proposal is narrow. It is a read-only preflight that returns `pay`, `review` or `do_not_pay` before anything is signed, with the rule that fired attached to the verdict ([`packages/preflight/src/evaluate.ts`](../../packages/preflight/src/evaluate.ts)). It holds no keys, moves no funds, sells no listing and takes no cut of a payment. The code is MIT licensed, the evaluator can be read and self-hosted ([`README.md`](../../README.md), [`LICENSE`](../../LICENSE)), and receipts are signed and verifiable against a published key ([`docs/specs/receipt-spec.md`](../specs/receipt-spec.md)).

That is one answer to who occupies the seat, not the only possible one. The point of this series is not that PayStage is the answer; it is that the question is real, the specification leaves it open, and a claim about the answer has to be sourced like any other.

## What this series does not claim

It does not claim that a hook is enforced, that an extension is read, or that a governance structure adjudicates a payment. It does not claim that preflight is bypass-proof; a bypass is treated as a bug, which means one is possible ([`SECURITY.md`](../../SECURITY.md)). It does not claim that any of the named organisations endorse PayStage or have reviewed it; PayStage is not a member of the x402 Foundation, as the previous article's cross-check states.

It also does not claim that the industry efforts above are competitors or alternatives. They fill adjacent layers. The individual decision before the signature remains a separate job, and the rest of this series has tried to state only what the sources show about it.

## Sources

- x402 Foundation, `x402Client.ts` — <https://raw.githubusercontent.com/x402-foundation/x402/main/typescript/packages/core/src/client/x402Client.ts> (read 2026-11-30).
- x402 Foundation, offer-and-receipt extension — <https://raw.githubusercontent.com/x402-foundation/x402/main/specs/extensions/extension-offer-and-receipt.md> (read 2026-11-30).
- x402 Foundation, `payment-identifier` extension — <https://raw.githubusercontent.com/x402-foundation/x402/main/specs/extensions/payment_identifier.md> (read 2026-11-30).
- x402 Foundation, `bazaar` extension — <https://raw.githubusercontent.com/x402-foundation/x402/main/specs/extensions/bazaar.md> (read 2026-11-30).
- FIDO Alliance, "Building the Trust Layer for Agentic Payments with AP2 and Verifiable Intent", 26 May 2026 — <https://fidoalliance.org/building-the-trust-layer-for-agentic-payments-with-ap2-and-verifiable-intent/> (read 2026-11-30).
- Visa, newsroom listing and "Visa Expands Agentic Ready to Help Scale Trusted AI Commerce Globally" — <https://usa.visa.com/about-visa/newsroom/press-releases.html> and <https://usa.visa.com/about-visa/newsroom/press-releases.releaseId.22986.html> (both read 2026-11-30).
- Repository files: [`README.md`](../../README.md), [`LICENSE`](../../LICENSE), [`packages/preflight/src/evaluate.ts`](../../packages/preflight/src/evaluate.ts), [`docs/specs/receipt-spec.md`](../specs/receipt-spec.md), [`SECURITY.md`](../../SECURITY.md).
