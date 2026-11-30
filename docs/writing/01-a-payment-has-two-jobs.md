# A payment has two jobs

*Part 1 of four. The project team, 30 November 2026. External sources were read on the date shown beside each link.*

A payment does not happen in one moment. It authorises, and then it settles. The two are related but not the same, and most of the safety argument lives in the space between them.

Card payments make the split easy to see because the industry has named every step. Stripe's explainer separates authorisation, capture and settlement, and it is precise about which party does what: capture "is when the merchant acquirer initiates the process to effectively act on the authorisation that it received from the issuer", while settlement "is when the funds themselves are moved from the issuing account to the merchant account" ([Stripe, last updated 15 May 2023, read 2026-11-30](https://stripe.com/nz/resources/more/credit-card-payment-authorization-and-transaction-settlement-process)). The acquirer is the merchant's bank, not the cardholder's: "a bank or financial institution that processes customer credit or debit card payments on behalf of the business and routes them through the card networks to the issuer" (same page).

The separation can last for days. The same Stripe page puts card authorisation lifetimes at "5 to 10 days but can sometimes last for up to 30 days", and notes that the merchant acquirer has "some flexibility about when they ask to receive the funds after a transaction has been authorised". An authorisation is a promise to settle, not the settlement itself. It can also be withdrawn: Stripe's manual-capture documentation says plainly, "If you need to cancel an authorisation, you can cancel the PaymentIntent" ([Stripe, read 2026-11-30](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)).

## The same split, on-chain

x402 keeps the structure. A client signs a payment payload and sends it in the `PAYMENT-SIGNATURE` header — the authorisation. The facilitator is defined in the protocol specification as "A service that handles payment verification and blockchain settlement" ([x402 specification v2, read 2026-11-30](https://raw.githubusercontent.com/x402-foundation/x402/main/specs/x402-specification-v2.md)). The specification describes the default `authorization` flow as one "in which the payment is verified before the resource executes and settled afterward" (same document), and the HTTP transport carries the terms in the `PAYMENT-REQUIRED` header ([transport: HTTP, read 2026-11-30](https://raw.githubusercontent.com/x402-foundation/x402/main/specs/transports-v2/http.md)).

So the facilitator occupies the role the acquirer occupies in a card payment: the merchant-side party that verifies and settles. In x402 the on-chain transfer is the settlement. And because settlement can follow the decision to pay, a "yes" is not yet a transfer. The specification gives settlement its own non-terminal error state, `settlement_pending`, for a transaction that "was broadcast but its confirmation could not be established", and requires the response to carry the broadcast transaction hash so the caller can "reconcile on chain before deciding whether to retry" (x402 specification v2, read 2026-11-30). A payment can therefore be authorised, accepted, and still fail to settle.

That gap is not a flaw in the design; it is what the design is for. A server asks for payment, a client decides whether to pay, and only then does value move. The decision exists as a distinct step, which means it can be made by a distinct party.

## Why the deciding party matters

If the party that benefits from a yes also decides whether yes is allowed, the refusal is not an independent check. It is a commercial preference with a signature on it. This is the same reason a seller cannot verify its own delivery, and the same reason a wallet that holds the keys and approves the spend cannot credibly answer whether the spend was a good idea. The wallet enforces signing; it does not enforce intent.

PayStage's argument is narrow: put the check before the signature, in a party that holds no funds. The evaluator returns one of three verdicts — `pay`, `review` or `do_not_pay` — with the rule that fired attached to the result ([`packages/preflight/src/evaluate.ts`](../../packages/preflight/src/evaluate.ts), [`docs/why-preflight.md`](../why-preflight.md)). `do_not_pay` stops the call. `review` asks for stronger attestation before signing. Neither outcome exists once settlement has occurred, which is why the check belongs before signing rather than after settlement.

A pre-signing check also has to be able to fail closed. The hosted evaluation endpoint is documented as read-only and idempotent — it evaluates, it does not settle — and the documented behaviour on timeout is to fail closed ([`apps/hosted/SLO.md`](../../apps/hosted/SLO.md), cited in [`docs/why-preflight.md`](../why-preflight.md)). A slow dependency must not turn a deny into a pay.

## What this article does not claim

It does not claim that preflight is bypass-proof. The project treats a bypass as a bug, which means one is possible ([`SECURITY.md`](../../SECURITY.md)). It does not claim the drainer list is complete; the list's own documentation prefers precision over recall ([`packages/preflight/KNOWN_DRAINERS.md`](../../packages/preflight/KNOWN_DRAINERS.md)). It does not claim that x402 removes settlement risk: the protocol's own `settlement_pending` state says the opposite.

It also does not claim a number it cannot source. The card authorisation windows above come from Stripe's page, are quoted there, and are dated; they are not derived from memory or converted between time zones. The protocol statements come from the specification text fetched on 2026-11-30. Where a sentence in an earlier draft had no source, it is not in this article.

## The two jobs, stated once

Authorisation decides whether a payment may happen. Settlement decides whether value moved. A system that collapses the two into one event has no place to put an independent refusal. x402 keeps them apart, and that separation is the opening for a checker that is a third party to the transaction: it holds no funds, it is not the seller, it is not the wallet, and it returns a verdict before anything is signed.

The next article takes the governance question — who stewards the protocol now — and checks it against the project's own published footnote, line for line.

## Sources

- Stripe, "Credit card payment authorisation and transaction settlement process", last updated 15 May 2023 — <https://stripe.com/nz/resources/more/credit-card-payment-authorization-and-transaction-settlement-process> (read 2026-11-30).
- Stripe, "Place a hold on a payment method" — <https://docs.stripe.com/payments/place-a-hold-on-a-payment-method> (read 2026-11-30).
- x402 Foundation, "X402 Protocol Specification", version 2 — <https://raw.githubusercontent.com/x402-foundation/x402/main/specs/x402-specification-v2.md> (read 2026-11-30).
- x402 Foundation, "Transport: HTTP" — <https://raw.githubusercontent.com/x402-foundation/x402/main/specs/transports-v2/http.md> (read 2026-11-30).
- Repository files: [`packages/preflight/src/evaluate.ts`](../../packages/preflight/src/evaluate.ts), [`docs/why-preflight.md`](../why-preflight.md), [`apps/hosted/SLO.md`](../../apps/hosted/SLO.md), [`SECURITY.md`](../../SECURITY.md), [`packages/preflight/KNOWN_DRAINERS.md`](../../packages/preflight/KNOWN_DRAINERS.md).
