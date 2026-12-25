# Agentic Commerce: `endpoints[]` is the connector's response shape, not a seller field for several URLs

**2026-12-20. Read from the AWS documents in this lane (no AWS account, no console, no payment).**

## Bottom line

The buyer connector returns `endpoints[]` as a list because `ListFulfillmentOptions` wraps an endpoint inside a fulfillment option, and the endpoint field is itself an array on the wire. It is not evidence that the seller registered several URLs: the Catalog API's `Endpoints` array **"Must contain exactly one endpoint"**, and the console wizard asks for **"the endpoint URL"** in the singular. This matches R602's reading (one Agentic Commerce product covers all seven PayStage routes because the product is keyed to the endpoint URL prefix, not the route).

## The evidence

**1. The seller API caps the endpoint array at one.** `ApiDeliveryOptionDetails.Endpoints` is documented as: *"The API endpoints available for this offering. Must contain exactly one endpoint."* Its synchronous validation table agrees: **"Too Many Endpoints — You cannot provide more than 1 endpoint for API delivery options." (422)**. Source: <https://docs.aws.amazon.com/marketplace/latest/developerguide/work-with-saas-products.html>, read 2026-12-20.

**2. The connector's response nests an endpoint inside a fulfillment option.** The connector page: *"`ListFulfillmentOptions` returns `fulfillmentOptions`, a list. Each entry is an `apiFulfillmentOption` with the following fields:"* — `endpoints[]` (`endpointUrl`, `authorizationTypes`, `integrationProtocols`, `schemas`, `estimatedCostDescription`), `accessModels[].agenticCommerce.paymentProtocols`, and `usageInstructions`. The tool description is the same sentence without the nesting: *"Returns a product's fulfillment options, including the callable endpoint URL and its payment protocol details."* Source: <https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-connector-aws-marketplace.html>, connector version 1.0.0.

**3. Other response arrays prove the list shape is the schema's, not the seller's.** The same response carries `accessModels[]`, while the seller field *"Must contain exactly 1 value"* (`REGISTRATION_WITH_SELLER` or `AGENTIC_COMMERCE`), and it nests `paymentProtocols` in a list although *"PaymentProtocols must contain exactly 1 value: X402"*. A response array therefore does not imply seller-side multiplicity: it is how the connector serialises the shape, and the cardinality rule lives in the seller API.

**4. The console wizard is singular.** For the Agentic Commerce delivery option: *"Enter the endpoint URL: the static HTTPS URL of your x402 endpoint."* One field, one URL. Source: <https://docs.aws.amazon.com/marketplace/latest/userguide/agentic-commerce-products.html>, read 2026-12-20.

**5. Why `fulfillmentOptions[]` is a list at all.** It is a list of delivery options, not a list of endpoints per option. The tool takes `maxResults` (1–50) and `nextToken`, so multiple entries are expected, and the Catalog API keys delivery options by type rather than refusing a second one outright: its async error is `DUPLICATE_DELIVERY_OPTIONS` — *"You provided one or more delivery option types that already exist for this product."* Each option then contributes its own `apiFulfillmentOption`, and each of those carries the endpoint array capped at one.

## What follows for PayStage

- All paid routes under `https://api.paystage.xyz` remain **one** product: one registered endpoint URL, one product ID, one quote-signing key, one listing. The `aws:base` `accepts` entry is appended per route, but the product is the endpoint URL prefix.
- The `endpoints[]` list is not a second listing and not a reason to register per route. A second product is for a different endpoint URL (another host or a prefix outside the registered one), which is the question R616 answered.
- Nothing in this repo reads Agentic Commerce delivery options, so there is no code to change: the answer is documentation.

## Scope and caveats

- No AWS seller account was used: the field rules, wizard text and connector response are the documents' wording, not an observed console or API response.
- The length of `endpoints[]` in a live connector response is not documented. What is documented is that the seller side accepts exactly one endpoint per delivery option; a response with more than one entry would need an explanation the docs do not give (for example, entries aggregated across a product's several delivery options).
- `endpoints[]` is a response field of `apiFulfillmentOption`, beside `accessModels[]` and `usageInstructions`; it is not a field of the product or of the listing.

## Sources (read 2026-12-20)

- <https://docs.aws.amazon.com/marketplace/latest/userguide/agentic-commerce-products.html>
- <https://docs.aws.amazon.com/marketplace/latest/developerguide/work-with-saas-products.html>
- <https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-connector-aws-marketplace.html>

## Rows

added: nothing new — this file is the answer to row #1758; the listing and product-identity rows already exist
not added: a code change — no package or route in this repo reads Agentic Commerce delivery options, so there is nothing to change
