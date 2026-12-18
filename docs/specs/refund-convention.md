# The x402 refund convention — a signed promise a seller publishes

**Draft v1, 2026-12-14; revised 2026-12-15. Row #1163.** **Proposed to the x402 spec repository in [x402-foundation/x402#4731](https://github.com/x402-foundation/x402/issues/4731).** GitHub Discussions are disabled on that repository, so the contribution is filed as a feature-proposal issue.

## The finding this answers

The x402 v1 specification is **637 lines** and has **zero mentions of refund, dispute, chargeback, reversal,
escrow or SLA** ([`specs/x402-specification-v1.md`, read 2026-12-14](https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v1.md)).
So settlement is final by construction and every buyer carries delivery risk. That is not a bug in the
settlement scheme; it is a question the spec leaves unanswered.

This document proposes an answer that adds **no custody, no escrow, no new rail and no money held by anyone
except the seller who was already paid**. It is a convention plus a checker: the seller optionally publishes a
signed promise at a well-known URL, a buyer or a directory can verify it, and a board can display it as
"published" rather than mistaking silence for a term.

**Measured on 2026-12-14:** before this draft was proposed, the 30-host 402board directory probe got no
valid promise at the path on any host (28 not-published, 2 unreadable: HTTP 405 and a 307 redirect), so all 30
seller pages read `not published`. The committed snapshot is
[`apps/console/src/lib/refund-terms.generated.json`](../../apps/console/src/lib/refund-terms.generated.json).

## What it is, and what it is not

| It is | It is not |
|---|---|
| A seller-published, seller-signed JSON document at `https://<host>/.well-known/x402-refund` | Escrow, a hold, a deposit, a bond or a payment channel |
| A unilateral promise about what a buyer may ask for after paying | A guarantee, an endorsement or a claim that a refund is funded |
| Verifiable offline from the document plus the seller's published key | A token, a balance, a transferable instrument or a stored-value account |
| A trust attribute a directory can show beside a seller | Arbitration, a court, a chargeback or a protocol-level reversal |

**Nothing is held.** The seller keeps the payment it already received. The promise is an unsecured obligation
of the seller, not a claim on funds held by PayStage, by a facilitator, by a contract or by any third party.
A checker can prove *who said it* and *what they said*; it cannot prove the seller will honour it.

## Where the promise lives

A seller that chooses to publish a promise serves **one JSON document** on **every host it names**:

```
GET https://<host>/.well-known/x402-refund
Content-Type: application/json
```

and publishes the verifying key set on the same host:

```
GET https://<host>/.well-known/x402-refund-keys.json
Content-Type: application/json
{"keys":[{"kty":"EC","crv":"P-256","x":"…","y":"…","kid":"seller-refund-v1","use":"sig","alg":"ES256"}]}
```

The key set has the same JWKS shape as the receipt key set (`docs/specs/receipt-spec.md`). `key_id` in the
promise selects the key by `kid`; rotation is additive, so an old promise keeps verifying against the key that
signed it. A key is bound to the host by the HTTPS origin that served the document and the key set — the
checker fetches both from the same host and refuses a cross-host key.

**Pin at payment time.** The promise can be changed later. A client that wants the term that applied when it
paid records `promise_id` and the SHA-256 of the canonical signed payload (the same id the signature covers)
with its own receipt. A later document only applies to later payments.

## Envelope schema

The normative JSON Schema is [`refund-convention.schema.json`](./refund-convention.schema.json). Every field
except `signed`, `alg`, `key_id` and `signature` is the **signed payload**. Canonicalisation is the receipt
rule: JSON with recursively sorted keys, no insignificant whitespace, `undefined` omitted
(`docs/specs/receipt-spec.md`). The signature is ES256 (ECDSA P-256 + SHA-256), base64url raw `r||s`.

