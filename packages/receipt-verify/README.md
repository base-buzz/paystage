# @paystage/receipt-verify

Verify a PayStage verdict receipt **without installing the server**. Two inputs: the receipt, and a fetch of the published JWKS. No keys, no signing, no `@paystage/mcp`.

A receipt says a decision was made, over these inputs, at this time. This package is the path that turns that sentence into something a third party can check: parse the receipt, select the signing key by `kid` from the published key set, verify the ES256 signature, then check expiry and — when you supply the payment in front of you — the payment binding. It returns the same verdict shape as `@paystage/mcp`'s `verifyReceipt`, so the status strings are not a second vocabulary.

## Usage

```js
import { verifyReceipt } from "@paystage/receipt-verify";

const receipt = await (await fetch("https://api.paystage.xyz/v1/evaluate_mcp_payment", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ payment_required, policy }),
})).json().then((body) => body.receipt);

const verdict = await verifyReceipt(receipt, {
  // Optional: check that this receipt is about the payment you are holding.
  payment: { scheme, network, asset, amount, payee },
});

if (verdict.ok) {
  console.log(verdict.status, verdict.verdict); // "signed-and-valid" pay | review | do_not_pay
} else {
  console.log(verdict.status, verdict.reason);
}
```

The key is fetched from `https://api.paystage.xyz/.well-known/paystage-receipt-key.json`. Override `keyUrl` to pin a copy, or pass `jwk` to verify against a key you already hold; `key_source` in the result says which was used.

```js
// Fully offline: supply the key yourself.
const verdict = await verifyReceipt(receipt, { jwk });
```

## Verdict statuses

| status | `ok` | meaning |
|---|---|---|
| `signed-and-valid` | `true` | signature proves the payload; expiry and payment binding passed |
| `invalid` | `false` | bad signature, unsupported version, bad `alg`, malformed timestamp or signature |
| `expired` | `false` | signed and genuine, but `expires_at` has passed |
| `payment-mismatch` | `false` | genuine, but it is about a different payment (or predates binding) |
| `stale` | `false` | genuine, but older than the `maxAgeSeconds` bound you set |
| `inputs-mismatch` | `false` | genuine, but its digests do not cover `expectedRequest` / `expectedPolicy` |
| `unsigned` | `false` | no signature, so it cannot prove who decided it |
| `unverifiable` | `false` | the key could not be fetched, or the receipt names a `kid` the issuer does not publish |

An unknown `kid` fails closed: it is `unverifiable`, never a guess at another key. This verifier is ES256-only (ECDSA P-256 + SHA-256); it rejects any other key or receipt algorithm rather than following the issuer to a new one silently.

## Receipt lifecycle

A refund and a void are separate signed statements in the same receipt envelope, each naming the
original receipt by digest. `verifyChain()` checks the whole chain offline: signatures, legal state
order, and the arithmetic (`captured − refunded = remaining`). A refund larger than what remains is
`amount-exceeds-captured`; a second full refund is `already-refunded`. The five-minute seller page is
[`docs/specs/receipt-lifecycle.md`](../../docs/specs/receipt-lifecycle.md).

```js
import { verifyChain } from "@paystage/receipt-verify";
const chain = await verifyChain({ receipt }, refundStatements, { keys: publishedJwks.keys });
if (!chain.ok) console.log(chain.status, chain.reason); // never throws
```

## The issuer attested; the chain may confirm

A captured statement is signed by the issuer, so verifying it proves **the issuer said** a
transaction settled — not that the transaction did. `verifySettlement(receipt, captured)` reports
that distinction directly. By default it is offline and returns `attestation: "issuer"` with
`settlement: "unchecked"`: no RPC, no explorer, nothing beyond the signature check. Pass an injected
`chain` reader to escalate — it reads the statement's `tx` and compares the **amount** with the
captured figure and the **asset** and **payee** with the receipt's payment terms, returning
`settlement: "confirmed"`, `"mismatch"` (with `mismatched` naming each field), or `"unverified"` when
the RPC cannot answer. The chain read is opt-in, and no RPC is bundled or called without a reader; a
failed read is `unverified`, never `valid`.

```js
import { verifySettlement } from "@paystage/receipt-verify";
const settlement = await verifySettlement(receipt, captured, {
  keys: publishedJwks.keys,
  // Optional escalation: any function that returns { amount, asset, payee } for a tx hash.
  chain: async (transaction) => readTransaction(transaction),
});
if (settlement.settlement === "confirmed") console.log("the chain agrees");
```

If you have no keyless RPC for the chain, do not guess: print `https://basescan.org/tx/<tx>` (Base)
or the matching explorer and check the three fields by hand.


## Refund promise convention (#1163)

A seller may publish a signed promise of what a buyer can ask for after an x402 payment at
`https://<host>/.well-known/x402-refund`, with its key set at `/.well-known/x402-refund-keys.json`.
`verifyRefundPromise()` checks the schema, ES256 signature, scope and clock and returns named failures
(`unsigned`, `tampered`, `malformed`, `unverified`, `expired`, `scope-mismatch`) rather than throwing.
It is a convention, not custody: nothing is held, and a verified signature proves who signed the promise,
not that the seller will pay. The draft and schema are in
[`docs/specs/refund-convention.md`](../../docs/specs/refund-convention.md) and
[`docs/specs/refund-convention.schema.json`](../../docs/specs/refund-convention.schema.json); the CLI
checker is `scripts/check-refund-convention.mjs`.

```js
import { verifyRefundPromise } from "@paystage/receipt-verify";
const checked = await verifyRefundPromise(promise, {
  keyUrl: "https://api.example.com/.well-known/x402-refund-keys.json",
  expectedHost: "api.example.com",
  expectedPayee: "0x…",
});
```

## Portable receipt artifact — `receipt.v1.json`

A receipt that needs this package to read does not travel. `emitReceiptArtifact()` builds
a self-contained hand-off document: the signed payload, the signature, the embedded public
JWK, the verdict and payment facts, optional settlement fields, and a `verify` command that
runs with Node 20+ alone — no `@paystage/*` package installed.

```js
import { emitReceiptArtifact, renderReceiptArtifactMarkdown } from "@paystage/receipt-verify";

const artifact = await emitReceiptArtifact(receipt, { jwk: publishedJwk });
console.log(JSON.stringify(artifact, null, 2));       // receipt.v1.json
console.log(renderReceiptArtifactMarkdown(artifact)); // Markdown for hand-off
```

The schema is [`receipt.v1.schema.json`](receipt.v1.schema.json) and the full field reference,
the standalone algorithm and its limits are in [`RECEIPT-V1.md`](RECEIPT-V1.md). The short
version: the artifact proves the **verdict and the payment terms**; it does **not** certify
the seller's identity, and `txHash`/`block` are only settlement evidence if you check them on
chain. The emitted `verify.command` fails on any tampered field, not only on a broken signature.

## Tests

```sh
npm test -w @paystage/receipt-verify
```

Tests are offline: throwaway keys are generated in-process and the JWKS response is stubbed. One fixture is a real receipt captured from the live hosted endpoint, verified against a snapshot of the published JWKS with the clock pinned just after issue.

MIT.
