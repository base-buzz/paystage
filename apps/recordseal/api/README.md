# RecordSeal API Worker

A Cloudflare Worker (plain ES modules, no runtime dependencies) implementing the
minimal RecordSeal API. **Not deployed**; see [../README.md](../README.md) for status,
the deploy steps and what is not done.

## Routes

| Method | Route | Auth | Cost | Status |
|---|---|---|---|---|
| `GET` | `/health` | none | — | live in the Worker |
| `GET` | `/.well-known/recordseal-receipt-key.json` | none | — | public Ed25519 JWKS for receipt verification |
| `GET` | `/v1/catalog` | none | — | public catalogue manifest rows, paginated (`limit`, `offset`) |
| `POST` | `/v1/keys/trial` | none | — | issues a trial key (50 credits, no card) |
| `GET` | `/v1/credits/balance` | `Authorization: Bearer rsk_…` | — | reads this key's balance and ledger |
| `POST` | `/v1/credits/checkout` | `Authorization: Bearer rsk_…` | — | creates a Stripe prepaid USD checkout session |
| `POST` | `/v1/credits/webhook` | Stripe signature | — | credits a paid checkout to its key, once |
| `POST` | `/v1/query/entity` | `Authorization: Bearer rsk_…` | 1 credit | returns an answer + Ed25519 JWS `_provenance` |

Not implemented: `/v1/synthesize`, `/v1/bounty`, `/v1/watchdogs`. `/health` names them
in `not_implemented` rather than pretending the surface is complete.

### `GET /v1/catalog`

Read-only and unauthenticated. Returns the current catalogue rows from
[../catalog/manifest.jsonl](../catalog/manifest.jsonl) — the same rows and the same
fields — paginated with `limit` (1–100, default 50) and `offset` (default 0):

```sh
curl -s 'http://127.0.0.1:8787/v1/catalog?limit=10&offset=0'
```

```json
{
  "schema": "recordseal.catalog.v1",
  "rows": [{ "source_id": "oh-parcels", "jurisdiction": "Ohio", "…": "…" }],
  "pagination": { "limit": 10, "offset": 0, "total": 28, "returned": 10, "next_offset": 10, "has_more": true }
}
```

The Worker has no filesystem, so it serves a generated copy
`src/routes/catalog.manifest.json`; regenerate it with
`node apps/recordseal/catalog/emit-api-catalog.mjs` after editing the manifest.
`tests/catalog.test.mjs` asserts the endpoint's rows and fields agree with the manifest.
An invalid `limit`/`offset` returns `400 invalid_request`; non-GET returns `405`.

### `POST /v1/keys/trial`

```sh
curl -s http://127.0.0.1:8787/v1/keys/trial \
  -H 'content-type: application/json' \
  -d '{"email":"agent@example.com","use_case":"commercial real estate underwriting"}'
```

`201` → `{ "api_key": "rsk_…", "key_prefix": "rsk_…", "credits": 50,
"credits_granted": 50, "created_at": "…", "trial": true }`. The key is shown once;
the store keeps only its SHA-256. `email` and `use_case` are optional (`email` is
validated when present and is not stored). **No card and no Stripe configuration are
needed for a trial key.**

Trial-key creation is rate limited per client IP and per network per UTC day:
3 keys per IP and 3 keys per network by default. A network is the IPv4 `/24` or the
IPv6 `/64` containing the client address, taken from `CF-Connecting-IP` (or the first
address in `X-Forwarded-For` for local development). Both limits are configurable
through the Worker environment:

- `RECORDSEAL_TRIAL_KEYS_PER_IP_PER_DAY` (default `3`)
- `RECORDSEAL_TRIAL_KEYS_PER_NETWORK_PER_DAY` (default `3`)

Once either limit is exceeded the endpoint returns `429` with `error.code =
"rate_limited"`, `error.scope` (`ip` or `network`), `error.limit`,
`error.retry_after_seconds`, `error.retry_at` (the next UTC midnight), and a
`Retry-After` header in seconds. Counters live in the `RECORDSEAL_TRIAL_LIMITS`
Durable Object binding so the check and increment are atomic; a refused request does
not mint or store a key. There is still no per-email limit.

### `GET /v1/credits/balance`

```sh
curl -s http://127.0.0.1:8787/v1/credits/balance \
  -H "authorization: Bearer $KEY"
```

`200` → the key-scoped balance and its append-only ledger:

```json
{
  "schema": "recordseal.credit_ledger.v1",
  "key_prefix": "rsk_…",
  "account_id": "rsa_…",
  "credits_remaining": 549,
  "credits_granted": 50,
  "credits_purchased": 500,
  "trial": true,
  "created_at": "…",
  "ledger": [
    { "id": "rsl_…", "seq": 1, "type": "trial_grant", "credits_delta": 50, "balance_after": 50, "created_at": "…" },
    { "id": "rsl_…", "seq": 2, "type": "purchase", "credits_delta": 500, "balance_after": 550, "created_at": "…", "stripe_session_id": "cs_test_…", "amount_cents": 500, "currency": "usd" },
    { "id": "rsl_…", "seq": 3, "type": "query_debit", "credits_delta": -1, "balance_after": 549, "created_at": "…" }
  ]
}
```

The ledger is stored on the key's account record. Every query appends a `query_debit`
entry; a paid Stripe checkout appends one `purchase` entry (idempotent per checkout
session id). `credits_remaining` is the authoritative spendable balance.

### `POST /v1/credits/checkout`

```sh
curl -s http://127.0.0.1:8787/v1/credits/checkout \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $KEY" \
  -d '{"credits":500}'
```

