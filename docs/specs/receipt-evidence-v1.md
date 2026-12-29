# Receipt evidence sidecar — `paystage.receipt-evidence.v1`

**Status: proposed, not part of the signed receipt.** A PayStage `receipt.v1.json` proves the
verdict and the payment terms it was issued for; it does not, by itself, prove that a referenced
transfer settled. This sidecar is an optional, read-only record of a settlement check that an
independent verifier can attach beside a receipt, keyed by the on-chain location of the transfer.
It never changes the signed verdict, and nothing in it is covered by the receipt signature.

## Shape

```json
{
  "schema": "paystage.receipt-evidence.v1",
  "v": 1,
  "checkedAt": "2026-12-27T10:19:27.000Z",
  "status": "settled",
  "reason": "Finalized USDC transfer matches the expected payment.",
  "network": "eip155:84532",
  "txHash": "0x6bfdb4197b545999a38e90e02370c69d85d351f2e6fb558a0cc9a4e3c7336eec",
  "logIndex": 37,
  "blockNumber": 76304540,
  "boundBy": "authorization",
  "evidenceKey": "eip155:84532:0x6bfdb4197b545999a38e90e02370c69d85d351f2e6fb558a0cc9a4e3c7336eec:37",
  "orderBinding": "unbound",
  "scope": {
    "proves": [
      "the referenced transfer log exists in the stated block on the stated network and moves the expected amount to the expected payee as of checkedAt"
    ],
    "doesNotProve": [
      "that the transfer belongs to a PayStage quote or order",
      "that the service was delivered",
      "that the payer is any particular party"
    ]
  }
}
```

| Field | Meaning |
|---|---|
| `schema`, `v` | this format |
| `checkedAt` | ISO-8601 UTC time the evidence check ran. An offline replay records its replay time, not a fresh chain read |
| `status` | `settled` · `rejected` · `pending` |
| `reason` | one sentence: why the status is what it is |
| `network` | CAIP-2 chain id of the transfer; `null` when `pending` with no transaction reference |
| `txHash` | lowercase `0x` + 64 hex of the transaction; `null` when `pending` with no transaction reference |
| `logIndex` | the transaction receipt's own `logIndex` of the transfer log (the filter-free receipt index, e.g. `37` = `0x25`), not the position in a filtered list and not another log's index; `null` when `pending` with no transaction reference |
| `blockNumber` | integer block that includes that log; `null` when `pending` with no transaction reference |
| `boundBy` | the mechanism the check matched — `authorization` when an authorization nonce is matched, `amount-only` when only the amount, payee and token match; a mechanism name, not a payer or seller identity; `null` when `pending` with no transaction reference |
| `evidenceKey` | `network + ":" + normalized txHash + ":" + logIndex`; the lookup key for the same evidence; `null` when `pending` with no transaction reference, or when the evidence does not identify a log index |
| `orderBinding` | `unbound` unless a caller-side link exists; the sidecar holds no order, buyer or delivery state |
| `scope` | the honest limits of the record; `proves` is empty when `pending` with no transaction reference |

### Statuses

- **`settled`** — the referenced log exists in the stated block on the stated network and transfers
  the expected amount to the expected payee.
- **`rejected`** — it exists but does not match the expected payment; `reason` says how.
- **`pending`** — the check could not produce an answer (RPC unavailable, receipt not indexed,
  expired fixture). `pending` is not a failed payment and never triggers a retry or a new payment.

### Pending with no reference

When the check cannot name a transaction at all — for example a fixture that carries no `txHash` —
the sidecar is `status: pending` with `network`, `txHash`, `logIndex`, `blockNumber`, `boundBy`
and `evidenceKey` all **`null`** (never zero, never a placeholder hash), a `reason` such as
`missing_tx_hash`, `orderBinding: unbound`, and an empty `scope.proves`. No network call is made
when the transaction reference is missing.

## Rules

1. **The key is the evidence.** `evidenceKey = network + ":" + normalized txHash + ":" + logIndex`.
   Two checks with the same three fields are asking about the same evidence.
2. **Read-only.** A check sends no payment, signs nothing and holds no wallet key. An unavailable
   check leaves the payment state unchanged.
3. **No customer data.** No payer identity, address list, order data or delivery state.
   `orderBinding` is `unbound` unless the caller holds a separate, caller-side link.
4. **No identity claim.** `boundBy` names the mechanism that matched, not the seller.
5. **The receipt is untouched.** The optional `txHash` and `block` settlement facts in
   `receipt.v1.json` stay optional and unsigned; the sidecar carries the check result.
6. **`pending` is not a verdict.** It never replaces or downgrades the signed receipt's verdict.

## Worked example

Public Base Sepolia control, read-only, no wallet: network `eip155:84532`, transaction
`0x6bfdb4197b545999a38e90e02370c69d85d351f2e6fb558a0cc9a4e3c7336eec`, block `76304540`,
transfer log `37` (`0x25`): 1000 atomic USDC to `0x000000000000000000000000000000000000dEaD`,
`status: settled`, `boundBy: authorization`. The same evidence with the expected amount 1001 is
`status: rejected`. The Base Sepolia RPC receipt read on 2026-12-27 has status `0x1` with two logs:
log 36 (authorization) and log 37 (transfer, amount data `0x3e8` = 1000).

## External reference example

An independent, read-only example adapter is maintained outside this repository by BIU:
[biubrave/x402-settlement-verifier](https://github.com/biubrave/x402-settlement-verifier). It is
optional — not part of PayStage's verifier, and not a required dependency or an endorsement.

## What this does not change

`receipt.v1.json`, its schema (`packages/receipt-verify/receipt.v1.schema.json`) and
`@paystage/receipt-verify` keep the shape they have. This sidecar is an additional, separate
object a verifier may carry beside a receipt; adding it is not required to verify the receipt.
