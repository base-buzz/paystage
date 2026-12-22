# R972 — the access-barrier table

Built **2026-12-10** on `lane/972-access-barriers`, cut from `origin/main` (`59590f7`).

## What shipped

`/access-barriers` — one table, one row per vertical and data source: the barrier to consuming the
data, what it costs to hold that access, the source URL, the exact quoted sentence and the read date.
Seven rows across the three verticals the repo prices: legal-entity lookup, unclaimed property and
court documents.

| vertical | source | barrier | cost to hold | read |
|---|---|---|---|---|
| legal-entity lookup | GLEIF Global LEI Index | none | free — any interested party may access it, no charge | 2026-12-10 |
| legal-entity lookup | Companies House (UK) | registration | free — developer account + API key | 2026-12-10 |
| legal-entity lookup | OpenCorporates API Essentials | paid plan | £225 per month (500 calls/month) | 2026-12-10 |
| unclaimed property | Wisconsin DOR Available Assets for Locators | none | free — published for download | 2026-12-10 |
| court documents | PACER | paid plan | $0.10/page, $3.00/document cap, quarterly $30 waiver | 2026-12-05 |
| court documents | Docket Alarm | paid plan | $4.00/document PAYG; $99/user/month Flat-Fee | 2026-12-05 / 2026-12-10 |
| court documents | CourtListener commercial API | contract only | unknown — not stated | 2026-12-05 |

A source with no established access path is **not** a row: `unread` lists it with
`not read — <why>`. The one entry is OpenCorporates enterprise/bulk data, whose pricing page says
"Talk to a specialist" and publishes no number.

## Stacking decision

The shared object store already held the sourced facts, so this lane **merged** rather than
re-fetched:

```
59590f7 main
├── 8513525  #944  price-label.ts (the labelled formatter)
├── 86dd6d2  #965  human-services.json + /pricing section
├── 826f46f  #966  price-comparison.json + /compare/prices
├── 5ab4f32  #968  service-catalogue.ts + /catalogue
└── lane/972-access-barriers = main + 944 + 965 + 966 + 968 + this row
```

`lane/968-catalogue-gap` already contains #965 and #966 (its `86dd6d2` is the same tree as the
sibling `077cdfb`), so one merge brought all three. Both merges were clean.

**One integration fix was needed.** #965's `settlement-cost.ts` called
`directory.formatPrice(priceUsd)` — the pre-#944 one-argument signature. With #944 stacked, tsc
failed at `settlement-cost.ts:80`. The call now uses `price-label.formatPrice` with the explicit
`aggregate: "sub-cent price, chain not recorded"` label. The function is unused elsewhere; no
published number changed.

## What was re-read today, and what was reused

Re-read on 2026-12-10 because the lanes quoted a **licence**, not the **access condition**, and the
row's `none` barrier needs the access condition:

- `https://www.gleif.org/en/about/open-data` — "Any interested party can access and search the Global
  LEI Index free of charge via the GLEIF website using the LEI search tool." and "The data on GLEIF's
  website is provided under a Creative Commons (CC0) license."
- `https://www.revenue.wi.gov/Pages/FAQS/ucp-heir-finders.aspx` — "There is no license or
  registration requirement." and the download sentence quoted in the row.
- `https://www.api.gov.uk/ch/companies-house/` — free-of-charge sentence; reused for the cost.
- `https://developer.company-information.service.gov.uk/get-started` — the API-key sentence that
  makes the barrier `registration`.
- `https://opencorporates.com/pricing/` — re-read for the £225/month figure and the enterprise
  "Talk to a specialist" absence.

Reused from #965/#966 without re-fetching (dates as recorded there): PACER
(`pacer.uscourts.gov/pacer-pricing-how-fees-work`, 2026-12-05), Docket Alarm
(`docketalarm.com/pricing`, 2026-12-05 and 2026-12-10), CourtListener API
(`courtlistener.com/help/api/rest/`, 2026-12-05), OpenCorporates pricing (2026-12-10).

Not claimed: the GLEIF API is reachable without a key. The page does not say that in the sentence
we read, and the lane's old note says it without a quote. The table's `none` rests on the no-charge
and CC0 sentences, which is what the source states.

## The guard

`apps/console/tests/access-barriers.test.ts` (24 tests) fails when:

- a barrier or cost lacks a URL, exact sentence or read date;
- a `none` row has no `no-approval` sentence, or the sentence does not state the access condition
  (`NO_APPROVAL_SENTENCE` covers "free of charge", "no registration", "any interested party",
  "public domain", "CC0");
- a non-`none` row carries a no-approval sentence;
- a `paid plan` has no amount or no interval;
- a `registration` row has no registration route;
- a `manual approval` or `contract only` row does not read exactly `unknown — not stated`;
- an `unread` source does not begin `not read — <why>`;
- the rendered table loses any row's citation, or the census loses a zero.

`assertAccessBarriers()` runs at page import, so a bad row does not render at all.

## Negative proof

Marking the contract-only CourtListener row as `none` in the committed JSON:

```
FAIL  tests/access-barriers.test.ts
Error: access-barriers: incomplete access row — courtlistener-commercial-court-documents:
none: cost kind must be "free", got "contract-only";
courtlistener-commercial-court-documents: none: no quoted sentence proving no approval is needed
 ❯ assertAccessBarriers src/lib/access-barriers.ts:227
 ❯ src/app/access-barriers/page.tsx:39
EXIT:1
```

Restored, the suite is green. `npx tsc --noEmit -p apps/console` exits 0.

## What this opens

- A `manual approval` row can be added the moment a source publishes a written approval gate and a
  cost (or none). The state is supported and proven by fixture; no source read for these three
  verticals needed it, so the census prints 0 rather than inventing one.
- The unclaimed-property vertical is one state deep. A state-by-state barrier table (registration,
  agreement, manual release) is the next honest expansion, and it will need the same per-state read
  dates.
- The `unknown — not stated` shape is now reusable for the holder-notice sources, where Sovos has
  no public price.