| field | required | meaning |
|---|---|---|
| `v` | yes | Envelope version, `1`. |
| `kind` | yes | `"x402.refund-promise.v1"`. |
| `promise_id` | yes | Stable id, 8–128 characters from `[A-Za-z0-9._:-]`. Unique per seller; named in claims. |
| `issued_at` | yes | ISO-8601 instant the promise was signed. |
| `valid_until` | no | ISO-8601 instant after which no new payment is covered; absent means open until superseded. |
| `supersedes` | no | `promise_id` of the promise this replaces. Prior promises remain available for payments made while they were published. |
| `hosts` | yes | Non-empty, unique, lower-case hostnames covered. The serving host must be one of them. |
| `payees` | yes | Non-empty, unique, lower-case EVM `0x…` addresses covered. A payment to another address is outside the promise. |
| `networks` | yes | Non-empty CAIP-2 networks covered, e.g. `eip155:8453` for Base mainnet. |
| `assets` | yes | Non-empty token contract addresses covered, e.g. Base USDC `0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`. |
| `paths` | no | Path prefixes covered on whole segments: `/api/x` covers `/api/x` and `/api/x/...`, never `/api/xy`; query/fragment ignored; a trailing slash is equivalent. Paths are compared literally — dot segments, backslashes, any percent-encoding and duplicate slashes are refused as malformed rather than decoded or normalised. Absent means every x402 resource on the listed hosts. |
| `schemes` | no | x402 schemes covered (`exact`, `upto`, …); absent means every scheme. |
| `max_amount_atomic` | no | Per-payment cap in the asset's atomic units, a decimal string per x402 v2 §5.1.2; a payment above the cap is outside the promise. Not an aggregate cap across claims. `"0"` is invalid: a seller offering no refund publishes no promise (`not published`), not a zero-percent promise. |
| `seller.name` | yes | Seller name as published. |
| `seller.contact` | yes | Claim channel: `https://…` or `mailto:…` on the seller's own domain. |
| `seller.url` | no | Seller home page. |
| `seller.jurisdiction` | no | Optional place of business; not a claim that the promise is enforceable there. |
| `terms.basis` | yes | `non-delivery`, `described-difference`, `satisfaction` or `any`. |
| `terms.window_days` | yes | 1–365 days after `window_from` in which a claim may be raised. |
| `terms.window_from` | yes | `payment` or `discovery` — the anchor of the window. `delivery` is refused in v1 because it has no canonical signed clock. |
| `terms.days_type` | yes | `calendar` or `business`. |
| `terms.remedy.type` | yes | `refund`, `credit`, `redelivery` or `refund_or_credit`. For `refund_or_credit` the **buyer** chooses. |
| `terms.remedy.percent` | yes | 1–100% of that one payment covered by the remedy; a seller with no refund obligation publishes no promise rather than 0%. |
| `terms.remedy.credit_expires_after_days` | conditional | Required for `credit` and `refund_or_credit`: how long the buyer may redeem the credit. |
| `terms.network_fee` | yes | `seller` or `buyer`. A buyer-paid fee cannot reduce the stated percent. |
| `terms.proof_required` | yes | Subset of `tx_hash`, `receipt`, `payer_signature`, `request_url`, `description`. Must include `tx_hash` or `receipt`; a credit requires `payer_signature`. |
| `obligations` | yes | The published obligations below; the truthy fields are `const true` so a published promise cannot silently drop one. |
| `signed`, `alg`, `key_id`, `signature` | yes | `true`, `"ECDSA-P256-SHA256"`, the key id, and the signature. |

### Example (unsigned body shown; sign the fields except the four signature fields)

```json
{
  "v": 1,
  "kind": "x402.refund-promise.v1",
  "promise_id": "example-api-refund-2026-12-14",
  "issued_at": "2026-12-14T00:00:00.000Z",
  "hosts": ["api.example.com"],
  "payees": ["0x1111111111111111111111111111111111111111"],
  "networks": ["eip155:8453"],
  "assets": ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"],
  "seller": {
    "name": "Example API",
    "contact": "https://example.com/refunds",
    "url": "https://example.com"
  },
  "terms": {
    "basis": "non-delivery",
    "window_days": 14,
    "window_from": "payment",
    "days_type": "calendar",
    "remedy": { "type": "refund", "percent": 100 },
    "network_fee": "seller",
    "proof_required": ["tx_hash", "request_url", "description"]
  },
  "obligations": {
    "acknowledge_within_days": 3,
    "resolve_within_days": 14,
    "no_extra_payment": true,
    "transfer_from_named_payee": true,
    "honour_prior_terms": true,
    "credit_is_unsecured": true,
    "proof_limited_to_listed": true,
    "refund_only_to_original_payer": true,
    "single_use_claims": true
  }
}
```

## What "credit" means when nothing is held

