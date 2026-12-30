# RecordSeal API Worker

A Cloudflare Worker (plain ES modules, no runtime dependencies) implementing the
minimal RecordSeal API. **Not deployed**; see [../README.md](../README.md) for status,
the deploy steps and what is not done.

## Routes

| Method | Route | Auth | Cost | Status |
|---|---|---|---|---|
| `GET` | `/health` | none | — | live in the Worker |
| `POST` | `/v1/keys/trial` | none | — | issues a trial key (50 credits, no card) |
| `POST` | `/v1/query/entity` | `Authorization: Bearer rsk_…` | 1 credit | returns an answer + signed `_provenance` |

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
  "_provenance": { "schema": "recordseal.receipt.v1", "…": "…", "signature": { "alg": "HMAC-SHA256", "kid": "hmac-v1", "value": "…" } }
}
```

`status` is `found` | `not-found-in-checked-sources` | `incomplete-coverage`;
`conclusion` is always `null`. The contract is locked in
[schema/answer.v1.schema.json](schema/answer.v1.schema.json) and mirrored by the code
validator in [src/schema.js](src/schema.js) — tests run every response through both.

Errors are JSON `{ "error": { "code", "message" } }`: `400` bad request, `401` missing
or invalid key (with `WWW-Authenticate: Bearer`), `402` `insufficient_credits` (no
top-up URL yet — Stripe is not implemented), `404`, `405`, `503` when the secret or key-store
binding is not configured. A failed request does not spend a credit.

### The receipt (`_provenance`)

`schema: "recordseal.receipt.v1"`, with `rid` (`rsr_…`), `iss: "recordseal.app"`,
`iat`/`exp` (24 h), `subject`, `answer_sha256`, `sources[]` (each with its compact
`licence_check`), `coverage`, a receipt-level `licence_check`, and
`signature: { alg: "HMAC-SHA256", kid, value }`.

- `answer_sha256` is the SHA-256 of the canonical JSON of the `answer` object.
- The signature is HMAC-SHA256 over the canonical JSON of the receipt with its
  `signature` field removed. Canonical JSON: object keys sorted, no whitespace, the
  `JSON.stringify` form of numbers and strings ([src/canonical.js](src/canonical.js)).
- Verification is done by a secret holder with
  `verifyReceipt(receipt, answer, secret)` in [src/receipt.js](src/receipt.js) — tests
  cover the good signature, a tampered field, a wrong secret, a wrong answer digest and
  an expired receipt.
- **HMAC is symmetric.** This is not a publicly verifiable signature and there is no
  JWKS; the plan's Ed25519/JWS signer is the next step. The signature proves the issuer
  signed the payload, not that the sources are true or complete.
- `licence_check` reports `no-sources-checked` with `sources: []` today. The licence
  gate ([src/licence.js](src/licence.js)) refuses a contributing source whose licence is
  missing, not commercial-use, not redistributable, expired or without a terms hash;
  there is no `recordseal_license_checks` table yet, so no source contributes.

## Storage

A Durable Object namespace bound as `RECORDSEAL_KEYS` holds one object per key
(`idFromName(sha256(key))`), and each object stores one account record keyed
`key:<sha256(key)>`. No plaintext key is stored. The credit spend runs inside a
Durable Object storage transaction (`KeyStore.consume`), so two concurrent queries
cannot both spend the last credit; a zero balance returns `402` without signing.
The object is single-threaded per key, which is the atomicity boundary.

## Run and test

```sh
npm install
printf 'RECORDSEAL_RECEIPT_SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npx wrangler dev            # http://127.0.0.1:8787
npm test                    # 24 tests, Node's test runner, no network
npm run smoke               # against a running dev server; spends one trial credit
```

`.dev.vars` is gitignored; never commit it. `wrangler.toml` declares the `KeyStore`
Durable Object and its `v1` migration; no separate namespace id has to be created
before a deploy. See [../README.md](../README.md).