`201` → `{ "id": "cs_test_…", "url": "https://checkout.stripe.com/c/pay/cs_test_…",
"mode": "test", "credits": 500, "amount_cents": 500, "currency": "usd",
"price_per_credit_cents": 1, "status": "open" }`.

`credits` must be an integer from 100 to 100000; one credit costs one US cent
(`1 credit = $0.01`), so `amount_cents = credits`. The session is created with
Stripe's Checkout Sessions API (`mode=payment`, `currency=usd`) and carries the account
id and key hash in metadata — never the plaintext API key. A `sk_test_`/`rk_test_` key
runs test mode; a live key runs live mode. No Stripe SDK is used (plain `fetch`).

### `POST /v1/credits/webhook`

Stripe posts `checkout.session.completed` (and `checkout.session.async_payment_succeeded`)
here. The Worker verifies the `Stripe-Signature` HMAC-SHA256 over the exact raw body
with `RECORDSEAL_STRIPE_WEBHOOK_SECRET` (300 s tolerance), requires
`payment_status: "paid"`, checks `amount_total = credits` in USD, and credits the key
named by `metadata.key_hash` exactly once per checkout session id. A replay returns
`{ "received": true, "duplicate": true }` and changes nothing. An unpaid session is
acknowledged with `ignored: "payment_not_paid"` and credits nothing.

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
or invalid key (with `WWW-Authenticate: Bearer`), `402` `insufficient_credits`, `404`,
`405`, `429` `rate_limited` (trial issuance with `Retry-After` and `retry_after_seconds`),
`502` when Stripe refuses a checkout session, `503` when the receipt signing key,
key-store binding, Stripe key, webhook secret or licence binding is not configured, or
`licence_check_failed` when a contributing source has no approved licence row (the error
names the blockers and `review_reopened`). A failed request does not spend a credit. On
a `402`, when Stripe is configured, the response carries an `X-Topup-Url` header (and
`error.topup_url`) pointing at a test/live Stripe Checkout session for the default
top-up (`RECORDSEAL_DEFAULT_TOPUP_CREDITS`, default 500); with Stripe unconfigured there
is no header.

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

### Answer synthesis layer

`POST /v1/query/entity` synthesises its answer through
[`src/synthesis.js`](src/synthesis.js) over records supplied by an optional `RECORDSEAL_SOURCE_PROVIDER(query, env)` binding
(or its alias `RECORDSEAL_RETRIEVER`: a function, an object with `retrieve(subject)`,
or an array). Without a binding the answer is the honest empty `incomplete-coverage`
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
  `match_confidence`. Every contributing source must clear the fail-closed licence
  gate (authoritative `RECORDSEAL_LICENCES` row) before synthesis; a rejected source
  blocks the whole query with `503 licence_check_failed` and spends nothing.
- **Status** — if any requested source class is not in `checked_sources`, `answer.status`
  is `incomplete-coverage` even when other sources returned facts. `found` and
  `not-found-in-checked-sources` are only used when every requested source was checked.

## Storage

A Durable Object namespace bound as `RECORDSEAL_KEYS` holds one object per key
(`idFromName(sha256(key))`), and each object stores one account record keyed
`key:<sha256(key)>`. No plaintext key is stored. The record holds the balance, the
purchased total and the append-only per-key ledger. The credit spend
(`KeyStore.consume`) and the idempotent purchase credit (`KeyStore.purchase`) run inside
Durable Object storage transactions, so two concurrent queries cannot both spend the
last credit and a concurrent webhook replay cannot double-credit; a zero balance returns
`402` without signing. The object is single-threaded per key, which is the atomicity
boundary.

## Environment and bindings (Stripe)

| Name | Kind | Needed for | Notes |
|---|---|---|---|
| `RECORDSEAL_STRIPE_SECRET_KEY` | Worker secret | checkout, 402 top-up | Stripe secret key. `sk_test_…`/`rk_test_…` = test mode; live keys = live mode. Never logged or returned. |
| `RECORDSEAL_STRIPE_WEBHOOK_SECRET` | Worker secret | webhook | `whsec_…` signing secret for `POST /v1/credits/webhook`. |
| `RECORDSEAL_CHECKOUT_SUCCESS_URL` | var, optional | checkout | Default `https://recordseal.app/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}`. |
| `RECORDSEAL_CHECKOUT_CANCEL_URL` | var, optional | checkout | Default `https://recordseal.app/credits?checkout=cancelled`. |
| `RECORDSEAL_DEFAULT_TOPUP_CREDITS` | var, optional | 402 top-up | Default `500` (100–100000). |
| `RECORDSEAL_STRIPE_API_BASE` | var, optional | checkout | Default `https://api.stripe.com` (tests point at a fake). |

Set the secrets out of band, never in a committed file:

```sh
npx wrangler secret put RECORDSEAL_STRIPE_SECRET_KEY
npx wrangler secret put RECORDSEAL_STRIPE_WEBHOOK_SECRET
```

For local test-mode checkout, put test values in the gitignored `.dev.vars` and point
the Stripe webhook at `http://127.0.0.1:8787/v1/credits/webhook` (or send a signed
event with `stripe trigger checkout.session.completed`). The unit tests use a fake
Stripe Checkout endpoint and a locally signed webhook, so they make no network call.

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
npm test                    # 49 tests, Node's test runner, no network
npm run smoke               # against a running dev server; verifies receipt against JWKS
```

`.dev.vars` is gitignored; never commit it. `wrangler.toml` declares the `KeyStore`
Durable Object and its `v1` migration; no separate namespace id has to be created
before a deploy. See [../README.md](../README.md).
