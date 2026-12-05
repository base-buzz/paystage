# #789 — Oklahoma name matches: precision, measured beside recall

Read and measured **2026-12-05**. Measurement: [`data/r789/precision.json`](../../data/r789/precision.json).
Recall was measured in [`r704-oklahoma-bulk-hit-rate.md`](./r704-oklahoma-bulk-hit-rate.md) and is unchanged.
Published surface: **the `/unclaimed` page**, which renders
[`apps/console/src/lib/unclaimed-hit-rate.generated.json`](../../apps/console/src/lib/unclaimed-hit-rate.generated.json)
and re-derives both figures from their counts.

**Outcome: measured.** #704's 638 of 1,000 (63.8%) is **recall — names that matched at least one record**. It is not a
hit rate and it was not adjusted. Beside it, a random sample of **100 of the 638** recalled names found **16 matches
that plausibly belong to one person — 16.0%, 95% Wilson interval 10.1–24.4%**. That is precision, with its own
definition and its own denominator. The sample seed is `r789-precision-2026-12-05`.

## 1. What the two figures measure

| figure | definition | numerator / denominator |
|---|---|---|
| recall (#704) | **names that matched at least one record** by last name + given-name initial | 638 / 1,000 |
| precision (#789) | **matches that plausibly belong to one person**: a matching record carries the sampled full given name AND a usable `OwnerCity` AND a usable `OwnerAddress1` | 16 / 100 sampled |

The denominators are different on purpose. Recall is over every name drawn; precision is over names sampled **from the
matches**. Replacing one with the other, or computing both over the same n, is the error the row exists to prevent.

## 2. The second identifier

`OwnerName` alone is ambiguous: `SMITH J A` matches `SMITH JACK`, `SMITH JANE` and a business. The file carries three
address columns and `OwnerCity`, so a record can be checked for a **second identifier**:

- the matching row's given token must equal the sampled **full given name** (an initial-only record is not enough);
- the row must carry a usable `OwnerCity` (not blank, `UNKNOWN`, `UNK`, `N/A`, `NONE`);
- the row must carry a usable `OwnerAddress1` (not blank, `UNKNOWN`, `N/A`, `NONE`, a zero placeholder).

A name counts as plausible if **at least one** matching row meets all three. The field offsets and the usable-value
rules are in `scripts/r789-precision.mjs`; the CSV hash is checked against #704's SHA-256
(`e1657ff0…340c54`) while the file is streamed.

## 3. Result

| measurement | value |
|---|---|
| recalled names (sample frame) | 638 |
| sampled | 100 |
| plausible one-person matches | 16 |
| not plausible | 84 |
| precision | **16.0%**, 95% Wilson interval **10.1–24.4%** |

A stricter sensitivity, where the sampled full name must resolve to **exactly one address** (no homonym spread),
gives **3 of 100 = 3.0%, 95% CI 1.0–8.5%**. It is a floor: a person with two claims is counted against it. The gap
between 16% and 3% is the homonym problem itself — a full name can still fan out across many addresses.

## 4. What the pair means for the 1–5%

**The 1–5% assumption is untested by this data, not contradicted.** It is a claim-probability assumption about a
specific person: the chance that a screened person owns property. Recall measures whether a name returns a record;
precision measures whether a returned record carries a full name plus a city and address. Neither is a claim
probability, and neither moves the price band. The honest reading is that the product's bottleneck is **identity
resolution and claim verification**, and a name-only bulk join cannot settle the 1–5%.

## 5. Limits, stated

- One state, one annual file (published 2026-10-29); not projected to another state or vintage.
- The neutral names carry no city or address of their own, so the city and address **qualify a matched record**; they
  cannot narrow the query from the person's side. The precision figure is therefore a name-to-address corroboration
  rate, not a verified same-person claim.
- The decision rule is conservative: a record with a full name but no address counts against precision even if it is
  the same person. The figure is a floor on plausibility, not a ceiling.
- 24 of 2,000,784 records carry a stray quote in an address field; they are counted as address-unknown rather than
  guessed.

## 6. Reproduce

```
curl -o /tmp/r704/RegularFinderFile_20261029.csv \
  https://yourmoney.ok.gov/upd-property-records/RegularFinderFile_20261029.csv
sha256sum /tmp/r704/RegularFinderFile_20261029.csv   # e1657ff0594ed50b607676cfbb05a7e972681d14cbbd28ccc70eb26f8b340c54
node scripts/r789-precision.mjs --csv /tmp/r704/RegularFinderFile_20261029.csv \
  --match data/r704/ok-match.json --out data/r789/precision.json
node scripts/gen-unclaimed-hit-rate.mjs
node scripts/check-unclaimed-hit-rate.mjs   # re-derives both figures; zero denominator is an error, not 0%
```

## What this opens

A **verified claim-conversion** measurement, not another name-to-address figure: join a query-side identifier (address,
city, date of birth) to the file's owner record, then follow a sample of those matches to an actual claim filed or
paid. That is the only evidence that bears on the 1–5%, and it is the next row this answer produces.
