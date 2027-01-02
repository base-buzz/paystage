# RecordSeal API and MCP server — staged, not deployed

**Status (2026-12-30):** code, contract and tests only. Nothing here is live.

- `api.recordseal.app` has no DNS record and no Worker has been deployed.
- `@recordseal/mcp-server` is **not published** to npm.
- **No built-in data is ingested.** Without a `RECORDSEAL_SOURCE_PROVIDER` (or `RECORDSEAL_RETRIEVER`) binding every
  query returns `answer.status: "incomplete-coverage"`, zero facts and the full
  unchecked-source list. The answer synthesis layer is built
  (`api/src/synthesis.js`): with retrieved records and a configured NVIDIA NIM key
  (optional RAPIDS reranking endpoint) it synthesises source-tagged claims; without
  those it extracts claims deterministically from the records' own facts. There is no
  demo or sample record committed.
- The landing ([landing/index.html](landing/index.html)) and its
  [llms.txt](landing/llms.txt) describe the live v1.4 API; the legal pages
  ([terms](landing/terms/index.html), [privacy](landing/privacy/index.html),
  [compliance](landing/compliance/index.html)) carry the FCRA/DPPA pack and the
  not-advice / not-a-warranty stance.

## What is here

| Path | What |
|---|---|
| [api/](api/) | Cloudflare Worker: `GET /health`, `GET /.well-known/recordseal-receipt-key.json`, `GET /v1/catalog`, `POST /v1/keys/trial`, `GET /v1/credits/balance`, `POST /v1/credits/checkout`, `POST /v1/credits/webhook`, `POST /v1/query/entity` |
| [api/schema/answer.v1.schema.json](api/schema/answer.v1.schema.json) | The locked v1 answer/receipt contract |
| [mcp/](mcp/) | `@recordseal/mcp-server` — stdio MCP server with two tools calling the API |
| [landing/](landing/) | landing, `llms.txt`, and the `/terms`, `/privacy`, `/compliance` pages |
| [scripts/check-recordseal-compliance.mjs](../../scripts/check-recordseal-compliance.mjs) | copy guard: FCRA/DPPA named, not-advice / not-a-warranty stance, no record called safe, clear or clean |

## What works today, locally

1. **Run the API:**
   ```sh
   cd apps/recordseal/api
   npm install
   # Throwaway Ed25519 signing key (PKCS#8 DER, base64); gitignored, never commit it.
   printf 'RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8=%s\n' \
     "$(openssl genpkey -algorithm ED25519 -outform DER | base64 -w0)" > .dev.vars
   npx wrangler dev
   ```
2. **Check it end to end:** `npm run smoke` (uses `http://127.0.0.1:8787`, spends one
   trial credit, fetches the public JWKS and verifies the Ed25519 JWS receipt).
3. **Use the MCP server against that local API:**
   ```sh
   cd apps/recordseal/mcp
   npm install
   RECORDSEAL_API_URL=http://127.0.0.1:8787 node src/cli.js    # stdio MCP; see mcp/README.md
   ```
4. **Run the tests:** `npm test` in `api/` and in `mcp/` (Node's built-in test
   runner, no network). The repo's shared check list runs both suites as
   `recordseal-test` (`ci/checks.json`).

## Deploy (not done; operator holds the Cloudflare credentials)

Prerequisites: the `recordseal.app` zone (already active).

1. **Set the Ed25519 receipt signing key** (never commit it):
   ```sh
   openssl genpkey -algorithm ED25519 -outform DER | base64 -w0 | npx wrangler secret put RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8
   npx wrangler secret put RECORDSEAL_RECEIPT_KID      # optional, default recordseal-receipt-v1
   ```
   Production is planned to hold the private key on the Z440 signer; this Worker-side
   secret is for local/dev or staged use. With no valid key, `/health` reports
   `receipt.configured: false`, a query returns `503 receipt_signing_unavailable` and
   no credit is spent.
2. **Set Stripe secrets when billing is wanted** (test mode or live; never commit):
   ```sh
   npx wrangler secret put RECORDSEAL_STRIPE_SECRET_KEY
   npx wrangler secret put RECORDSEAL_STRIPE_WEBHOOK_SECRET
   ```
3. **Deploy:**
   ```sh
   npx wrangler deploy
   ```
   The `[[routes]]` entry is `api.recordseal.app` with `custom_domain = true`, so this
   deploy creates the API's DNS record in the existing zone and issues the certificate.
   `workers_dev = false`: there is no alternate workers.dev URL. No DNS record exists
   before this deploy, and this branch did not create one.
3. **Verify after deploy:**
   ```sh
   curl -s https://api.recordseal.app/health
   npm run smoke -- --url https://api.recordseal.app
   ```
4. **Only after it is live:** update the landing/`llms.txt` copy to say so, and publish
   `@recordseal/mcp-server` through the operator's release path. Neither was done here.
   The landing copy was deliberately left pre-launch.

### Environment and bindings