A credit under this convention is **not money, and no one holds it**. It is a seller's signed, dated,
single-use, non-transferable **obligation** — an IOU from the seller to the original payer — capped at
`terms.remedy.percent` of that one payment.

- **It is not a balance or a token.** No contract, database or custodian holds a pool backing it. Nothing is
  escrowed, reserved or moved at publication time. If the seller becomes insolvent or dishonest, the credit
  can be worth nothing; the convention says so rather than implying a reserve.
- **Only the original payer can exercise it.** A claim names the payment (`tx_hash` or receipt), the
  `promise_id`, and proof of control of the paying address (`payer_signature`). A refund or credit payout
  goes only to that original payer address (`refund_only_to_original_payer`).
- **It is single-use per payment.** Once a credit is issued or a refund is paid, that claim is consumed
  (`single_use_claims`); the seller must not let a second claimant spend the same payment. The claim
  lifecycle is specified below: replaying the same claim id is idempotent, while a different claim on a
  consumed payment is rejected with `claim_already_used`.
- **The buyer chooses how it is settled.** A buyer holding a credit may redeem it as (a) an on-chain transfer
  from the named payee address to the original payer, or (b) an offset against a future payment to the same
  seller. The seller cannot force an offset where the published remedy is `refund` or `refund_or_credit`.
- **It expires only on the stated clock.** `credit_expires_after_days` bounds redemption; a seller must
  state it and honour it. It is not a perpetual coupon and not a perpetual debt.
- **It is evidence, not settlement.** The credit is an obligation stated in a signed document. Evidence that
  the seller later paid or issued it is a separate record (a signed receipt-lifecycle statement, a transfer
  to the payer address, or both). The checker never reads a published promise as "already refunded".
- **The cap is integer arithmetic in atomic units.** For a payment of `paid_atomic`, the maximum covered
  amount is `floor(paid_atomic * percent / 100)` in the asset's atomic units, computed with integer (or
  big-integer) arithmetic and compared against the atomic-unit claim amount. It is never computed in decimal
  currency and rounded. `max_amount_atomic` is a per-payment cap, not an aggregate over claims; `single_use_claims`
  separately bounds a payment to one claim.

`credit_is_unsecured: true` is part of the signed payload because the point of the field is to prevent a
reader from mistaking a credit for a funded balance.

## The seller's published obligations

By signing the envelope the seller commits to each of these; the checker requires every one of them.

1. **Publish on the named hosts and payees.** Serve the document over HTTPS at `/.well-known/x402-refund`
   on every host in `hosts`; it covers only payments whose `payTo` is in `payees`, on a listed network and
   asset, within the optional paths/schemes/amount scope and before `valid_until`.
2. **Publish the key set.** Serve `/.well-known/x402-refund-keys.json` on the same host, with the `kid`
   named by `key_id`. Never reuse a `kid` for a different key.
