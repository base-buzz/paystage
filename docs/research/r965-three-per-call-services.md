# R965 — three per-call services: two resellable, one not

Read and fetched **2026-12-10**. Artefact:
[`human-services.json`](../../apps/console/src/lib/human-services.json), derived by
[`human-services.ts`](../../apps/console/src/lib/human-services.ts), rendered by
[`HumanServicesPricingSection.tsx`](../../apps/console/src/components/HumanServicesPricingSection.tsx) on
[`/pricing`](../../apps/console/src/app/pricing/page.tsx). Test:
[`human-services.test.ts`](../../apps/console/tests/human-services.test.ts).

**Outcome: only two of the three candidates the repo already priced have a resale path that can be
quoted.** The legal-entity lookup (GLEIF CC0) and the unclaimed-property screen (Wisconsin publishes the
register to locators) can be resold; court-document retrieval cannot, because PACER's fee schedule
disclaims redistribution and Docket Alarm's terms forbid reselling. That row is published as
`not resellable — <reason>` with no margin, which is what the row asked for when a lawful path is absent.

## 1. The three rows

| service | unit | third party | their price | our price | net margin |
|---|---|---|---|---|---|
| legal-entity registry lookup | resolved entity | GLEIF API | $0.00 (CC0, no key) | $0.05 | $0.04876 (97.5%) |
| unclaimed-property screening | one name | Wisconsin DOR register | $0.00 (download for locators) | 10¢–25¢ | $0.09876–$0.24876 (98.8%–99.5%) |
| court-document retrieval | one document | PACER / Docket Alarm | $3.00 cap / $4.00 | not offered | **none — not resellable** |

Net is `our price − third-party price − $0.00124`, the settlement observation in #945's
`settlement-cost.ts` (PayAI, read 2026-12-07). The gross figure is on the page beside it, so the fee is
visible rather than folded into a single number.

## 2. The resale basis, quoted

- **GLEIF** — *"The data on GLEIF’s website is provided under a Creative Commons (CC0) license."*
  (`https://www.gleif.org/en/about/open-data`, read 2026-12-03). CC0 permits commercial reuse and resale.
- **Unclaimed property** — *"An electronic copy of available assets for locators can be found on our
  Unclaimed Property homepage under Other Information and Resources."*
  (`https://www.revenue.wi.gov/Pages/FAQS/ucp-heir-finders.aspx`, read 2026-12-10). Wisconsin
  distributes the register to locators, the commercial finder role this product serves. **No separate
  reuse licence is published**; this is a distribution channel, not a copyright licence, and the page
  says so beside the basis.
- **Court documents** — not resellable. PACER: *"it is not intended for redistribution on the internet or
  for commercial purposes"* (`https://www.uscourts.gov/services-forms/fees/electronic-public-access-fee-schedule`,
  read 2026-12-05). Docket Alarm: *"Copying, renting, leasing, selling, lending, transferring,
  sublicensing, reselling, redistributing, modifying, altering, or creating derivative works from any
  part of the Services or our Intellectual Property."* (`https://www.docketalarm.com/TermsOfService`,
  read 2026-12-10).

## 3. Candidates rejected

- **CourtListener / Free Law Project** — the API page says *"Commercial agreements are also available."*
  but publishes no commercial price, so it is `unverified` for a margin (already recorded in
  `courts-pricing.json`).
- **Notarised / apostilled document handling** — no committed product price in this repo and no vendor
  terms permitting resale that were read. Not priced rather than priced by guess.
- **Title / deed searches** — county tariffs are public but no reuse statement was read, and this repo
  has no product price for a search.
- **Docket Alarm flat fee ($99/user/month)** — a subscription, not a per-call price; comparing it to a
  per-document margin would change the unit.

## 4. Provenance of the settlement constant

#945 and #958 are unmerged lanes, not on `origin/main` at this cut. The settlement module
(`settlement-cost.ts`, `settlement-cost.source.json`, `SettlementCostSource.tsx`) is taken unchanged
from `lane/945-fee-floor` (`fed2c93`) so there is **one** `$0.00124` constant rather than a second copy
that can drift. When #945 lands, the files are identical and no reconciliation is needed. #958's pass cap
lives on `/price-index` on its own lane; this section reuses its labelling convention, not its code.

## 5. What this opens

- A lawful resale for court documents needs a written redistribution right from the Administrative Office
  or a vendor licence; until then the row stays `not resellable`.
- The unclaimed row's basis is a distribution channel, not a licence. A state that publishes no locator
  file would move that row to `not resellable` without changing the arithmetic.
- **What this opens:** price a fourth candidate (apostille handling) only once a vendor's resale terms and
  a per-document price are both read — the page's `gapsFor()` will refuse it otherwise.
