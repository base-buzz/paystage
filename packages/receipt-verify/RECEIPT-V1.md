# Portable receipt artifact v1 — `receipt.v1.json`

A PayStage verdict receipt is useful to another agent only if that agent can read and
check it **without installing this package**. `emitReceiptArtifact()` in
`@paystage/receipt-verify` produces a single `receipt.v1.json` that carries:

- the exact signed receipt payload,
- the ES256 signature and the public JWK that verifies it (so no key fetch is needed),
- the human-facing verdict, payment terms, challenge hash and issue time,
- optional settlement facts (`txHash`, `block`), and
- a `verify` command that runs with Node 20+ alone — no `@paystage/*` dependency.

The JSON Schema is [`receipt.v1.schema.json`](receipt.v1.schema.json).

```js
import { emitReceiptArtifact, renderReceiptArtifactMarkdown } from "@paystage/receipt-verify";

const artifact = await emitReceiptArtifact(receipt, {
  jwk: publishedJwk,                 // public EC P-256 JWK; private fields are refused
  keyUrl: "https://api.paystage.xyz/.well-known/paystage-receipt-key.json",
  settlement: { txHash: "0x…", block: 123456 }, // optional; not covered by the receipt signature
  verifierAddress: null,             // optional; never inferred and never a seller-identity claim
});

const json = JSON.stringify(artifact, null, 2);   // save as receipt.v1.json
const markdown = renderReceiptArtifactMarkdown(artifact);
```

## Shape

```json
{
  "schema": "paystage.receipt.v1",
  "v": 1,
  "issuedAt": "2026-11-20T12:00:00.000Z",
  "challengeHash": "a…64 hex…",
  "payTo": "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
  "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "amount": "1000",
  "network": "eip155:8453",
  "txHash": null,
  "block": null,
  "verifier": {
    "address": null,
    "keyId": "paystage-receipt-v1",
    "alg": "ES256",
    "keyUrl": "https://api.paystage.xyz/.well-known/paystage-receipt-key.json",
    "publicKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…", "kid": "paystage-receipt-v1" },
    "keyFingerprint": "sha256:…64 hex…"
  },
  "verdict": { "decision": "pay", "reasons": [], "summary": "Decision: pay." },
  "signature": "base64url …",
  "signedPayload": { "v": 1, "issuer": "paystage", "…": "the exact signed receipt payload" },
  "verify": {
    "filename": "receipt.v1.json",
    "command": "node --input-type=module -e '…' receipt.v1.json"
  },
  "scope": { "proves": ["…"], "doesNotProve": ["…"] }
}
```

| Field | Meaning |
|---|---|
| `schema`, `v` | `"paystage.receipt.v1"` and `1`; bump `v` only for a breaking change |
| `issuedAt` | the receipt's `issued_at` (ISO-8601 UTC) |
| `challengeHash` | the receipt's `request_sha256` — SHA-256 of the canonical evaluation request |
| `payTo` | the signed payment block's `payee`; the payment recipient, **not a seller-identity claim** |
| `asset`, `amount`, `network` | the signed payment block's terms; `amount` is atomic units as a decimal string |
| `txHash`, `block` | optional settlement facts; `null` when not supplied. Not covered by the verdict signature unless the issuer put them inside the signed payload — check them on-chain |
| `verifier.keyId` | the receipt's `key_id` (falling back to the JWK's `kid`) |
| `verifier.alg` | `"ES256"` (ECDSA P-256 + SHA-256) |
| `verifier.keyUrl` | where the key was published, for provenance only |
| `verifier.publicKey` | the embedded public JWK; verification needs no network fetch |
| `verifier.keyFingerprint` | `sha256:` + SHA-256 over `canonicalize(publicKey)` |
| `verifier.address` | optional address supplied by the issuer/caller; `null` unless supplied, never derived |
| `verdict` | the signed verdict (`decision` is `pay` / `review` / `do_not_pay`, plus `reasons` and optional `summary`) |
| `signature` | ES256 signature over `canonicalize(signedPayload)`, base64url raw `r‖s` |
| `signedPayload` | the exact signed receipt payload: every receipt field except `signed`, `alg`, `key_id`, `signature` |
| `verify.command` | a single Node 20+ command that verifies the saved artifact with no PayStage code |
| `scope` | what the artifact proves and does not prove, carried with the document |

## Verification with no PayStage code

Save the artifact as `receipt.v1.json` and run the command in `verify.command`:

```sh
# Paste artifact.verify.command, or run the same shape yourself:
node --input-type=module -e '<the embedded script>' receipt.v1.json
```

The embedded script:

1. checks `schema === "paystage.receipt.v1"` and `v === 1`;
2. reads `verifier.publicKey`, refuses a non-ES256-P-256 key or a private JWK component;
3. canonicalises `signedPayload` (recursively sorted keys, no insignificant whitespace,
   `undefined` omitted) and verifies `signature` with WebCrypto `ECDSA` / `SHA-256`;
4. checks that `issuedAt`, `challengeHash`, `verdict`, `payTo`, `asset`, `amount` and
   `network` all match `signedPayload`, so editing a convenience field cannot ride a
   valid signature;
5. checks `verifier.keyFingerprint` against `verifier.publicKey` when present.

It prints JSON on stdout and exits `0` only when every check passes:

```json
{ "ok": true, "status": "signed-and-valid", "verdict": "pay", "issuedAt": "2026-11-20T12:00:00.000Z", "keyId": "paystage-receipt-v1" }
```

On any failure it prints `{ "ok": false, "status": "invalid", "reason": "…" }` and exits `1`.

The standalone command checks authenticity and internal consistency. **Expiry is a
separate freshness decision**: if you are acting on the verdict now, compare
`signedPayload.expires_at` (or the receipt's own TTL) with your clock; an old receipt
still proves what was decided then.

## What this proves — and what it does not

- **Proves:** the signed receipt payload is authentic for the embedded public key, and
  the verdict, payment terms, challenge hash and issue time above match that payload.
- **Does not prove the seller's identity.** `payTo` is a payment term from the challenge;
  the artifact never certifies who controls that address or who the counterparty is.
- **Does not prove the verdict was right** or the policy behind it was wise.
- **Does not prove settlement** unless `txHash`/`block` are checked against the chain,
  and those fields are not covered by the verdict signature unless the issuer signed
  them into `signedPayload`.
- **Does not prove delivery** or the quality of the paid data.

The receipt proves the payment terms and the verdict; it does not certify a counterparty.
