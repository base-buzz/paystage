# NZ entity record — the release gate (UNPUBLISHED)

**Status: built, tested, not published.** The endpoint exists in the Worker and can be run
internally. It must not be publicly listed, announced or sold until every item below is answered in
writing. This is the operator's model: **build now, licence before release** — and the product
enforces it, rather than leaving it to a launch checklist.

## The product

`GET /v1/nz/entity?id=<nzbn>` — one MBIE-derived NZ business entity record. The route is in
`apps/hosted/src/routes/nz-entity.ts`; the client and normaliser are in `apps/hosted/src/mbie/`; the
hand-applied DDL is `apps/hosted/sql/nz_entity.sql`.

## The gate as implemented

`MBIE_PUBLISH_APPROVED` must be the exact string `true`. Anything else — unset, `false`, `TRUE`,
`yes` — returns:

```json
{ "status": 503, "error": "mbie_publish_not_approved", "is_retriable": false }
```

The check runs before the free tier and before the x402 payment middleware, so an unapproved
deployment cannot take money for the record. This is backlog row #665, tag `resale`, in
[`docs/legal-gates.json`](legal-gates.json), expressed in the route.

The 200 body — served internally only — carries one `provenance` object:
`source` (`MBIE NZBN register`), `version` (the stored `sourceVersion`, or `null` when MBIE supplied
none and the record's `notes` say so) and `readAt` (the stored `observedAt`, the ingestion read
time). The route copies both out of the stored record; it never reads the clock while answering.
The block is deliberately not in the public OpenAPI document until this gate opens.

## What must be true before setting it to `true`

1. **The exact dataset and endpoint named in writing**, with the licence that applies to *that*
   dataset — not to `mbie.govt.nz` in general.
2. **The API Developer Portal Terms of Use read and its constraints encoded.** The bulk-data
   agreement's ban on reselling raw files does not automatically bind an API consumer, but the API
   terms do. We use the API, not the bulk register download.
3. **Attribution and the derived statement are visible in the response**, not only on a page. They
   are: every record carries the `licence` object (source MBIE, CC-BY-4.0, licence URL,
   `derived: true`, the changes we made, and the no-endorsement sentence).
4. **The field allowlist is confirmed against the Privacy Act 2020 question.** The normaliser reads
   only names, identifiers, statuses, dates and filing metadata. Addresses, emails, phone numbers and
   birth dates are excluded even when the payload carries them.
5. **Neither `business.govt.nz` nor `tradingstandards.govt.nz` contributes anything.** Both default
   to CC BY-NC 4.0 (non-commercial), so no content from either may enter this paid product without
   express permission. The endpoint draws only on the MBIE NZBN API.

The licence basis and the remaining question are recorded at
`/work/ops/docs/specs/mbie-licence.md` (operator volume). The short version: NZGOAL/CC-BY 4.0 and
the non-copyrightability of raw facts support selling original analysis; the API terms and the exact
dataset's licence still need the written confirmation that this gate waits for.

## What is already safe to do

- build, test and run the endpoint internally;
- pull from MBIE, normalise, store versions and inspect diffs;
- measure the schema with the free tier and the paid handshake on testnet;
- mention the work internally, with this file's status attached.

## What is not allowed yet

- adding the path to `llms.txt`, the agent manifest, the OpenAPI document, a directory or any landing
  page;
- announcing it publicly, or describing it as live, available or for sale;
- setting `MBIE_PUBLISH_APPROVED=true` in a public deployment.

The route-docs checker excludes this one path while it is unpublished
(`scripts/check-route-docs.mjs`), because adding it to the public agent lists would be the listing
the gate exists to prevent. Remove the exclusion in the same change that opens the gate.
