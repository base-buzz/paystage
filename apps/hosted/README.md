```
# @paystage/hosted

Cloudflare Worker exposing the PayStage x402-protected evaluation API.

## Endpoints

| Environment | URL | Network | Facilitator |
| --- | --- | --- | --- |
| Mainnet | `https://api.paystage.xyz` | Base mainnet (`eip155:8453`) | Coinbase CDP |
| Testnet | `https://sepolia.api.paystage.xyz` | Base Sepolia (`eip155:84532`) | x402.org |

Both endpoints are live. Price is `$0.002` per call on both networks.

## Facilitators

- **Testnet** uses the public x402.org facilitator (`https://x402.org/facilitator`), which is **testnet only**.
- **Mainnet** uses the Coinbase CDP facilitator (`https://api.cdp.coinbase.com/platform/v2/x402`) with auth headers derived from `CDP_API_KEY_ID` / `CDP_API_KEY_SECRET` via `@coinbase/x402`'s `createFacilitatorConfig`. Do **not** set `FACILITATOR_URL` for mainnet.

## Secrets

Set via `wrangler secret put <NAME>` (never commit values):

| Secret | Mainnet | Sepolia |
| --- | --- | --- |
| `PAYSTAGE_PAYTO` | required | required |
| `CDP_API_KEY_ID` | required | — |
| `CDP_API_KEY_SECRET` | required | — |
| `MANDATE_MINT_TOKEN` | only to mint mandates | only to mint mandates |
| `MANDATE_REVOKE_TOKEN` | optional; revoke only (falls back to the mint token when unset) | optional; revoke only (falls back to the mint token when unset) |
| `MANDATE_TENANT_ID` | only to mint mandates | only to mint mandates |

No private keys are stored in the Worker. `PAYSTAGE_PAYTO` is the treasury address that receives USDC; the CDP secrets are only used to authenticate to the facilitator.

## Batch settlement

Paid routes advertise `exact` and x402 `batch-settlement`: one ERC-3009 deposit opens a channel and each call presents a cumulative EIP-712 voucher against it (settlement is a voucher, not a per-call transaction). Set `PAYSTAGE_BATCH_SETTLEMENT=false` to advertise `exact` only (default on). Set `PAYSTAGE_CHANNEL_RECEIVER_AUTHORIZER` to override the channel receiver-authorizer address (defaults to `PAYSTAGE_PAYTO`). Neither variable is a secret or read from a request.

## Minting a mandate

