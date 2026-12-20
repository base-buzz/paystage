# R616 / #1757 — why the buyer connector returns `endpoints[]` as a list

**Read 2026-12-20 (10:30 UTC, 23:30 NZDT). Docs only: no AWS account, no console, no payment, no database.**

## The answer

**Because the endpoint is nested inside a delivery option in the response, not because the seller
registered several.** `ListFulfillmentOptions` returns `fulfillmentOptions`, a list, and each entry is
an `apiFulfillmentOption` that carries `endpoints[]` beside `accessModels[]` and `usageInstructions`.
A product can have several delivery options, so the response is a list of options, each with its own
endpoint list. On the seller side the Catalog API allows exactly **one** endpoint per delivery
option, so the array is a response schema, not a multi-URL capability.

## The evidence

**1. The connector's response shape.** The AgentCore AWS Marketplace connector (version `1.0.0`)
documents `ListFulfillmentOptions` as returning `fulfillmentOptions`, "a list. Each entry is an
`apiFulfillmentOption` with the following fields", and the table lists `endpoints[].endpointUrl`
("URL your agent calls"), `endpoints[].authorizationTypes`, `endpoints[].integrationProtocols`,
`endpoints[].schemas`, `endpoints[].estimatedCostDescription`, then
`accessModels[].agenticCommerce.paymentProtocols` and `usageInstructions`. The same page describes
the flow as `SearchListings` → optional `GetListing` → `ListFulfillmentOptions` ("gets back the
endpoint URL to call and its payment details"). Source:
<https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-connector-aws-marketplace.html>,
read 2026-12-20.

**2. The seller side is one endpoint.** The Catalog API's `ApiDeliveryOptionDetails` documents
`Endpoints` as:

> `Endpoints` (array) (required) – The API endpoints available for this offering. **Must contain
> exactly one endpoint.**

and its synchronous validation table rejects more:

> **422 Too Many Endpoints** — You cannot provide more than 1 endpoint for API delivery options.

The per-endpoint field rules constrain that one entry (`EndpointUrl` a static HTTPS URL with no
`{paramName}` placeholders, `AuthorizationTypes` exactly `["PAYMENT_TOKEN"]`, `EstimatedUsageCost`,
`EndpointType`/`EndpointUrlParameters` not allowed) but never add a second. Source:
<https://docs.aws.amazon.com/marketplace/latest/developerguide/work-with-saas-products.html>,
read 2026-12-20.

**3. What the list does not mean.** It does not let one product answer on several hosts or path
prefixes. The quote's `iss` must equal the endpoint URL registered on the listing, and the product
ID is the quote's `payTo` / `settlement.product_id`, so a second endpoint URL is a second product
identity with its own signing key. All seven paid routes under `api.paystage.xyz` remain one product
(one endpoint URL, the host or common path prefix); `intel402.xyz` or `vouchguard.app` would each be
a new product only if either ever serves its own x402 endpoint host, which neither does today
(`api.intel402.xyz` and `api.vouchguard.app` did not resolve at the 2026-12-20 probe).

## Scope and caveats

- The connector response is the documentation's schema, not an observed `tools/call` response: no
  AWS account or Gateway target was available in this lane.
- The docs describe one endpoint per delivery option. Several delivery options on one product could
  in principle expose several endpoints through the connector, one per option; that is different
  from a seller registering two URLs on one option.
- Nothing in the paystage tree reads Agentic Commerce delivery options, so there is no code to
  change for this answer.

## Rows

added: nothing new — the answer row already exists in the ops store (#1758: the response wraps an endpoint in a delivery option); this file is the repo-side record
not added: a code change — no package or route in this repo reads Agentic Commerce delivery options
not added: a row for the `endpoints[]` shape — it is a response schema, and #1750 already carries the one-endpoint-per-delivery-option rule

what this opens: already queued as R705 / #1762-class work — which PayStage property, if any, should get its own Agentic Commerce product
