# R616 / #1754 — a multi-endpoint Agentic Commerce product: one endpoint URL per delivery option

**Read 2026-12-20 (11:0x–11:2x UTC, 00:0x–00:2x NZDT 21 Dec). Docs and live probes only: no AWS account, no console, no payment, no database.**

## The answer

**A product cannot carry more than one endpoint URL: the AWS Marketplace Catalog API enforces exactly one `Endpoints` entry per API delivery option, so "multi-endpoint" is not a shape a seller can register.** The buyer connector's `endpoints[]` is a list because it wraps an endpoint inside a fulfillment option, not because the seller registered several. Every PayStage route under `https://api.paystage.xyz` therefore stays one product (one endpoint URL, one product ID, one quote-signing key); a second endpoint URL is a second product, not a second entry on this one.

## The evidence

**1. The seller API caps the array at one.** `ApiDeliveryOptionDetails` (Developer Guide, read 2026-12-20): `Endpoints` (array, required) — *"The API endpoints available for this offering. Must contain exactly one endpoint."* The synchronous-validation table gives the rejection: **"Too Many Endpoints | You cannot provide more than 1 endpoint for API delivery options. | 422"**. Source: <https://docs.aws.amazon.com/marketplace/latest/developerguide/work-with-saas-products.html>.

**2. The same rule in the AWS-published SDK shape, where a generator enforces it.** `AddApiDeliveryOptionDetails` declares `endpoints: Annotated[List[ApiEndpoint], Field(min_length=1, max_length=1)]` (alias `Endpoints`). Source: <https://github.com/awslabs/aws-marketplace-catalog-api-shapes-for-python>, `src/.../saasproduct_1_0_changetypes/models/add_api_delivery_option_details.py`, read 2026-12-20.

**3. The wizard asks for one URL.** Seller Guide, *To add the Agentic Commerce delivery option*: *"Enter the endpoint URL: the static HTTPS URL of your x402 endpoint."* Source: <https://docs.aws.amazon.com/marketplace/latest/userguide/agentic-commerce-products.html>.

**4. The connector's list is a response shape.** `ListFulfillmentOptions` returns `fulfillmentOptions`, a list; each entry is an `apiFulfillmentOption` carrying `endpoints[]` (`endpointUrl`, `authorizationTypes`, `integrationProtocols`, `schemas`, `estimatedCostDescription`) beside `accessModels[].agenticCommerce.paymentProtocols` and `usageInstructions`. A product can have several delivery options, so the response is a list of options each with its own endpoint list. Source: <https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-connector-aws-marketplace.html>, connector version 1.0.0.

**5. One endpoint URL is one product identity.** Seller Guide: *"An endpoint signs quotes for one product. To list two Agentic Commerce products, sign a different `settlement.product_id` for each."* The quote's `iss` must be the registered endpoint URL and the payment token's `aud` must equal that same `iss`, so two URLs cannot share one product's quote identity.

## What PayStage serves today

Probed 2026-12-20 (artefacts in the lane's `artefacts/aws-reads/`):

| host | `/` |
|---|---|
| `api.paystage.xyz` | 404 (the paid routes answer: `POST /v1/evaluate_mcp_payment` → 402) |
| `intel402.xyz` | 200, the static lander |
| `vouchguard.app` | 200, the VouchGuard Next app |
| `api.intel402.xyz` | 000 — no host |
| `api.vouchguard.app` | 000 — no host |

So the only x402 endpoint URL is `api.paystage.xyz`: intel402's `llms.txt` says *"Live: the three routes are served at https://api.paystage.xyz/v1/intel402"*, and vouchguard.app's `/.well-known/vouchguard.json` names `api.paystage.xyz` as an approved payee with `verify.api` on the same host. Neither property has an x402 endpoint host of its own, so neither needs a second product today.

## Why this repo changes nothing

No package, route or script in this tree reads Agentic Commerce delivery options: `aws:base`, `agentic-commerce`, `quoteToken` and `settlement.product` appear 0 times in `apps/`, `packages/` and `scripts/` (grep, 2026-12-20). The listing is account work on AWS, and the quote layer described by R586/R602 has no committed implementation here. The answer is documentation.

## Scope and caveats

- No AWS seller account: the field rules, wizard text and connector response are the documents' wording, not an observed console or API response. An unsigned Catalog API call is refused with 403 before any field is validated, so the 422 cannot be reproduced here.
- The exact `iss` string must match the registered endpoint URL character for character (*"Use the endpoint URL exactly as buyers call it"*), which is why host-versus-prefix is a product decision, not a display detail.
- A product with several delivery options could expose several endpoints through the connector, one per option; that is not a seller registering two URLs on one option.

## Rows

added: nothing in this lane's repo tree — the findings file is the deliverable; the answer rows live in the ops store (#1755 sub-question, #1756 one endpoint, #1757 why `endpoints[]`, #1758 response shape, #1759 second product, #1760 product identity, #1761 what the properties serve, #1762–#1765 caveats and sources)
not added: a code change or a guard — nothing in this repo implements the Agentic Commerce quote layer, so a check would pass vacuously; the one guard that exists (ops `bin/check-agentic-commerce-quote.mjs`, row #1620) guards a fixture, not this repo

what this opens: **R705 / #1762-class work — which PayStage property, if any, should get its own Agentic Commerce product?** The answer is now per-endpoint-URL, so the question is whether a separate x402 host is worth a second product ID, signing key and 3% listing fee.
