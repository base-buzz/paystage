# #706 — Courts per document: 25–100 cents against Docket Alarm's $4, with the source cost settled

Read and fetched **2026-12-05**. Artefact:
[`apps/console/src/lib/courts-pricing.json`](../../apps/console/src/lib/courts-pricing.json),
derived by [`courts-pricing.ts`](../../apps/console/src/lib/courts-pricing.ts) and rendered on
[`/categories`](../../apps/console/src/app/categories/page.tsx). Test:
[`apps/console/tests/courts-pricing.test.ts`](../../apps/console/tests/courts-pricing.test.ts).

**Outcome: the band is stated with its benchmark, but the margin is not positive for a document at
PACER's cap.** At 25–100 cents a document the band clears the source only while the document is shorter
than 2.5 to 10 pages. At the 30-page / $3.00 cap it loses $2.00–$2.75 a document. That is the arithmetic
the row was missing: the price is publishable, but "a document" is not a single cost, and the page shows
the page count where each price stops working rather than quoting a margin that depends on an unmeasured mix.

## 1. The unit, stated: one document, not one lookup

The band prices **one document, delivered once**. It does not price a search, a lookup, an alert or a
subscription. PACER's own page makes the distinction necessary:

> "Anytime a search is performed you are charged a fee based on the number of pages generated in the
> search, even if the search displays 'no matches found.' There is no maximum fee for these searches."

`https://pacer.uscourts.gov/pacer-pricing-how-fees-work`, read 2026-12-05.

A lookup therefore has a different cost shape — per page generated, no cap — and cannot be put in this
table without its own measurement.

## 2. The benchmark: Docket Alarm, $4.00 per document

| | Docket Alarm | this band |
|---|---|---|
| measure | one document | one document |
| price | **$4.00** | **$0.25–$1.00** |
| differential | — | **$3.00–$3.75 cheaper; 75%–94% below** |

> "On top of that, you are charged only for what you use: $4 per document accessed, $3 per day for each
> case alert, and $3 per docket update."

`https://docketalarm.com/pricing`, read 2026-12-05. The $4 is their Pay-As-You-Go per-document price;
their Flat-Fee plan is $99 per user per month with unlimited document access and PACER fees billed
separately. Only the $4 figure is compared, on the same measure: one document.

## 3. What the source actually costs

PACER, `https://pacer.uscourts.gov/pacer-pricing-how-fees-work`, read 2026-12-05:

| source state | cost | exact sentence |
|---|---|---|
| quarterly waiver | **$0.00** | "Spend $30 or less on court records in a quarter and fees are WAIVED…" |
| one page | **$0.10** | "$0.10 per page:" |
| document at the cap | **$3.00** | "You won't be charged more than $3 per document." |
| billing threshold | — | "Users are billed on a quarterly basis if they accrue more than $30 in the previous quarter." |

The cap is 30 pages at $0.10, which the Judiciary's fee schedule states directly: "$0.10 per page, not to
exceed the fee for thirty pages" (`https://www.uscourts.gov/services-forms/fees/electronic-public-access-fee-schedule`,
read 2026-12-05). The PACER page states the cap in dollars, and that is the reading used here.

**CourtListener / Free Law Project** is the alternative, but it sells a subscription with a request cap,
not a document. `https://free.law/membership/`, read 2026-12-05:

> "Individual Memberships: Starting at just $10/month, individuals can access powerful research tools,
> receive member updates, and help sustain our mission."

The tiers are $10, $25, $50 and $100 per month. `https://www.courtlistener.com/help/api/rest/`, read
2026-12-05:

> "By default, authenticated users may make up to 5 requests per minute, 50 requests per hour, and 125
> requests per day."

Tier 4 raises the API cap to 25/minute, 300/hour and 1,400/day. The same API page says "Commercial
agreements are also available." but publishes no commercial price — so the commercial per-document cost
is **unverified**, and the page renders the word rather than a number.

## 4. The margin, per price point

`margin = price − cost`. Negative margins are shown as negative.

| our price | source at waiver ($0.00) | margin at waiver | source at cap ($3.00) | margin at cap | margin at one page ($0.10) | break-even pages |
|---|---|---|---|---|---|---|
| 25¢ | $0.00 | +$0.25 (+100%) | $3.00 | −$2.75 (−1100%) | +$0.15 (+60%) | 2.5 |
| 50¢ | $0.00 | +$0.50 (+100%) | $3.00 | −$2.50 (−500%) | +$0.40 (+80%) | 5 |
| 75¢ | $0.00 | +$0.75 (+100%) | $3.00 | −$2.25 (−300%) | +$0.65 (+86.7%) | 7.5 |
| 100¢ | $0.00 | +$1.00 (+100%) | $3.00 | −$2.00 (−200%) | +$0.90 (+90%) | 10 |

The break-even is `price ÷ $0.10`: 2.5, 5, 7.5 and 10 pages. Above that the per-document margin is
negative until the $3.00 cap. **No page-count distribution for real PACER documents is measured in this
repo**, so the share of documents that fit the band is **unverified**. That is why the page publishes the
break-even rather than a single margin for "a document".

**Correction to R70.** R70 said a record costing $0.10–$3.00 at the source and selling for $4.00 "leaves a
>30% gross margin". That is true at the one-page end (75% at $0.10 cost) and false at the cap: $4.00 − $3.00
= $1.00, a 25% margin. At this band's ceiling the cap is negative. R72's 20-document docket arithmetic —
$61 of source cost against $80 at $4 a document, a 24% margin — is consistent and is not revised here.

## 5. The licence gate: the right to redistribute is unverified

The Judiciary's electronic public access fee schedule,
`https://www.uscourts.gov/services-forms/fees/electronic-public-access-fee-schedule`, read 2026-12-05:

> "it is not intended for redistribution on the internet or for commercial purposes"

and, for a granted exemption:

> "the user receiving the exemption must agree not to sell the data obtained as a result, and must not
> transfer any data obtained as the result of a fee exemption, unless expressly authorized by the court"

Both sentences are attached to the free/exemption path. The schedule does **not** grant a paid account the
right to resell what it retrieved; it is silent on that case. Silence is not permission, so the right is
**unverified** and the page says no record is sold at this band until it is settled. The written request to
the Administrative Office is drafted in the ops repo (`docs/state/outbound-drafts/2026-12-03-ao-pacer-redistribution.md`);
no send path exists in this session.

## 6. What this changes, and what it opens

- The courts band is publishable as a **price**: 25–100 cents a document, 75%–94% below Docket Alarm's $4.
- It is **not** a positive per-document margin at the source's cap. It clears only documents under
  2.5–10 pages, or while the quarterly waiver applies. A product built on it needs a page cap or a
  per-page price, and that is a pricing decision the next build row has to make.
- Redistribution remains the gate, not the margin.
- **What this opens:** measure the page-count distribution of the documents a real docket returns. That is
  the one input that turns "the band fits some documents" into "the band fits this share of a docket",
  and it is the next cost measurement in this category.
