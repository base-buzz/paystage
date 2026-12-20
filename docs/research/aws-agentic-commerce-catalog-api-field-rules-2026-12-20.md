# AWS Agentic Commerce Catalog API field rules and wizard text — read from docs, not the console (row #1763)

**2026-12-20. What the Catalog API and the listing wizard require for an Agentic Commerce delivery option, each fact with its provenance, and an explicit record of what could not be observed from this session: no AWS seller account, and the console is behind a sign-in.**

## Why this file exists

Row #1763 is the caveat that travels with the Agentic Commerce findings (the one-endpoint-per-delivery-option family, #1754/#1756): *"No AWS seller account in this session: the Catalog API field rules and the wizard text are read from AWS docs, not observed in the console."* A caveat in prose is easy to forget and then easy to quote as if it were an observation. This file makes it specific: the exact sentences, where each one came from, and what a session without a seller account can and cannot check.

## Provenance

| what | source | how | read |
|---|---|---|---|
| Catalog API field rules | [Work with SaaS products](https://docs.aws.amazon.com/marketplace/latest/developerguide/work-with-saas-products.html) (AWS Marketplace Developer Guide) | fetched, HTTP 200 | 2026-12-20 |
| wizard procedure and quote rules | [Listing Agentic Commerce products](https://docs.aws.amazon.com/marketplace/latest/userguide/agentic-commerce-products.html) (AWS Marketplace Seller Guide) | fetched, HTTP 200 | 2026-12-20 |
| the same `Endpoints` rule in code | [`ApiEndpoint`/`AddApiDeliveryOptionDetails` shapes](https://github.com/awslabs/aws-marketplace-catalog-api-shapes-for-python) (AWS-published SDK models) | fetched from the default branch | 2026-12-20 |
| the console itself | `console.aws.amazon.com` / AWS Partner Central | **not observed** — sign-in, no seller account | — |
| the Catalog API itself | `catalog.marketplace.us-east-1.amazonaws.com` | probed unsigned, see below | 2026-12-20 |

## The Catalog API field rules

From `ApiDeliveryOptionDetails` when `AccessModels` contains `AGENTIC_COMMERCE` (Developer Guide, quoted):

- **`Endpoints`** (array, required) — *"The API endpoints available for this offering. Must contain exactly one endpoint."* The synchronous-validation table gives the rejection: *"Too Many Endpoints | You cannot provide more than 1 endpoint for API delivery options. | 422"*.
- **`AccessModels`** (array) — *"Must contain exactly 1 value"*: `REGISTRATION_WITH_SELLER` or `AGENTIC_COMMERCE`. *"You can't change it after you add the delivery option."*
- **`AgenticCommerceConfiguration`** (object, required on `AddDeliveryOptions` when `AGENTIC_COMMERCE`) — `PaymentProtocols` *"Must contain exactly 1 value: `X402`"*, and `PublicKeySource` (`Type` `JWKS` or `KMS`).
- **`JwksUri`** — *"must begin with `https://`, and its path must contain `/.well-known/` and end in `.json` … 8–2,048 characters."*
- **`QuickLaunchEnabled`** (boolean) — *"must be `false`"* when `AGENTIC_COMMERCE` is the access model.
- **`AuthorizationTypes`** (array, required) on every endpoint — *"When `AccessModels` contains `AGENTIC_COMMERCE`, must be exactly `["PAYMENT_TOKEN"]`."*
- **`EstimatedUsageCost`** (string, conditional) — *"Required when `AccessModels` contains `AGENTIC_COMMERCE` … 1–200 characters."*
- **`EndpointType` / `EndpointUrlParameters`** — *"Not allowed when `AccessModels` contains `AGENTIC_COMMERCE`."*

**The second, machine-readable source agrees on the endpoint cardinality.** The AWS-published shape for `AddApiDeliveryOptionDetails` declares `endpoints: Annotated[List[ApiEndpoint], Field(min_length=1, max_length=1)]` (alias `Endpoints`). That is the same rule as the prose "exactly one endpoint", expressed where a generator, not a writer, enforces it — still AWS's published contract, still not an observed API response.

## The wizard text

The Seller Guide's *To add the Agentic Commerce delivery option* procedure, quoted: *"Enter the endpoint URL: the static HTTPS URL of your x402 endpoint."* It also says the product ID goes in every quote as `settlement.product_id`, and *"An endpoint signs quotes for one product. To list two Agentic Commerce products, sign a different `settlement.product_id` for each."*

This is the wizard **as documented**. The console's rendered labels and validation messages were not seen.

## What was not observed, and what it would take

- **The console.** AWS Partner Central and the Marketplace listing wizard require an AWS sign-in; this session has no AWS account, seller profile or product.
- **The Catalog API.** An unsigned call is refused before any field is validated:

  ```
  $ curl -s -o /dev/null -w '%{http_code}' -X POST https://catalog.marketplace.us-east-1.amazonaws.com/ListEntities \
      -H 'content-type: application/json' -d '{"Catalog":"AWSMarketplace"}'
  403      # body: {"message":"Missing Authentication Token"}
  ```

  So no 422 (the "Too Many Endpoints" rejection) can be reproduced here either: it needs IAM credentials and a real product.
- **What would close the caveat:** an AWS seller account (the registration steps are tax, USD bank, KYC where applicable, and bank verification) and a product ID. That is an identity-and-money gate, not a research step, so it stays a caveat until an operator opens the account.

## Rows

added: nothing new — this file is the provenance record for row #1763, not a new finding; the field rules it covers are #1754/#1756's.
not added: a guard that fails a doc quoting an AWS console observation without a transcript — there is no console transcript anywhere in this repo, so the check would pass vacuously.
