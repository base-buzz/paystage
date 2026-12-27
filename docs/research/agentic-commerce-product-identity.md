# Agentic Commerce: an endpoint URL is a product identity

**2026-12-20. Docs-only research (no AWS account, no console, no payment in this lane).** This note records the
cardinality rule for AWS Marketplace Agentic Commerce products and what it means for PayStage's properties. It is the
repo-side record of the question; the full research note lives in the operations tree (R616) and the listing steps in
[#1601](https://paystage.xyz/backlog).

## The rule

Three sentences from the AWS and skill docs decide it:

1. **AWS Marketplace seller docs:** *"An endpoint signs quotes for one product. To list two Agentic Commerce products,
   sign a different `settlement.product_id` for each."*
2. **The AWS seller skill:** the signer's `service_url` becomes the quote's `iss` and **MUST** equal *"the endpoint URL
   registered on the listing"*.
3. **The payment-token procedure:** `aud` must equal *"your endpoint's own issuer value, the `iss` that you put in your
   quotes"*.

So the endpoint URL is not a display string on the product; it is the issuer identity the quote is signed under and the
audience the payment token is bound to. Two endpoint URLs cannot share one product's quote identity.

## One product, one endpoint URL

- The Catalog API (`AddDeliveryOptions` → `ApiDeliveryOptionDetails`) documents `Endpoints` as an array that *"Must
  contain exactly one endpoint"*, and its synchronous validation rejects more: **"Too Many Endpoints — You cannot
  provide more than 1 endpoint for API delivery options."** (422).
- The console's Agentic Commerce wizard asks for a single **"endpoint URL: the static HTTPS URL of your x402
  endpoint"**.
- `ListFulfillmentOptions` returns `fulfillmentOptions[]`, each with `endpoints[]`; that list is the connector's
  response shape for a delivery option, not a seller field for several URLs. A product may have several delivery
  options; no seller-side multi-URL field is documented.

## What that means for PayStage

- Every paid route under `https://api.paystage.xyz` is **one** product: one endpoint URL, one product ID, one
  quote-signing key, one listing. The route is not the unit; the endpoint URL prefix is.
- A second host or a prefix outside the registered one needs a **second product with its own product ID and
  quote-signing key**, and a second 3% listing fee applies to its sales.
- No PayStage property has its own x402 endpoint host today (probed 2026-12-20 by the operations research lane, R616,
  and not re-probed here): `intel402.xyz` serves the lander whose `llms.txt` points at
  `https://api.paystage.xyz/v1/intel402`, and `api.intel402.xyz` / `api.vouchguard.app` do not resolve. The intel402
  paid routes are already inside the one registered prefix. Whether a separate host is worth a second product is a
  later question, not a listing detail.

## Caveats

- No AWS seller account in this session: the field rules and wizard text are read from the docs, not observed in the
  console.
- The exact `iss` string must match the registered endpoint URL character for character (host versus `/v1` prefix):
  *"Use the endpoint URL exactly as buyers call it"*.

## Sources (read 2026-12-20)

- <https://docs.aws.amazon.com/marketplace/latest/userguide/agentic-commerce-products.html>
- <https://docs.aws.amazon.com/marketplace/latest/developerguide/work-with-saas-products.html>
- <https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-connector-aws-marketplace.html>

## Policy (row 1927)

**2026-12-27.** The single Agentic Commerce product is `https://api.paystage.xyz`; a property gets its own product only when it serves its own x402 endpoint host.

- **One product today.** `https://api.paystage.xyz` is the only Agentic Commerce product: one endpoint URL per API delivery option (R702), one product ID, one quote-signing key, one listing. Its `/.well-known/x402` is the x402 manifest for the host.
- **The unit is the endpoint host, not the property or the route.** Every paid route under `api.paystage.xyz`, including the `/v1/intel402/*` routes, belongs to that one product. A second product is for a host (or path prefix) outside `https://api.paystage.xyz` that serves its own x402 resources.
- **`intel402.xyz` is a candidate, not a product.** Its lander and paid routes are on `https://api.paystage.xyz/v1/intel402`; it becomes a second product only once its paid routes resolve as its own endpoint host. **`vouchguard.app` is not an x402 endpoint host today**: `/api/keys` answers 405 to GET and it publishes `/.well-known/vouchguard.json`, not an x402 manifest.
- **A new product needs its own identity.** It publishes a new product with its own **product ID**, **quote-signing key** and `iss`; the `iss` must equal the registered endpoint URL character for character, because the signer's `service_url` becomes the quote's `iss` and `aud` must equal the endpoint's own issuer value. A second listing fee applies.
- **No property is listed as a product while its endpoint returns 404.** `docs/state/agentic-commerce-products.json` is the register; `node scripts/check-agentic-commerce-products.mjs` fails a property split without its own host, a listed product missing its identity fields, a product whose endpoint host has no known x402 route (offline), and (`--live`) a product whose `/.well-known/x402` returns 404 or names only another host's resources.

The exact rules come from [R616](./r616-agentic-commerce-second-endpoint-is-a-second-product.md), [R702](./r702-aws-agentic-commerce-accepts-exactly-one-endpoint-url-per-delivery-option.md) and [the endpoints-array note](./agentic-commerce-endpoints-array-is-the-connector-response-shape.md); the AWS sources were read 2026-12-20: [Agentic Commerce products](https://docs.aws.amazon.com/marketplace/latest/userguide/agentic-commerce-products.html), [SaaS products and delivery options](https://docs.aws.amazon.com/marketplace/latest/developerguide/work-with-saas-products.html), [the connector](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-connector-aws-marketplace.html).

Live host probe 2026-12-27 (this lane, GET): `https://api.paystage.xyz/` 404, `https://api.paystage.xyz/.well-known/x402` 200; `https://intel402.xyz/` 200, `https://intel402.xyz/.well-known/x402` 200 but its resources are all on `api.paystage.xyz`; `https://api.intel402.xyz/` does not resolve; `https://vouchguard.app/` 200, `https://vouchguard.app/.well-known/x402` 404; `https://api.vouchguard.app/` does not resolve. `intel402.xyz` is therefore still a discovery pointer, not its own x402 endpoint host.

Register: [agentic-commerce-products.json](../state/agentic-commerce-products.json). Guard: [check-agentic-commerce-products.mjs](../../scripts/check-agentic-commerce-products.mjs).