| Name | Kind | Needed for | Notes |
|---|---|---|---|
| `RECORDSEAL_KEYS` | Durable Object namespace (in `wrangler.toml`) | trial issuance, query auth, atomic credit spend | One object per key hash holds the account record; `KeyStore.consume` spends a credit in a storage transaction and `KeyStore.purchase` credits a paid top-up once. The plaintext key is never stored. |
| `RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8` | Worker secret | `POST /v1/query/entity` | Ed25519 PKCS#8 private key, base64/base64url DER or PEM. Missing or invalid → `/health` reports `receipt.configured: false`, query returns `503 receipt_signing_unavailable`, no credit is spent. |
| `RECORDSEAL_RECEIPT_KID` | Worker secret or var, optional | receipt `signature.kid` / JWS `kid` | Defaults to `recordseal-receipt-v1`. |
| `RECORDSEAL_RECEIPT_RETIRED_JWKS` | var, optional | `/.well-known/recordseal-receipt-key.json` | JSON array (or `{ "keys": [...] }`) of retired *public* Ed25519 JWKs kept so in-lifetime receipts keep verifying after rotation. |
| `RECORDSEAL_LICENCES` | KV binding, optional | `POST /v1/query/entity` licence gate | Licence rows keyed `licence:<licence_id>`. With no binding or no row, any contributing source is blocked `503 licence_check_failed`; no credit is spent and no receipt is signed. |
| `RECORDSEAL_STRIPE_SECRET_KEY` | Worker secret | checkout, 402 top-up | Stripe secret key (`sk_test_…`/`rk_test_…` = test mode). Never logged or returned. |
| `RECORDSEAL_STRIPE_WEBHOOK_SECRET` | Worker secret | webhook | `whsec_…` signing secret for `POST /v1/credits/webhook`. |
| `RECORDSEAL_ALLOWED_ORIGINS` | var, optional | browser CORS | Comma list of origins (or `*`). Empty = no CORS headers. API clients and the MCP server do not need it. |

MCP server: `RECORDSEAL_API_URL` (default `https://api.recordseal.app`, which is not
deployed yet) and `RECORDSEAL_API_KEY` (optional; a tool call can pass `api_key`).

## What is not done

- **Real data ingestion.** No built-in source is ingested; records come only from a
  configured `RECORDSEAL_SOURCE_PROVIDER` (or `RECORDSEAL_RETRIEVER`) binding, so without
  one `answer.status` is always
  `incomplete-coverage`, `facts` is `[]`, and every source class is listed as unchecked.
  The answer never says "safe", "clear", "free of liens" or "safe to dispatch" —
  `answer.conclusion` is always `null`.
- **Stripe live-mode billing.** Test-mode prepaid USD checkout, the signed webhook
  fulfillment, the per-key credit ledger and the balance endpoint are implemented and
  tested offline against a fake Stripe API. No live Stripe key is configured and no
  real payment has been taken; `1 credit = $0.01` is the implemented price. A zero
  balance returns 402 `insufficient_credits` with an `X-Topup-Url` only when a Stripe
  key is configured.
- **Licence checks against stored records.** The fail-closed licence gate from the
  plan is implemented in `api/src/licence.js` (missing, unclear, expired, past-review,
  unapproved or terms-hash-changed rows block both the receipt and the paid answer) and
  reads rows from the optional `RECORDSEAL_LICENCES` binding. No `recordseal_license_checks`
  table or row exists yet, so no source can contribute and the receipt says
  `licence_check.status: "no-sources-checked"`. No terms have been saved or reviewed.
- **The other planned endpoints:** `/v1/synthesize`, `/v1/bounty`, `/v1/watchdogs`.
- **A public verifier UI/client.** Receipts are signed with Ed25519 as a compact JWS
  (`alg: EdDSA`) and the public JWKS is served at
  `GET /.well-known/recordseal-receipt-key.json`; `verifyReceipt(receipt, answer, jwks)`
  in `api/src/receipt.js` verifies them. The signature proves the issuer signed the
  payload, not that the source data are true or complete.
- **Hard trial controls.** No rate limiting, no abuse controls, and no per-email limit
  (email is accepted, validated if present, and not stored). Credit consumption is
  atomic per key in a Durable Object, so concurrent queries cannot over-spend the
  50-credit trial; a paid product still needs rate limiting and billing.

## Tests run (2026-12-30)

- `cd apps/recordseal/api && npm test` — 44 tests: health (EdDSA + Stripe booleans),
  trial issuance and validation, auth (missing/unknown/malformed/revoked), request
  validation, query shape against the committed JSON Schema, credit spend, 50-credit
  exhaustion, concurrent no-over-spend and 402, per-key ledger and balance, test-mode
  Stripe checkout and signed webhook fulfillment/idempotency, Ed25519 JWS receipt
  sign/verify, JWKS publication, tamper/expiry/digest/alg/kid checks, licence gate
  (missing/unclear/expired/unapproved/terms-hash-changed), canonical JSON, and
  `GET /v1/catalog` pagination/fields parity with `catalog/manifest.jsonl`.
- `cd apps/recordseal/mcp && npm test` — 12 tests: client request shape, bearer header,
  missing key, API errors, network errors, MCP `tools/list`, both tools through the SDK,
  missing-key and 402 tool errors.
- Not re-run here: a live `wrangler dev` + `npm run smoke`; the smoke script's JWKS
  check and `verifyReceipt` call are exercised by the tests, not against a local Worker.

## Not done by this change

No deploy, no DNS change and no npm publish. No spending, and no secret value is in a
committed file: the Ed25519 test key pair is generated per test run in memory and never
committed.
