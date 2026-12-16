# Verdict receipt — format, and two vectors you can check

A PayStage receipt binds a decision to the inputs that produced it, so a third party can
answer three questions without trusting us: *what was decided, over what, and when.*

Everything below is generated from the implementation in `apps/hosted/src/receipt.ts`, not
described from it. If the vectors stop matching, the format changed and this document is
wrong — that is the point of having them.

## Format

```json
{
  "v": 1,
  "issuer": "paystage",
  "issued_at": "2026-11-12T00:00:00.000Z",
  "service": { "name": "@paystage/hosted", "version": "unknown" },
  "verdict": { "decision": "pay", "reasons": [], "summary": "Decision: pay." },
  "request_sha256": "37172a4f…",
  "policy_sha256": "49f9c17b…",
  "signed": true,
  "alg": "ECDSA-P256-SHA256",
  "key_id": "paystage-receipt-v1",
  "signature": "base64url…"
}
```

| Field | Meaning |
|---|---|
| `v` | receipt format version. Bump only for a breaking change |
| `issued_at` | ISO-8601 UTC, when the verdict was computed |
| `service` | the build that produced it |
| `verdict` | `decision` is `pay` / `review` / `do_not_pay`; `reasons` are the rule texts |
| `payment` | optional terms the verdict was issued for: `scheme`, `network`, `asset`, `amount` (atomic), `payee` |
| `payment_digest` | optional signed digest of those terms (#443); lowercase 64-hex without `0x` |
| `request_sha256` | SHA-256 over the **canonical** request, lowercase hex |
| `policy_sha256` | SHA-256 over the **canonical** policy, lowercase hex |
| `signed` | `false` means no key was configured. Never a placeholder signature |

### Canonicalisation

JSON with **recursively sorted keys**, no insignificant whitespace, `undefined` omitted.
Two implementations must produce identical bytes or the digest is not reproducible.

```
canonical({"b":1,"a":[2,{"d":3,"c":4}]})  ==  {"a":[2,{"c":4,"d":3}],"b":1}
```

### What the signature covers

The **payload** — every field above except `signed`, `alg`, `key_id`, `signature`. Sign the
canonical form of the payload; verify against the same. `alg` is `ECDSA-P256-SHA256`, and
the key is published at `https://api.paystage.xyz/.well-known/paystage-receipt-key.json`.

### `payment_digest` — the payment the verdict covers (#443)

When the challenge carries payment terms, the receipt binds them twice: the `payment` block above,
and `payment_digest` inside the signed payload. The digest is

```
SHA-256( canonical JSON of {
  domain: "paystage.payment-terms.v1",
  scheme, network, asset, amount, payee
} )
```

with `scheme`/`network` lowercased, addresses lowercased, and the atomic `amount` normalised
through `BigInt` to a decimal string. It is lowercase 64-hex **without** `0x`. The one
implementation is `paymentTermsDigest` in `packages/preflight/src/payment-digest.ts`, imported by
both the receipt builder and `@paystage/x402-guard/signer`; a verifier can reproduce it from the
receipt's `payment` block.

It is **not** the EIP-712 `hashTypedData` digest of the authorization the account will sign. A 402
challenge does not carry the EIP-3009 `nonce`, `from` or validity window, so the gate cannot know
them before the client signs; a digest over invented values is one the adapter could never
reproduce. It binds the amount, payee, asset, network and scheme — not the nonce, payer or validity
period, and not the fact that a payment settled.

The field is optional. A receipt issued without known terms, or before the field existed, is still
valid; the signer adapter treats a digest-less receipt as not an approval and refuses to sign.

### `prev` — the hash chain (#171)

A receipt may carry `prev` **inside the signed payload**:

| Value | Meaning |
|---|---|
| `"genesis"` | the first receipt this issuer produced |
| 64 lowercase hex | SHA-256 of the previous receipt's canonical signed payload |
| absent | pre-chain: issued before chaining existed, or by an issuer with no stored chain head |

The receipt id used by the chain is SHA-256 over the canonical payload with the signature fields
(`signed`, `alg`, `key_id`, `signature`) stripped. `prev` names that id. A verifier does not need
any ordering assumption: the link is signed, and a list is walked from its first link.

```sh
npx -y -p @paystage/mcp paystage-verify --chain receipts.json
# JSON array, or one JSON receipt per line (JSONL)
```

The walk reports the **first gap by index**, with the receipt ids either side and, when the claim
names a real digest, the id of the missing receipt. Exit 0 is a complete chain; exit 8 is a gap
(missing, reordered, or a list that starts mid-chain); exit 1 is a receipt that fails its own
signature. A lone receipt is **not** walked: `paystage-verify receipt.json` returns exactly the
same verdicts as before, whether or not it carries `prev`.

What a hash chain proves: no interior receipt was removed or reordered in **this list**. What it
cannot prove by itself: that the first or last entry is the real start or end of the issuer's
history — that needs the head or tail committed somewhere outside the list. A missing `prev` is
treated as pre-chain, never as invalid.

The hosted Worker is stateless and stores no per-issuer chain head, so it does **not** emit `prev`;
two live receipts from it are not an ordered chain. A stateful issuer supplies `prev` explicitly
from its stored head (`buildReceipt({ prev })`), and must not present an inferred ordering.

### That document is a key SET, not a key

```json
{ "keys": [ { "kty": "EC", "crv": "P-256", "x": "…", "y": "…",
              "kid": "paystage-receipt-v1", "use": "sig", "alg": "ES256" } ] }
```

`kid` is what a receipt's `key_id` refers to, and a verifier **selects by it** rather than assuming one key
exists. Rotation is then additive: a new key is appended, old receipts keep verifying because they name the
key that signed them, and a receipt naming a `kid` the issuer no longer publishes is `unverifiable` — a
refusal, not a guess at which key was meant.

The older single-key document at `/v1/public/receipt-key.json` still answers, and now carries `keys` as well,
so a verifier written against it keeps working while it migrates.


### `service.version`, and a placeholder that read like provenance

Until 2026-11-12 this field was `0.0.0` on **every live receipt**: the only production call
site never passed a version, and the default was a placeholder that looked like a version
number. No test read the field, so nothing caught it.

It now comes from `PAYSTAGE_SERVICE_VERSION` (set in `wrangler.toml`), and the default is the
word `unknown` — a value that cannot be mistaken for a release. The vectors below are
generated with no override, which is why they show `unknown`; a deployed instance shows its
own build.

## Vector 1 — an allowed payment

**Request** (canonical, exactly this string):

```json
{"accepts":[{"amount":"2000","asset":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913","maxTimeoutSeconds":300,"network":"eip155:8453","payTo":"0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE","scheme":"exact"}],"x402Version":2}
```

**Policy** (canonical):

```json
{"allowed_networks":["eip155:8453"],"allowed_pay_to":["0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE"],"max_amount":{"asset":"USDC","decimals":6,"value":"0.05"},"max_timeout_seconds":300,"unknown_payee":"deny","version":1}
```

**Expected receipt:**

```json
{
  "v": 1,
  "issuer": "paystage",
  "issued_at": "2026-11-12T00:00:00.000Z",
  "service": { "name": "@paystage/hosted", "version": "unknown" },
  "verdict": { "decision": "pay", "reasons": [], "summary": "Decision: pay." },
  "request_sha256": "37172a4ff969ab46b7b4ef4735c7f41b9f10740f3821faf7a67b2bdf9342ff2f",
  "policy_sha256": "49f9c17bea2410e4a187ca1593cbdd4a5ff8e260fd280f44c10114d52fcf7bfb",
  "signed": false
}
```

Check it without our code:

```sh
printf '%s' "$CANONICAL_REQUEST" | sha256sum
# 37172a4ff969ab46b7b4ef4735c7f41b9f10740f3821faf7a67b2bdf9342ff2f  -
```

**The canonical form carries no trailing newline — use `printf '%s'`, not `echo`.** `echo`
appends `\n`, and the digest becomes `67591b35…` instead of `37172a4f…`. Same bytes, one
character different, and a reproducer who reaches for `echo` will conclude this document is
wrong rather than the input. This is the single most likely way to "fail" to reproduce a
correct receipt.

## Vector 2 — a denied payment

Same policy, same amount, **wrong payee** (`0x1111…1111`). The interesting property: the
policy digest is **unchanged** because the policy did not change. Only the request digest
moves.

```json
{
  "v": 1,
  "issuer": "paystage",
  "issued_at": "2026-11-12T00:00:00.000Z",
  "service": { "name": "@paystage/hosted", "version": "unknown" },
  "verdict": {
    "decision": "do_not_pay",
    "reasons": ["payTo 0x1111111111111111111111111111111111111111 not in allowed_pay_to (deny)"],
    "summary": "Decision: do_not_pay."
  },
  "request_sha256": "480300b1712bb50c30c8c89803cbf17a4ccc9d28193741612586ac1163e2a6ee",
  "policy_sha256": "49f9c17bea2410e4a187ca1593cbdd4a5ff8e260fd280f44c10114d52fcf7bfb",
  "signed": false
}
```

## Handing a receipt to another agent — `receipt.v1.json`

A receipt that needs our helper to read does not travel. `@paystage/receipt-verify` emits a
self-contained **portable receipt artifact v1** (`receipt.v1.json`) carrying the signed receipt payload,
the ES256 signature, the embedded public JWK, the verdict and payment terms, optional settlement fields
(`txHash`, `block`), and a `verify` command that runs with Node 20+ and no PayStage code. The schema is
documented beside the package: [`packages/receipt-verify/RECEIPT-V1.md`](../../packages/receipt-verify/RECEIPT-V1.md)
and [`receipt.v1.schema.json`](../../packages/receipt-verify/receipt.v1.schema.json). mint402's paid-data
handoff links that schema on its paid responses.

The artifact proves the **verdict and the payment terms**; it does **not** certify the seller's identity.
Settlement fields are only evidence after you check them against the chain.

## Verifying a signed receipt

```sh
npx -y -p @paystage/mcp paystage-verify receipt.json
```

Exit codes are distinct on purpose, so a script can tell *forged* from *could not check*:

| Exit | Verdict | Means |
|---|---|---|
| 0 | `signed-and-valid` | signature verifies against the published key |
| 1 | `invalid` | signature present and does not verify — treat the receipt as forged |
| 2 | `unsigned` | no signature was produced; the digest is still checkable |
| 3 | `unverifiable` | the key could not be fetched. **Not** the same as valid |

Collapsing 3 into 0 would overstate what we know, which is why it has its own code.

## What this format does not prove

- **That the verdict was correct.** A receipt proves what we decided and over which inputs;
  it does not prove the policy was wise or the drainer list complete.
- **That the payment happened.** Settlement is a separate event on chain.
- **Who called us.** No caller identity is bound into the payload by design — we do not
  collect it, so we cannot attest to it.

## Mapping to the Evidence Chain RFP (wg-identity #49)

Written 2026-11-29 in answer to [x402-foundation/wg-identity#49](https://github.com/x402-foundation/wg-identity/issues/49),
which asks for criteria declared before the transaction, an indeterminate default, and a verdict a third party can
recompute. Three of its determinations map onto fields in this receipt; the rest we do not cover, and say so.

| RFP requirement | Its determination | This receipt's field | Reproducible by a stranger? |
|---|---|---|---|
| 4.4.1, 4.4.3 | the verdict, and the clause that decided it | `verdict.decision` (`pay` / `review` / `do_not_pay`) and `verdict.reasons` (rule texts) | yes — the reasons are the names of rules that fired, and the payload is signed |
| 4.2.2, 4.2.3, 4.3.1, 4.7.1 | was the purchase within the Principal's authority | `policy_sha256` (the policy that decided), plus `payment` / `payment_digest` for the terms it decided over | yes for *which policy and which terms*; the policy is supplied by the caller, so "within authority" is checkable against it |
| UC1.7 | is the buyer eligible for a gated resource | not covered — eligibility is not a field we record; our decision is about the payment, not the buyer | no |
| 4.6.8, 4.6.9 | does the payment, with tax, fit the limit | `payment.amount` and the `max_amount` rule in the policy that produced `policy_sha256` | partially — we check the amount against the policy, we do not model tax |
| S7, UC3.1 | did delivery meet predeclared criteria | not covered — the receipt covers the authorisation, not the delivery | no |
| UC15 | hold, release or return from an unresolved payer | not covered | no |

**The indeterminate default** is `review`, not `pay`: an unknown payee under `unknown_payee: "review"` produces a verdict that
does not settle, and `pay` is never the default for anything the policy did not name.

**What a stranger needs to recompute**: the request, the policy, and the key at
`https://api.paystage.xyz/.well-known/paystage-receipt-key.json`. Canonicalisation is recursively sorted JSON with no
insignificant whitespace, so two implementations produce identical bytes or the digest is not reproducible.
