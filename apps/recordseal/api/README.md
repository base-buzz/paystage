# RecordSeal API Worker

A Cloudflare Worker (plain ES modules, no runtime dependencies) implementing the
minimal RecordSeal API. **Not deployed**; see [../README.md](../README.md) for status,
the deploy steps and what is not done.

## Routes

| Method | Route | Auth | Cost | Status |
|---|---|---|---|---|
| `GET` | `/health` | none | — | live in the Worker |
| `POST` | `/v1/keys/trial` | none | — | issues a trial key (50 credits, no card) |
| `GET` | `/v1/credits/balance` | `Authorization: Bearer rsk_…` | — | reads this key's balance and ledger |
| `POST` | `/v1/credits/checkout` | `Authorization: Bearer rsk_…` | — | creates a Stripe prepaid USD checkout session |
| `POST` | `/v1/credits/webhook` | Stripe signature | — | credits a paid checkout to its key, once |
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
validated when present and is not stored). **No card and no Stripe configuration are
needed for a trial key.** There is no rate limit or per-email limit in this build.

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
  "_provenance": { "schema": "recordseal.receipt.v1", "…": "…", "signature": { "alg": "HMAC-SHA256", "kid": "hmac-v1", "value": "…" } }
}
```

`status` is `found` | `not-found-in-checked-sources` | `incomplete-coverage`;
`conclusion` is always `null`. The contract is locked in
[schema/answer.v1.schema.json](schema/answer.v1.schema.json) and mirrored by the code
validator in [src/schema.js](src/schema.js) — tests run every response through both.

Errors are JSON `{ "error": { "code", "message" } }`: `400` bad request, `401` missing
or invalid key (with `WWW-Authenticate: Bearer`), `402` `insufficient_credits`, `404`,
`405`, `502` when Stripe refuses a checkout session, `503` when the receipt secret,
key-store binding, Stripe key or webhook secret is not configured. A failed request does not spend
a credit. On a `402`, when Stripe is configured, the response carries an
`X-Topup-Url` header (and `error.topup_url`) pointing at a test/live Stripe Checkout
session for the default top-up (`RECORDSEAL_DEFAULT_TOPUP_CREDITS`, default 500); with
Stripe unconfigured there is no header.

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

## Run and test

```sh
npm install
printf 'RECORDSEAL_RECEIPT_SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npx wrangler dev            # http://127.0.0.1:8787
npm test                    # 32 tests, Node's test runner, no network
npm run smoke               # against a running dev server; spends one trial credit
```

`.dev.vars` is gitignored; never commit it. `wrangler.toml` declares the `KeyStore`
Durable Object and its `v1` migration; no separate namespace id has to be created
before a deploy. See [../README.md](../README.md).
