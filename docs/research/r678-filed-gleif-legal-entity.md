# #678a — a legal-entity record an agent can buy at the payment decision point, built on GLEIF's CC0 index

**Filed by the #678 seed harvester** (`bin/harvest-seeds.mjs`) from the first candidate that cleared every
requirement in [`docs/state/seed-queue.json`](../state/seed-queue.json): public access, an **open** resale
sentence that was read (not assumed), no personal data, a stated size above the floor, and a reason an agent
would pay with its own evidence.

## The row

**Build a per-call legal-entity record from the Global LEI Index: given a company name, return the resolved
LEI, legal name, jurisdiction, registration status, ultimate parent LEI/name and the GLEIF Golden Copy
publish date — served as a paid x402 route on the hosted app.**

The source is GLEIF's Global LEI Index and Golden Copy. It is **CC0 1.0** — *"The data on GLEIF’s website is
provided under a Creative Commons (CC0) license."* (`https://www.gleif.org/en/about/open-data`, read
2026-12-03) — reachable without a key or login at `https://api.gleif.org/api/v1/lei-records`, and it stated
**3,515,675 LEI records** in its own `pagination.total` at the 2026-12-03 read.

Why an agent pays: an agent that is about to pay a legal entity needs name → LEI → parent at the decision
point. GLEIF publishes a fuzzy-match index (*"you can search for LEIs via entity names, find LEIs by BIC
code or investigate corporate structures (search for parent and child relationships)"*, same API page), but
not a normalised, dated answer per payment. The derived record is the product; the CC0 index is the input.

## Done when

- `GET /v1/legal-entity?name=<company name>` on the hosted app returns a record with `lei`, `legalName`,
  `jurisdiction`, `registrationStatus`, `ultimateParent` (`{ lei, name }` or `null`) and
  `source.publishDate` from the GLEIF Golden Copy.
- An entity with no LEI returns `found: false` with no guessed identifier, and a name with several plausible
  matches returns the candidates rather than picking one silently.
- The response carries the GLEIF attribution and a link to the CC0 deed, as data inside the record — not
  only on a marketing page.
- A fixture test pins name → LEI and the parent chain (no network), and the OpenAPI document declares the
  route with its price and a 402.
- One x402-paid call settles on Base, and the settled tx is recorded beside the price.
- No natural-person field is served or stored: the record is legal entities only.

## Gate

`node scripts/ci-local.mjs` green, including `scripts/harvest-seeds.test.mjs`, plus one live 200 on the
deployed route. **No legal gate:** the source is CC0 and the record is not personal data. If a later version
joins another register (directors, owners, addresses), the `personal-data` gate in
[`docs/legal-gates.json`](../legal-gates.json) comes back and the owner-level fields need their own review
before they ship.

## Why the other three were not filed

| candidate | score | resale | failure |
|---|---|---|---|
| GLEIF LEI index | 12/12 | **open** — CC0 sentence read | **filed** |
| DOC Campsites (NZ) | 12/12 | open — CC BY 4.0 deed read | `too small` — the source states **328 records** |
| MBIE Companies Office bulk data | 8/12 | **restricted** — *"not use Bulk Data for direct marketing purposes or the creation of direct marketing lists for on-sale to other parties."* | `resale forbidden` |
| Italian PVP judicial auctions (Milan) | 8/12 | **unknown** — no reuse statement on any PVP page read | `personal data` — the detail response carries `soggetti` with `nome`, `cognome`, `cf`, `email`, `cellulare`, and the PDFs name debtors |

The DOC row is the useful negative: it scores the same 12/12 as GLEIF, so the score is a **filter, not a
verdict**. 328 records is a lookup table, not a feed. The MBIE row is the reason `unknown` and
`restricted` are first-class: an access route that exists is not a resale right, and the binding agreement
forbids the on-sale a paid product needs. The tribunal row is the rule that personal data is a failure, not
a feature: publication is not redistribution, and the existing normaliser stripping the `soggetti` block
does not create a reuse basis.

## What this does not establish

- That agents will pay this price. The why-pay line is a derivation argument backed by the source's own
  lookup capability, not a measured demand figure; the repo has no demand log to join against (#696).
- That the GLEIF API's rate limits or availability are adequate for a paid surface. The API answered
  without a key on 2026-12-03; no quota was measured.
- That the ownership chain is complete. Level 2 relationship data covers entities that report a parent and
  have an LEI; "no parent on record" is not "no parent".

## Source

- Harvester: [`bin/harvest-seeds.mjs`](../../bin/harvest-seeds.mjs), pure scoring and classification in
  [`scripts/lib/harvest-seeds.mjs`](../../scripts/lib/harvest-seeds.mjs), fixture test in
  [`scripts/harvest-seeds.test.mjs`](../../scripts/harvest-seeds.test.mjs).
- Queue and scorecard: [`docs/state/seed-queue.json`](../state/seed-queue.json).
- GLEIF: `https://www.gleif.org/en/about/open-data`, `https://www.gleif.org/en/lei-data/gleif-api`,
  `https://api.gleif.org/api/v1/lei-records`, all read 2026-12-03.
