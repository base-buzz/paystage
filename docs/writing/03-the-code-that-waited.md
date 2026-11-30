# The code that waited: HTTP 402 from 1997 to 2022

*Part 3 of four. The project team, 30 November 2026. External sources were read on the date shown beside each link.*

HTTP status codes age slowly. Most of the 4xx range has meant the same thing for decades: a request was malformed, unauthorised, forbidden, missing. One code was different. It was reserved, then reserved again, and the reservation outlasted the web that made it.

The code is `402 Payment Required`.

## 1997: reserved

The HTTP/1.1 specification published in January 1997, RFC 2068, defines the 4xx codes one by one. Under section 10.4.3 it says only this:

> This code is reserved for future use.

That is the complete definition ([RFC 2068, January 1997, read 2026-11-30](https://www.rfc-editor.org/rfc/rfc2068.txt)). The specification gives no mechanism, no header, no format and no guidance on when a server should send it. It reserves the number and leaves the meaning for later.

The restraint is worth noticing. A working group that could have specified a payment protocol in 1997 chose not to. The code became a placeholder for a feature the web did not yet have a standard for.

## 2022: still reserved

Twenty-five years later, the current HTTP semantics specification repeated the reservation. RFC 9110, published in June 2022, says in section 15.5.3:

> The 402 (Payment Required) status code is reserved for future use.

([RFC 9110, June 2022, read 2026-11-30](https://www.rfc-editor.org/rfc/rfc9110.txt).)

The wording is nearly identical. The status is still reserved, still without a defined mechanism in the HTTP specification itself. RFC 9110 is a Standards Track document and obsoletes a long list of earlier HTTP specifications; the reservation survived that consolidation.

Twenty-five years separate the two statements: January 1997 to June 2022. That interval is arithmetic, not a claim about what happened in between.

## What the record does not show

It is tempting to write that 402 went unused for twenty-five years. This article does not make that claim, because it cannot be sourced from the two specifications. A reserved code can still be sent by servers that agree among themselves; the RFCs reserve the semantics, they do not log usage. The verifiable statement is narrower: in 1997 the code was reserved, and in 2022 it was still reserved.

It is equally tempting to call x402 the first serious use of 402. That claim is cut. "First" is a claim about the whole record of the internet, and two RFCs and a protocol specification cannot establish it. The project's own rule applies here: a claim without a source is a liability, so the sentence is not in this article.

What can be said is that x402 is a protocol that puts the reserved code to work, and that its wire behaviour is specified.

## 2026: the code put to work

x402 uses HTTP 402 as the signal that payment is required. The HTTP transport specification says the server "indicates payment is required using the HTTP 402 'Payment Required' status code", with the payment terms carried in a base64-encoded `PAYMENT-REQUIRED` header ([x402, transport: HTTP, read 2026-11-30](https://raw.githubusercontent.com/x402-foundation/x402/main/specs/transports-v2/http.md)). The client answers with a signed payment payload in the `PAYMENT-SIGNATURE` header, and the request is retried.

That is a concrete answer to a question the HTTP specifications left open. The status code says payment is required; the x402 transport says where the terms go and what the client sends back. The core specification defines the objects those headers carry — `PaymentRequired`, `PaymentRequirements`, `PaymentPayload`, `SettleResponse` — and the default `authorization` flow in which "the payment is verified before the resource executes and settled afterward" ([x402 specification v2, read 2026-11-30](https://raw.githubusercontent.com/x402-foundation/x402/main/specs/x402-specification-v2.md)).

The reservation and the protocol are different kinds of document. RFC 2068 and RFC 9110 are standards-track specifications from the IETF. x402 is an open protocol contributed to the Linux Foundation and specified in its own repository. This article cites both and does not treat one as amending the other. The HTTP specification still reserves 402; x402 uses it by convention, as the transport specification describes.

## Why a reserved code is a useful place to start

A reserved status code is a narrow, well-known slot with no incumbent semantics. Nothing in HTTP says what a 402 response body must contain, so a protocol can define that without conflicting with an existing standard. The cost is that the code carries no guarantee: a client that has never heard of x402 sees an unfamiliar 402 response and has no standard way to interpret it. The benefit is that the number was already there, understood to mean "payment", and unused by the core specification.

That combination — a reserved meaning and an unspecified mechanism — is why the code could wait without becoming wrong. The reservation was not a promise that someone would fill it. It was a placeholder that stayed valid until someone did.

## The part that is not history

The governance article in this series covers who stewards x402 now. This one covers only the code and the protocol that uses it. The distinction between the two is the same distinction the series keeps drawing: a protocol can be standardised and governed without an individual payment being adjudicated.

A 402 response is a request for payment. Whether the payer should make that payment is a separate question, asked before the signature and answered by a party that does not benefit from a yes. The code waited twenty-five years for a mechanism; the mechanism does not, by itself, answer the decision.

## Sources

- IETF, RFC 2068, "Hypertext Transfer Protocol -- HTTP/1.1", January 1997 — <https://www.rfc-editor.org/rfc/rfc2068.txt> (read 2026-11-30), section 10.4.3.
- IETF, RFC 9110, "HTTP Semantics", June 2022 — <https://www.rfc-editor.org/rfc/rfc9110.txt> (read 2026-11-30), section 15.5.3.
- x402 Foundation, "X402 Protocol Specification", version 2 — <https://raw.githubusercontent.com/x402-foundation/x402/main/specs/x402-specification-v2.md> (read 2026-11-30).
- x402 Foundation, "Transport: HTTP" — <https://raw.githubusercontent.com/x402-foundation/x402/main/specs/transports-v2/http.md> (read 2026-11-30).
