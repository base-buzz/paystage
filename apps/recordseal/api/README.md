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
top-up URL yet — Stripe is not implemented), `404`, `405`, `503` when the secret or KV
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

### Answer synthesis layer

`POST /v1/query/entity` synthesises its answer through
[`src/synthesis.js`](src/synthesis.js) over records supplied by an optional
`RECORDSEAL_RETRIEVER` binding (a function, an object with `retrieve(subject)`, or an
array). Without the binding the answer is the honest empty `incomplete-coverage`
response described above.

- **Reranking** — when `RECORDSEAL_RAPIDS_URL` is configured, retrieved record texts are
  POSTed to the NVIDIA RAPIDS cuDF reranking microservice
  (`RECORDSEAL_RAPIDS_API_KEY` optional) and its scores order the records. If it is not
  configured or fails, deterministic local lexical/confidence reranking is used and the
  limitation is recorded.
- **Synthesis** — when `RECORDSEAL_NIM_API_KEY` is configured, claims are requested from
  the NVIDIA NIM OpenAI-compatible chat endpoint (`RECORDSEAL_NIM_URL`, default
  `https://integrate.api.nvidia.com/v1/chat/completions`; `RECORDSEAL_NIM_MODEL` is
  required when the key is set). A NIM
  claim is accepted only when its `source_id` names a contributing retrieved record;
  every other claim is dropped. Without NIM the claims are extracted deterministically
  from the records' own facts, and the limitation says so.
- **Provenance** — every fact carries `source_id` (joining
  `_provenance.sources[].source_id`) plus `source_class`, `retrieved_at` and
  `match_confidence`. Every contributing source must clear the licence gate; a rejected
  source's facts are never served and its source class stays unchecked.
- **Status** — if any requested source class is not in `checked_sources`, `answer.status`
  is `incomplete-coverage` even when other sources returned facts. `found` and
  `not-found-in-checked-sources` are only used when every requested source was checked.

## Storage

A Workers KV namespace bound as `RECORDSEAL_KEYS` holds one record per key, keyed
`key:<sha256(key)>`. No plaintext key is stored. Credits are read-modify-written on
every query; KV is eventually consistent across locations, so concurrent queries can
over-spend the trial. Fine for 50 free credits; move to D1/a Durable Object before this
is a paid product.

## Run and test

```sh
npm install
printf 'RECORDSEAL_RECEIPT_SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npx wrangler dev            # http://127.0.0.1:8787
npm test                    # 22 tests, Node's test runner, no network
npm run smoke               # against a running dev server; spends one trial credit
```

`.dev.vars` is gitignored; never commit it. `wrangler.toml` has placeholder KV ids
(all zeros) that must be replaced from `wrangler kv namespace create RECORDSEAL_KEYS`
before a deploy. See [../README.md](../README.md).
