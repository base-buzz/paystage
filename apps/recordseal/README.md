# RecordSeal API and MCP server — staged, not deployed

**Status (2026-12-30):** code, contract and tests only. Nothing here is live.

- `api.recordseal.app` has no DNS record and no Worker has been deployed.
- `@recordseal/mcp-server` is **not published** to npm.
- **No data is ingested.** Every query returns `answer.status: "incomplete-coverage"`,
  zero facts and the full unchecked-source list. There is no demo or sample record.
- The landing ([landing/index.html](landing/index.html)) and its
  [llms.txt](landing/llms.txt) describe the live v1.4 API; the legal pages
  ([terms](landing/terms/index.html), [privacy](landing/privacy/index.html),
  [compliance](landing/compliance/index.html)) carry the FCRA/DPPA pack and the
  not-advice / not-a-warranty stance.

## What is here

| Path | What |
|---|---|
| [api/](api/) | Cloudflare Worker: `GET /health`, `POST /v1/keys/trial`, `GET /v1/credits/balance`, `POST /v1/credits/checkout`, `POST /v1/credits/webhook`, `POST /v1/query/entity` |
| [api/schema/answer.v1.schema.json](api/schema/answer.v1.schema.json) | The locked v1 answer/receipt contract |
| [mcp/](mcp/) | `@recordseal/mcp-server` — stdio MCP server with two tools calling the API |
| [landing/](landing/) | landing, `llms.txt`, and the `/terms`, `/privacy`, `/compliance` pages |
| [scripts/check-recordseal-compliance.mjs](../../scripts/check-recordseal-compliance.mjs) | copy guard: FCRA/DPPA named, not-advice / not-a-warranty stance, no record called safe, clear or clean |

## What works today, locally

1. **Run the API:**
   ```sh
   cd apps/recordseal/api
   npm install
   printf 'RECORDSEAL_RECEIPT_SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars   # gitignored, 32+ chars
   npx wrangler dev
   ```
2. **Check it end to end:** `npm run smoke` (uses `http://127.0.0.1:8787`, spends one
   trial credit, checks the receipt shape).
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

1. **Set the receipt secret** (never commit it):
   ```sh
   npx wrangler secret put RECORDSEAL_RECEIPT_SECRET   # 32+ chars; e.g. openssl rand -hex 32
   npx wrangler secret put RECORDSEAL_RECEIPT_KID      # optional, default hmac-v1
   ```
2. **Deploy:**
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
| `RECORDSEAL_RECEIPT_SECRET` | Worker secret | `POST /v1/query/entity` | HMAC-SHA256 signing key. Fewer than 16 characters counts as unconfigured; use 32+. Missing → `/health` reports `receipt.configured: false`, query returns 503, no credit is spent. |
| `RECORDSEAL_RECEIPT_KID` | Worker secret or var, optional | receipt `signature.kid` | Defaults to `hmac-v1`. |
| `RECORDSEAL_ALLOWED_ORIGINS` | var, optional | browser CORS | Comma list of origins (or `*`). Empty = no CORS headers. API clients and the MCP server do not need it. |

MCP server: `RECORDSEAL_API_URL` (default `https://api.recordseal.app`, which is not
deployed yet) and `RECORDSEAL_API_KEY` (optional; a tool call can pass `api_key`).

## What is not done

- **Real data ingestion.** No source is ingested; `answer.status` is always
  `incomplete-coverage`, `facts` is `[]`, and every source class is listed as unchecked.
  The answer never says "safe", "clear", "free of liens" or "safe to dispatch" —
  `answer.conclusion` is always `null`.
- **Stripe live-mode billing.** Test-mode prepaid USD checkout, the signed webhook
  fulfillment, the per-key credit ledger and the balance endpoint are implemented and
  tested offline against a fake Stripe API. No live Stripe key is configured and no
  real payment has been taken; `1 credit = $0.01` is the implemented price. A zero
  balance returns 402 `insufficient_credits` with an `X-Topup-Url` only when a Stripe
  key is configured.
- **Licence checks against stored records.** The licence gate from the plan is
  implemented in `api/src/licence.js` and tested against unapproved/expired rows, but no
  `recordseal_license_checks` table or row exists, so no source can contribute and the
  receipt says `licence_check.status: "no-sources-checked"`. No terms have been saved or
  reviewed.
- **The other planned endpoints:** `/v1/synthesize`, `/v1/bounty`, `/v1/watchdogs`.
- **A publicly verifiable signature.** The receipt is HMAC-SHA256 with a shared secret,
  as specified for this build. It proves to a secret holder that the issuer signed the
  payload; it is not a public-key attestation and there is no JWKS. The plan's
  Ed25519/JWS signer is the next step and keeps the payload shape.
- **Hard trial controls.** No rate limiting, no abuse controls, and no per-email limit
  (email is accepted, validated if present, and not stored). Credit consumption is
  atomic per key in a Durable Object, so concurrent queries cannot over-spend the
  50-credit trial; a paid product still needs rate limiting and billing.

## Tests run (2026-12-30)

- `cd apps/recordseal/api && npm test` — 32 tests: health, trial issuance and
  validation, auth (missing/unknown/malformed/revoked), request validation, query shape
  against the committed JSON Schema, credit spend, 50-credit exhaustion, concurrent
  no-over-spend and 402, per-key ledger and balance, test-mode Stripe checkout and signed
  webhook fulfillment/idempotency, receipt signature and tamper/expiry/digest checks,
  licence gate, canonical JSON.
- `cd apps/recordseal/mcp && npm test` — 12 tests: client request shape, bearer header,
  missing key, API errors, network errors, MCP `tools/list`, both tools through the SDK,
  missing-key and 402 tool errors.
- Local end-to-end: `wrangler dev` + `api` smoke (`smoke: PASS`) and the MCP stdio
  server answering `initialize` and `tools/list`.

## Not done by this change

No deploy, no DNS change and no npm publish. No spending, and no secret value is in a
committed file: the test secret and the throwaway `.dev.vars` used for local smoke
testing are local values only.
