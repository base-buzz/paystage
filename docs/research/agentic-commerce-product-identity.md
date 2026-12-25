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