3. **Acknowledge and resolve in the stated windows.** `obligations.acknowledge_within_days` to acknowledge a
   valid claim; `obligations.resolve_within_days` to deliver the remedy (refund, credit, redelivery or the
   buyer's choice).
4. **Charge nothing to claim.** `no_extra_payment: true`: filing, reviewing or processing a claim is free.
5. **Pay from the named payee.** `transfer_from_named_payee: true`: any on-chain refund or credit transfer
   comes from an address in `payees`, so the evidence is attributable to the seller.
6. **Honour prior terms.** `honour_prior_terms: true`: a payment made while an earlier promise was published
   is governed by that earlier promise. A new `promise_id`/`issued_at` only changes future payments; the
   earlier document stays available for the payments it covered.
7. **Keep proof demands to the published list.** `proof_limited_to_listed: true`: the seller may ask only
   for the evidence named in `proof_required`, not for extra identity documents or payments.
8. **Credit is unsecured.** `credit_is_unsecured: true`: the seller states plainly that a credit is an
   unsecured obligation of the seller, not a held balance or custodian claim.
9. **Refund only the original payer.** `refund_only_to_original_payer: true`: no payment to a third party
   and no transferable credit.
10. **Single use, idempotently.** `single_use_claims: true`: one claim consumes one payment. The seller keys
    the used-set on `(promise_id, payee, payment identity, claim_id)` — payment identity is the `tx_hash` or receipt named
    in the claim — and separates two cases. A replay of the same `claim_id` with the same claim body returns
    the original claim receipt and moves no second transfer (idempotent). A different `claim_id` (or a
    different body under the same id) against an already-consumed payment is refused with the stable code
    `claim_already_used`. The seller persists the consumed/pending state **before** sending the refund
    transfer; if the transfer fails, the claim stays pending and retryable, never reusable.

A seller that cannot meet these obligations should publish no promise. **A missing document is displayed as
`not published`, not as refusal to refund and not as a promise to refund.**

## How a checker reads it

The reference library is `verifyRefundPromise()` in
[`packages/receipt-verify/src/refund-promise.ts`](../../packages/receipt-verify/src/refund-promise.ts); the
command-line checker is [`scripts/check-refund-convention.mjs`](../../scripts/check-refund-convention.mjs).

1. Fetch the document and the key set from the same host with a bounded timeout. A `404`/`410` or a
   non-JSON answer is **`not-published`**, not an invalid signature.
2. Validate the schema and every obligation (`validateRefundPromise()`).
3. Select the key by `key_id` from the key set and verify the ES256 signature over the canonical payload
   using the receipt verifier.
4. Check scope: `expectedHost` is in `hosts`; `expectedPayee` (if supplied) is in `payees`;
   `expectedNetwork`/`expectedAsset`/path/scheme/amount are in scope if supplied. A `paths` entry
   matches whole path segments (`/api/x` covers `/api/x` and `/api/x/...`, never `/api/xy`); query
   strings and fragments are ignored and a trailing slash is equivalent to the bare prefix. Paths are
   compared literally: any dot segment, backslash, percent-encoding (including `%2e`, `%2F` and
   unreserved escapes such as `%41`) or duplicate slash is refused as `malformed` rather than decoded or
   normalised, so `/api/x%2F..%2Fy`, `/api/%2e/x`, `/api/%41/x` and `/api//x` can never be read as
   `/api/x`. A key URL on another origin than the document is refused.
5. Check the clock: `issued_at` is parseable and not in the future beyond five minutes; `valid_until`, when
   present, is after `issued_at` and not past.
6. Require the cross-field rules no JSON Schema can express: `resolve_within_days >= acknowledge_within_days`;
   `proof_required` includes `tx_hash` or `receipt`; a credit remedy includes `payer_signature`.

A verified promise returns the payload, its SHA-256 digest, the key source and the document URL. Failures
are named (`unsigned`, `tampered`, `malformed`, `unverified`, `expired`, `scope-mismatch`) and never throw.
A checker that cannot fetch the key set or reaches an unknown host is `unverified`, never "valid".

## What a verified promise proves — and does not prove

It proves one thing: the holder of the key the host published signed this exact payload, covering these hosts
and payees, at this time.

It does **not** prove the seller is honest, solvent, reachable, or will pay; that the payment was made; that
the buyer's software recorded the promise at payment time; or that the remedy was delivered. **A signature is
not backing.** A seller can publish generous terms and ignore claims. That is why the board labels a
published term **"seller-published promise — unsecured, no funds held"** rather than "refund verified" or
"insured". The promise's only force is the seller's published word, evidenced and attributable.

## Failure modes the design expects

| failure | what the convention/checker does |
|---|---|
| A generous promise to attract payments, then ignored | The document is still valid; the board says *seller-published, unsecured*. It is not a safety score. |
| A bystander spends another payer's credit | A credit requires `payer_signature`; payouts go only to the original payer address. |
| Two claims on one payment | `single_use_claims`; claim key `(promise_id, payee, payment, claim_id)`. Same `claim_id` + same body replays the original claim receipt; a different claim is `claim_already_used`. |
| Seller changes terms after a payment | Clients pin `promise_id` and payload digest at payment time; `honour_prior_terms` and a retained prior document define the term. |
| Key rotation or compromise | Rotation is additive with a new `kid`; a compromised key is a seller incident — old promises verify against the old key, and a new promise names the new key. |
| A host returns a 200 HTML page or hotspot login at the path | Content-type/JSON parse failure is `not-published`/`unverified`, never a valid term. |
| A promise names a payee that differs from the live 402 | The checker compares the challenge's `payTo`; a mismatch is `scope-mismatch`, not a match. |

## Relation to existing x402 proposals

This is deliberately narrower than escrow proposals — for example `arl-escrow` (#4593), `escrow` schemes
(#2222, #3720, #3694), and the auth-capture delivery issues (#3500, #3945, #2887) — because it holds no
funds and adds no scheme. It is complementary: a seller that uses an escrow scheme can still publish this
promise as its stated post-settlement term, and a buyer evaluating a plain `exact` payment gets a
machine-readable term where the spec currently has none. It also does not replace a receipt or a
receipt-lifecycle statement (`docs/specs/receipt-lifecycle.md`): a receipt proves what was decided or paid;
this promise says what the seller offers afterwards.

## Open questions for the spec discussion

1. Should this be a **convention** (a well-known document and checker, no spec change) or a registered
   **extension** (`x402-refund`) with fields in the payment challenge? This draft stays a convention so it
   can be adopted without a protocol change; the challenge could later carry a `refundPromise` URL or digest.
2. Should the spec define one canonical path (`/.well-known/x402-refund`) or let a challenge point at a
   seller-chosen URL? A fixed path is discoverable without a challenge; a pointer is more flexible.
3. What should a facilitator or indexer do with a published promise — display only, or prefer it in
   ranking? This draft says display only: a promise is not a trust score and not backing.
4. Is a signature over a seller-hosted key set the right identity anchor, or should the key be tied to the
   payee address (for example an EIP-191/712 signature over the promise by the payee key)? Address-bound
   signatures would make a promise checkable without trusting the host's TLS; host-bound ones survive a
   key rotation without moving the seller's funds. A future version can carry both.
5. Claim signatures: should v2 define a domain-separated payer claim message over
   `(promise_id, payee, payment, claim_id)` rather than a bare address signature, so a signature harvested from a
   payment authorization cannot be replayed as a claim? For an on-chain refund to the original payer, the
   sender is already on the transaction; should `payer_signature` be omitted there and required only for
   credit?
6. `proof_required` admits `description` as a gate that a seller could reject on wording. Should v1 restrict
   it, or accept that the promise is only as good as its publisher?
7. Canonicalisation: this draft reuses the receipt rule (recursively sorted keys, no insignificant
   whitespace, `undefined` omitted) rather than pinning RFC 8785. Should v2 pin RFC 8785 explicitly and
   publish vectors for duplicate keys, `-0`/`1e2` and non-BMP key ordering?
8. Percent cap arithmetic: this draft computes the covered amount as `floor(paid_atomic * percent / 100)`
   in atomic units and treats `max_amount_atomic` as a **per-payment** cap, not an aggregate over claims.
   Should the spec pin the integer formula and the per-payment wording, or leave rounding to the seller?
   `"0"` is rejected on purpose: a seller that offers no refund publishes no promise rather than 0%.
9. The delivery clock: v1 refuses `window_from: delivery` because it has no canonical signed timestamp. If v2
   adds it, which signed receipt field supplies the clock (for example `receipt.settled_at`), and must the
   verifier read it from the signed receipt rather than a seller-filled field?
10. Path normalisation: v1 compares literal paths (no percent-encoding, duplicate slashes, dot segments
    or backslashes; trailing slash equivalent) and fails closed. Should v2 publish a full normalisation
    table and fixtures for `%41`/`A`, `%2F`, `..`, `%2e` and duplicate slashes so every checker agrees?
11. Claim lifecycle: v1 specifies the seller-side used-set key `(promise_id, payee, payment, claim_id)`, idempotent replay
    of the same claim, `claim_already_used` for a different claim, and persisting consumed state before the
    transfer. Should v2 define a signed, domain-separated claim envelope carrying `claim_id` so a directory
    or verifier can check those rules instead of trusting the seller's assertion?

## Checkout

- Schema: [`refund-convention.schema.json`](./refund-convention.schema.json)
- Verifier: [`packages/receipt-verify/src/refund-promise.ts`](../../packages/receipt-verify/src/refund-promise.ts)
- CLI checker: [`scripts/check-refund-convention.mjs`](../../scripts/check-refund-convention.mjs)
- Board model: [`apps/console/src/lib/refund-terms.ts`](../../apps/console/src/lib/refund-terms.ts)
- Snapshot of the current board probe: [`apps/console/src/lib/refund-terms.generated.json`](../../apps/console/src/lib/refund-terms.generated.json)
