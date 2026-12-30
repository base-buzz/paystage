# RecordSeal API Worker

A Cloudflare Worker (plain ES modules, no runtime dependencies) implementing the
minimal RecordSeal API. **Not deployed**; see [../README.md](../README.md) for status,
the deploy steps and what is not done.

## Routes

| Method | Route | Auth | Cost | Status |
|---|---|---|---|---|
| `GET` | `/health` | none | — | live in the Worker |
| `GET` | `/.well-known/recordseal-receipt-key.json` | none | — | public Ed25519 JWKS for receipt verification |
| `POST` | `/v1/keys/trial` | none | — | issues a trial key (50 credits, no card) |
| `POST` | `/v1/query/entity` | `Authorization: Bearer rsk_…` | 1 credit | returns an answer + Ed25519 JWS `_provenance` |

Not implemented: `/v1/synthesize`, `/v1/bounty`, `/v1/watchdogs`. `/health` names them
in `not_implemented` rather than pretending the surface is complete.

### `POST /v1/keys/trial`

```sh
curl -s http://127.0.0.1:8787/v1/keys/trial \
  -H 'content-type: application/json' \
  -d '{"email":"agent@example.com","use_case":"commercial real estate underwriting"}'
```

`201` → `{ "api_key": "rsk_…", "key_prefix": "rsk_…", "credits": 50,
"credits_granted": 50, "created_at": "…", "trial": true }`. The key is shown once;
the store keeps only its SHA-256. `email` and `use_case` are optional (`email` is
validated when present and is not stored). There is no rate limit or per-email limit
in this build.

### `POST /v1/query/entity`

```sh
curl -s http://127.0.0.1:8787/v1/query/entity \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $KEY" \
  -d '{"entity":"parcel","id":"3924181007","jurisdiction":"US-CO-Larimer"}'
```

`entity` is one of `parcel`, `company`, `entity`, `address`; `id` is required;
`jurisdiction` is optional. The request is validated before a credit is spent.

**Today the answer is always an honest empty one** — no source is ingested, so:

```json
{
  "schema": "recordseal.answer.v1",
  "answer": {
    "status": "incomplete-coverage",
    "facts": [],
    "conclusion": null,
    "coverage": {
      "checked_sources": [],
      "unchecked_sources": ["property", "court", "traffic", "sanctions", "registry"],
      "limitations": ["No data source is ingested yet; ...", "..."]
    }
  },
  "credits_used": 1,
  "credits_remaining": 49,
  "_provenance": { "schema": "recordseal.receipt.v1", "…": "…", "jws": "…", "signature": { "alg": "EdDSA", "kid": "recordseal-receipt-v1", "value": "…" } }
}
```

`status` is `found` | `not-found-in-checked-sources` | `incomplete-coverage`;
`conclusion` is always `null`. The contract is locked in
[schema/answer.v1.schema.json](schema/answer.v1.schema.json) and mirrored by the code
validator in [src/schema.js](src/schema.js) — tests run every response through both.

Errors are JSON `{ "error": { "code", "message" } }`: `400` bad request, `401` missing
or invalid key (with `WWW-Authenticate: Bearer`), `402` `insufficient_credits` (no
top-up URL yet — Stripe is not implemented), `404`, `405`, `503` when the signing key
or KV binding is not configured, or `licence_check_failed` when a contributing source
has no approved licence row (the error names the blockers and `review_reopened`). A
failed request does not spend a credit.

### The receipt (`_provenance`)

`schema: "recordseal.receipt.v1"`, with `rid` (`rsr_…`), `iss: "recordseal.app"`,
`iat`/`exp` (24 h), `subject`, `answer_sha256`, `sources[]` (each with its compact
`licence_check`), `coverage`, a receipt-level `licence_check`, `jws` and
`signature: { alg: "EdDSA", kid, value }`.

- `answer_sha256` is the SHA-256 of the canonical JSON of the `answer` object.
- The signature is Ed25519 over the compact JWS signing input
  `base64url(protected).base64url(payload)`, where `protected` is canonical JSON
  `{ "alg": "EdDSA", "kid": "<kid>" }` and `payload` is the canonical JSON of the
  receipt without its `signature` and `jws` fields. Canonical JSON: object keys sorted,
  no whitespace, the `JSON.stringify` form of numbers and strings
  ([src/canonical.js](src/canonical.js)). `signature.value` mirrors the JWS signature
  segment. The public JWKS is at `GET /.well-known/recordseal-receipt-key.json`.
- Verification is public: fetch the JWKS and call
  `verifyReceipt(receipt, answer, jwks)` in [src/receipt.js](src/receipt.js). It checks
  the compact JWS and Ed25519 signature, that the JWS payload is the canonical outer
  payload, `iss`/`exp`, the answer digest and every compact `licence_check`. Tests cover
  good signatures, tampered payloads, wrong keys, unknown `kid`, non-`EdDSA` `alg`, a
  wrong answer digest, an expired receipt and malformed licence summaries.
- **The signature proves the issuer signed the payload, not that the sources are true
  or complete.**
- The licence gate ([src/licence.js](src/licence.js)) is fail-closed and runs before a
  credit is spent or a receipt is signed. Every contributing source must carry a
  compact `licence_check` (licence id, version, terms hash, permits, expiry status) and
  the authoritative row (`RECORDSEAL_LICENCES` KV, key `licence:<licence_id>`) must be
  `approved`, unexpired, inside its review date, permit commercial use and
  redistribution, and match the compact summary. A missing row, unclear or unapproved
  status, expired/past-review row, permit mismatch or terms-hash change blocks with
  `503 licence_check_failed` and spends nothing. A terms-hash change reports
  `review_reopened: true`; `reopenReviewOnTermsChange(row, observedHash)` returns the
  row as `needs_review` for persistence. No licence rows exist in this deployment yet,
  so no source can contribute and the receipt says `no-sources-checked`.

## Storage

A Workers KV namespace bound as `RECORDSEAL_KEYS` holds one record per key, keyed
`key:<sha256(key)>`. No plaintext key is stored. Credits are read-modify-written on
every query; KV is eventually consistent across locations, so concurrent queries can
over-spend the trial. Fine for 50 free credits; move to D1/a Durable Object before this
is a paid product.

An optional Workers KV namespace bound as `RECORDSEAL_LICENCES` holds licence rows,
keyed `licence:<licence_id>`. With no binding (or no row), every contributing source
fails the gate closed; an empty source list still passes as `no-sources-checked`.

## Run and test

```sh
npm install
# Generate a throwaway Ed25519 signing key (PKCS#8 DER, base64) for local dev only.
printf 'RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8=%s\n' \
  "$(openssl genpkey -algorithm ED25519 -outform DER | base64 -w0)" > .dev.vars
npx wrangler dev            # http://127.0.0.1:8787
npm test                    # 30 tests, Node's test runner, no network
npm run smoke               # against a running dev server; verifies receipt against JWKS
```

`.dev.vars` is gitignored; never commit it. `wrangler.toml` has placeholder KV ids
(all zeros) that must be replaced from `wrangler kv namespace create RECORDSEAL_KEYS`
before a deploy. See [../README.md](../README.md).
