# R616 / #1755 — one endpoint URL per Agentic Commerce delivery option

**Read 2026-12-20 (10:07 UTC, 23:07 NZDT). No AWS account, no payment, no database.**

## The answer: one

An AWS Marketplace Agentic Commerce delivery option carries **exactly one endpoint URL**. The
Catalog API says it twice, in the field description and in the validation table:

> `Endpoints` (array) (required) – The API endpoints available for this offering. **Must contain
> exactly one endpoint.**
>
> **422 Too Many Endpoints** — You cannot provide more than 1 endpoint for API delivery options.

The console wizard agrees: the Agentic Commerce procedure has the seller *"Enter the endpoint URL:
the static HTTPS URL of your x402 endpoint"* — singular, one field. The Agentic Commerce field rules
for `ApiDeliveryOptionDetails` then constrain that one endpoint (`EndpointUrl` a static HTTPS URL,
no `{paramName}` placeholders, `AuthorizationTypes` exactly `["PAYMENT_TOKEN"]`,
`EndpointType`/`EndpointUrlParameters` not allowed), but never add a second.

Sources, read 2026-12-20:
<https://docs.aws.amazon.com/marketplace/latest/userguide/agentic-commerce-products.html> (wizard,
quote guidelines) and
<https://docs.aws.amazon.com/marketplace/latest/developerguide/work-with-saas-products.html>
(`ApiDeliveryOptionDetails` field rules and the 422 validation table).

## Why `endpoints[]` reads like a list

The buyer-side connector is not the seller-side API. `ListFulfillmentOptions` returns
`fulfillmentOptions[]`, and each `apiFulfillmentOption` carries `endpoints[]` with `endpointUrl`,
`authorizationTypes`, `integrationProtocols`, `schemas` and `estimatedCostDescription`. That is a
response schema wrapping an endpoint inside a delivery option, and a product may have several
delivery options. No seller document exposes several URLs on one. Source:
<https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-connector-aws-marketplace.html>,
connector version 1.0.0.

## What follows for PayStage

- **All seven paid routes under `api.paystage.xyz` stay one product** (R602): one endpoint URL
  (the host or common path prefix), one product ID, one quote-signing key, one listing, and the
  `aws:base` `accepts` entry appended to each route (R586).
- **A second endpoint URL is a second product.** AWS: *"An endpoint signs quotes for one product.
  To list two Agentic Commerce products, sign a different `settlement.product_id` for each."* The
  quote's `iss` must equal the registered endpoint URL, so two hosts cannot share one product's
  quote identity.
- **`intel402.xyz` and `vouchguard.app` are not separate x402 endpoint hosts today.** Probed
  2026-12-20: `intel402.xyz` → 200 (lander; its `llms.txt` says the three routes are served at
  `https://api.paystage.xyz/v1/intel402`), `api.intel402.xyz` → 000; `vouchguard.app` → 200,
  `api.vouchguard.app` → 000. If either later serves its own x402 endpoint host, that is a new
  product with its own product ID, signing key and `iss` — not a second URL on the first.

## Scope and caveats

- The console wizard, the Catalog API validation and `ListFulfillmentOptions` are the documents'
  wording, not an observed console or API response: no AWS seller account was used here.
- The docs describe one endpoint per delivery option and no multi-URL product. A product with
  several delivery options could in principle expose several endpoints through the connector, one
  per option; that is not the seller registering two URLs on one option.
- This answers the row only. Which property, if any, should get its own Agentic Commerce product is
  the child question R705, not this file.

## Rows

added: nothing in this lane's repo tree — the findings file is the deliverable; the answer rows live in the ops store (#1756 one endpoint, #1758 `endpoints[]` is the response shape, #1760 second URL means second product)
not added: a code change — no package or route in this repo reads Agentic Commerce delivery options, so there is nothing to change; the answer is documentation only

what this opens: **R705 — which PayStage property, if any, should get its own Agentic Commerce product?**
