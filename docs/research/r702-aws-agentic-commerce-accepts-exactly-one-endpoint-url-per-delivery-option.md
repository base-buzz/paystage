# R702 — one endpoint URL per Agentic Commerce delivery option

**2026-12-20. How many endpoint URLs can one AWS Marketplace Agentic Commerce product's delivery option carry? One.**

## The evidence

- **The Catalog API field.** `AddDeliveryOptions` → `ApiDeliveryOptionDetails.Endpoints` is documented as an array that **"Must contain exactly one endpoint"**.
- **Its synchronous validation.** More than one is rejected: **"Too Many Endpoints — You cannot provide more than 1 endpoint for API delivery options."** (422).
- **The console wizard.** The Agentic Commerce procedure asks for a single **"endpoint URL: the static HTTPS URL of your x402 endpoint"**.

No doc read says a seller can register two endpoint URLs on one product or delivery option. The buyer connector's `endpoints[]` is a response list on a fulfillment option, not a seller-side multi-URL field.

## Scope and caveats

- No AWS seller account was used: this is AWS documentation, not an observed console or API response.
- The API reference pages for these two shapes did not resolve on 2026-12-20 (the AWS Marketplace API Reference answered 200 with no content and the older catalog paths 404), so the quoted field rules are the wording R616 read from the developer-guide pages, not re-fetched here.

## What this opens

The seller-side field is settled; what a second endpoint URL would cost (a second product ID, signing key and `iss`) is the next question.

## Rows

added: nothing new — row #1756 is this answer; the multi-endpoint listing row is #1754
not added: a code change — the answer is a fact about AWS's API, and nothing in this repo implements the Agentic Commerce listing.
