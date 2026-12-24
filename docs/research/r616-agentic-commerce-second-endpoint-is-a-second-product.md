# R616 / #1759 — one product cannot cover `intel402.xyz` and `vouchguard.app`

**Read 2026-12-20 (10:1x UTC, 23:1x NZDT). No AWS account, no payment, no database.**

## The answer: it cannot be one product

An Agentic Commerce product is keyed to **one endpoint URL**, so a product that covered both
properties would need two endpoint URLs on one product, and the docs refuse that three ways:

> An endpoint signs quotes for one product. To list two Agentic Commerce products, sign a
> different `settlement.product_id` for each.

> `Endpoints` (array) (required) – The API endpoints available for this offering. **Must contain
> exactly one endpoint.**

> **422 Too Many Endpoints** — You cannot provide more than 1 endpoint for API delivery options.

The quote's `iss` must equal the registered endpoint URL, and the payment-token procedure requires
`aud` to equal that same `iss`. Two hosts cannot share one product's quote identity.

## What each property is today

Probed 2026-12-20, https:

| host | `/` | `/.well-known/x402` | `/openapi.json` |
|---|---|---|---|
| `api.paystage.xyz` | 404 | **200** (7 resources) | **200** |
| `intel402.xyz` | 200 (lander) | 404 | 404 |
| `vouchguard.app` | 200 (Next.js app) | 404 | 404 |
| `api.intel402.xyz` | 000 — does not resolve | | |
| `api.vouchguard.app` | 000 — does not resolve | | |

- **intel402** is a lander on Cloudflare Pages (`apps/intel402`, `.github/workflows/deploy-intel402-pages.yml`).
  Its paid routes are already inside the one registered prefix: `https://api.paystage.xyz/v1/intel402`.
  Re-probed 2026-12-21: `api.paystage.xyz/.well-known/x402` still lists three of them by name
  (`/v1/intel402/seller`, `/v1/intel402/category`, `/v1/intel402/cost`) and the live `openapi.json`
  documents four (`seller`, `category`, `cost`, `ask`); a bare GET to `seller`/`category` is 404 because
  they are POST-only, and `cost` GET is 400 without query parameters. The host itself is unchanged.
- **vouchguard** is a Next.js app on the `vouchguard` Worker (`apps/vouchguard`, `brand.json` domain). Its
  API answers on its own host (`/api/keys` -> 405 on GET) and it publishes
  `/.well-known/vouchguard.json`, not an x402 manifest.

So neither property is an x402 endpoint host today, and neither needs to be one for its work to be
reachable: intel402's paid routes already answer under `api.paystage.xyz`.

## What would change it

If either property ever serves its own x402 endpoint (a host or path prefix outside
`api.paystage.xyz`), it becomes a **second product** with its own product ID, quote-signing key,
`iss` and listing fee. That is the child question R705 ("which PayStage property, if any, should get
its own Agentic Commerce product?"), not a multi-URL field on the first.

## Caveats

- No AWS seller account: the field rules are the docs' wording, not an observed console response.
- The exact `iss` string must match the registered endpoint URL character for character: *"Use the
  endpoint URL exactly as buyers call it"*.

## Sources (read 2026-12-20)

- <https://docs.aws.amazon.com/marketplace/latest/userguide/agentic-commerce-products.html>
- <https://docs.aws.amazon.com/marketplace/latest/developerguide/work-with-saas-products.html>
- <https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-connector-aws-marketplace.html>

## Rows

added: nothing in this lane's repo tree — the findings file is the deliverable; the answer rows live in the ops store (#1759 this answer, #1760 second URL means second product, #1761 what the properties serve)
not added: a code change — no package or route in this repo reads Agentic Commerce delivery options, so there is nothing to change; the answer is documentation only

what this opens: **R705 — which PayStage property, if any, should get its own Agentic Commerce product?**