`POST /v1/mandate` records a signed mandate envelope so `GET /v1/mandate/:serial` can answer with a
status instead of `unknown`. It is not part of the paid evaluation API and not behind x402: it is
gated by the service token `MANDATE_MINT_TOKEN` (`Authorization: Bearer …`) and writes only into the
tenant `MANDATE_TENANT_ID`. Unset either one and every mint is refused with `503
mandate_mint_not_configured` — there is no open default. The envelope is verified against the receipt
key set (`RECEIPT_SIGNING_KEY_PKCS8`), so a deployment that signs no receipts cannot mint either.
Caller rule, response shape and the named refusals: [`docs/specs/mandate.md`](../../docs/specs/mandate.md#minting-a-mandate--post-v1mandate-455).

## Revoking a mandate

`POST /v1/mandate/:serial/revoke` ends a mandate. The body is the **signed revocation statement** the
`revoke()` function in `@paystage/mandate` returns — not a wrapper, and not the envelope:

```json
{ "v": 1, "serial": "vch_…", "revoked_at": "2026-11-28T05:00:00.000Z", "kid": "…", "signature": "…", "reason": "optional" }
```

It is gated by `MANDATE_REVOKE_TOKEN` (`Authorization: Bearer …`), falling back to
`MANDATE_MINT_TOKEN` when the separate token is unset, and verifies the statement against the same
receipt key set as the mint. A manager can therefore hold a revoke-only token. A successful call
answers `200 { serial, revoked_at, status: "revoked" }`; a serial with no row is `404`, and revoking
an already-revoked serial is `409` carrying the **first** `revoked_at` with no second write. Unknown
serial is `404` here rather than the read route's `200 unknown`, because a write has no safe
"maybe". A revoked serial makes `GET /v1/mandate/:serial` answer `revoked` / `do_not_trust` and makes
the paid evaluator refuse with `accept.mandate.revoked`.

## GLEIF entity resolver — `GET /v1/gleif/entity`

`GET /v1/gleif/entity?name=<legal name>` resolves one company name against GLEIF's Global LEI
Index (CC0 1.0, keyless) to one record: `lei`, `legalName`, `jurisdiction`, `registrationStatus`,
`ultimateParent` (LEI, legal name and jurisdiction, or `null` with a named status) and the Golden
Copy publish date. Price is **$0.05** per resolved entity (`50000` atomic USDC). The full contract,
the quoted GLEIF sentences and the non-claims are in
[`docs/gleif-entity.md`](../../docs/gleif-entity.md).

The name resolves **before** the payment middleware. A name that does not resolve to exactly one
legal entity is answered free: `404 not_found` (query echoed), `409 ambiguous` (up to five
candidates, no silent pick) or `503 upstream_unavailable` (retriable, no invented LEI). Only an exact
normalised legal-name match reaches the 402.

One `GLEIF_TIMEOUT_MS` deadline (default `4000`) covers the name search and the ultimate-parent
read, and results are cached per isolate (24 h found, 6 h miss, 30 s unavailable) with concurrent
lookups sharing one upstream request.

## NZ entity record — UNPUBLISHED (MBIE-derived)

`GET /v1/nz/entity?id=<nzbn>` returns one NZ business entity record derived from the MBIE NZBN
register: identity (NZBN, company number), status and dates, directors, filings, any insolvency
event, `freshness` (`verifiedAt` + `sourceVersion`) and the `licence` object. Price is **$0.05**
per call (`50000` atomic USDC), with a **free tier of 100 calls/day** per caller IP, per isolate —
the same counter semantics as the evaluation free tier. The free path is labelled
`x-paystage-free-tier: free`; an exhausted caller falls through to the 402.

**This route must not be publicly listed or announced yet.** Building, testing and running it
internally are allowed; the sale is not, until the licence question for *this exact dataset and
these sources* is confirmed in writing. The full gate is in
[`docs/nz-entity-unpublished.md`](../../docs/nz-entity-unpublished.md). In the product, the release
gate is `MBIE_PUBLISH_APPROVED`: only the exact string `true` opens the surface; unset, `false` or
anything else answers `503 mbie_publish_not_approved` **before** the payment middleware, so an
unapproved deployment never charges anyone. This is the row-665 `resale` gate from
`docs/legal-gates.json`, expressed in the route rather than in a release checklist.

**Ingestion is the product, not the endpoint.** A scheduled pull calls `src/mbie/client.ts`,
`src/mbie/normalise.ts` turns the payload into a dated record, and the record is appended to the
versioned store with a diff row. The route reads the newest stored version; it never calls MBIE on
the request path. A request for an NZBN that has not been ingested is `404 nz_entity_not_ingested`,
answered before payment.

### Configuration

| Variable | Meaning |
| --- | --- |
| `MBIE_API_KEY` | The operator's existing MBIE Developer Portal subscription key. No default, no cache. Unset answers `503 mbie_not_configured` and makes **no** outbound request. |
| `MBIE_PUBLISH_APPROVED` | Release gate. Only `true` serves the paid surface; anything else is `503 mbie_publish_not_approved`. |
| `GLEIF_TIMEOUT_MS` | Total upstream budget for one GLEIF name resolution, in milliseconds (default `4000`). Shared by the name search and the ultimate-parent read; a request never waits on GLEIF without this deadline. |

The API base is the documented NZBN v5 gateway, `https://api.business.govt.nz/gateway/nzbn/v5`.
`https://portal.api.business.govt.nz` is the Developer Portal and documentation surface, not the API
host.

### Storage (applied by hand)

This repository forbids tracked schema under `supabase/migrations/`
(`scripts/check-migrations-private.mjs`). The DDL is in `apps/hosted/sql/nz_entity.sql` and **must be
applied by hand** with the Supabase SQL editor or `psql`, then set `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY`. It creates `nz_entity_versions` (immutable records, newest wins),
`nz_entity_diff` (the change log) and `nz_entity_ingest_runs` (the scheduled-pull audit), with RLS on
and no anon policies: the service role is the only reader.

### What the record will not contain

- **No risk score.** Status and an insolvency flag are not enough to compute credit or fraud risk
  honestly. A number labelled "estimate" without named inputs would be a rumour with an API, so the
  field is omitted until the inputs exist and can be dated.
- **No addresses, emails, phone numbers or birth dates.** A director's name is public-register data;
  the rest is excluded by a field allowlist in the normaliser (Privacy Act 2020), even when the MBIE
  payload carries it.
- **No empty-string or zero placeholders.** A missing field is `null`, with a line in `notes` naming
  what was absent and where it was expected. An absent insolvency key is explicitly *not* a claim
  that no insolvency exists.
- **No MBIE prose, charts or schema reproduced.** The response carries facts and dates, not MBIE's
  content.

Every record carries the attribution the CC-BY 4.0 condition requires:
`licence: { source: "MBIE", licence: "CC-BY-4.0", licenceUrl, derived: true, changes, attribution }`,
including the statement that PayStage built a derived record and that MBIE does not endorse it. No
MBIE or NZ Government logo or trademark is used.

### Fixture, not a live capture

The normaliser test fixture is **constructed** from the documented NZBN v5 shape and is labelled as
such in `apps/hosted/tests/fixtures/nz-entity-raw.json`. The live API is reachable from the container,
but it returns `401` without the operator's subscription key, so no live response was captured or
invented.

## Deploy

```sh
# Testnet
wrangler deploy --env sepolia

# Mainnet
wrangler deploy
```

## Tests

```sh
pnpm test        # unit tests (no CDP required)
pnpm typecheck
```

Paid e2e (Sepolia only) — see `scripts/e2e-instructions.md`. Do **not** run mainnet paid e2e from a throwaway testnet key.
```

## Try it

Live demo: <https://paystage.xyz/#try-it>

Build the Try-it bundle:

```sh
npm run build:try-it
```

Run the Sepolia harness (uses the same browser module as the widget):

```sh
PAYSTAGE_E2E_KEY_FILE=/path/to/sepolia-throwaway.key \
  node scripts/try-it-sepolia-harness.mjs
```

The harness only touches Base Sepolia (`eip155:84532`) and never prints the
private key — only the derived address.
