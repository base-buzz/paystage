# A2A `x402.payment.*` — what our receipt and mandate can and cannot become

2026-11-30. Their side read from `a2aproject/a2a-x402` at `python/x402_a2a/src/x402_a2a/types/state.py` (cloned 2026-11-30).

## Their shape

| metadata key | contents |
|---|---|
| `x402.payment.status` | one of `payment-required`, `payment-submitted`, `payment-verified`, `payment-rejected`, `payment-completed`, `payment-failed` |
| `x402.payment.required` | an `x402PaymentRequiredResponse` — the 402 challenge |
| `x402.payment.payload` | a `PaymentPayload` — the signed payment |
| `x402.payment.receipts` | array of `SettleResponse` |
| `x402.payment.error` | error code when the flow failed |

## The mapping, field by field

| ours (`docs/specs/receipt-spec.md`) | theirs | verdict |
|---|---|---|
| `verdict.decision: pay` | `status: payment-completed` once a settle is known | **fits** |
| `verdict.decision: do_not_pay` | `status: payment-rejected` + `error` = our first reason code | **fits, with a caveat** — theirs means *the client rejected the requirements*, ours means *a policy refused before signing*. Close enough to carry, not close enough to be silent about |
| `verdict.decision: review` | **nothing** | **no fit.** Their vocabulary has no "needs a human" state. Mapping it to `payment-submitted` would claim a signature that does not exist |
| `verdict.reasons[]` | `x402.payment.error` (one code) | partial: they carry one code, we carry a list — the rest go in `paystage.verdict.reasons` |
| `payment` terms, `payment_digest` | `x402.payment.required` when we are the server; otherwise nothing | **no fit as a client** |
| `request_sha256`, `policy_sha256` | nothing | **no fit** — no digest slot |
| `signed`, signature | nothing | **no fit** — their receipts are settlement responses, not signed verdicts |
| mandate (`limit`, `payees[]`, `expiry`) | nothing | **no fit** — a mandate is a spending authority; their flow has no place for one |

## What we publish instead

A namespaced extension beside theirs, never inside a field whose meaning we would be changing:

```json
{
  "x402.payment.status": "payment-rejected",
  "x402.payment.error": "payee_not_allowed",
  "paystage.verdict": { "v": 2, "decision": "do_not_pay", "reasons": ["payee_not_allowed", "amount_over_cap"], "issued_at": "…", "request_sha256": "…" },
  "paystage.mandate": { "limit": "0.05", "payees": ["0x…"], "expiry": "2026-12-31T00:00:00Z" }
}
```

A2A metadata is an open map, so this is legal today. The rule we hold: **we never write our meaning into one of their keys.** `review` is
the case that proves it — the tempting mapping (`payment-submitted`) would tell a peer that a payment exists when the entire point of the
verdict was that nobody had signed anything.

## Why this closes the row without a round-trip

The row's done-when offers two endings: a round-trip through their schema, or the reason it cannot be done. Their `receipts` are
`SettleResponse` objects produced by a facilitator; our receipt is a **pre-payment verdict**. There is no field in their schema whose
meaning survives that substitution, so a "round-tripped" receipt would either be a lie in their vocabulary or a our-shaped object in their
key — both worse than the extension above. The mapper is therefore a **documented transform with a namespaced extension**, not a
round-trip.

**What would change this:** if `a2a-x402` adds a pre-payment verdict slot (a `payment-refused-by-policy` status or a `verdict` key), the
`do_not_pay` mapping moves inside their vocabulary and `review` gets a home. That is an upstream ask, not a local change.

## `batch-settlement`: the receipt cannot name the voucher

Added 2026-12-13 after decoding the batch-settlement contract's logs on Base (`0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003`; 3,041 events in blocks 69,624,009–69,824,008; the two dominant topics are `Claimed` 2,589 and `Settled` 438).

For `batch-settlement` there is no per-call transaction. The contract splits the call in two: `Claimed(channelId, sender, claimAmount, newTotalClaimed)` applies a payer-signed voucher and **does not emit the voucher hash**, while `Settled(receiver, token, sender, amount)` moves the money and **names no `channelId`**. Their `x402.payment.receipts` is an array of `SettleResponse`, which has `transaction`, `network`, `payer`, `amount` and no channel or voucher field.

A real example measured on 2026-12-13: tx `0x19cead24…` settled 0.001 USDC to `api.onesource.io` (`receiver 0x52e2…`) through this contract, and its logs are only an ERC-20 `Transfer` and `Settled` — the claim that authorized it is a different transaction (`0x6573c9e7…`), and the voucher digest (`0xcecd304f…`) exists only in that claim's calldata. So mapping our batch receipt into their `receipts` today would either drop the channel/voucher or assert a link the response cannot support.

**What we carry instead:** a `paystage.batch` extension with `channelId`, `authorizationHash` and the claim `transaction`, beside `x402.payment.receipts`. **What we ask upstream for:** the same three fields on `SettleResponse` for `batch-settlement` only, unsigned. Draft and evidence: [the proposal](../proposals/x402-settle-batch-fields.md). If upstream adds them, this extension collapses into their vocabulary; until then we never write a batch claim into a key whose meaning cannot carry it.
