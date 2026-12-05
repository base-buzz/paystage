# #704 — Oklahoma's bulk file: 1,000 neutral names, measured

Read and measured **2026-12-05**. Measurement: [`data/r704/ok-match.json`](../../data/r704/ok-match.json).
Name sample: [`data/r704/neutral-names.json`](../../data/r704/neutral-names.json).
Published surface: **the `/unclaimed` page**, which renders
[`apps/console/src/lib/unclaimed-hit-rate.generated.json`](../../apps/console/src/lib/unclaimed-hit-rate.generated.json)
and re-derives the rate from the counts.

**Outcome: measured.** The CSV downloaded, 1,000 neutral names were drawn deterministically and matched by last name +
given-name initial, and **638 of 1,000 names have at least one record** — 63.8%, 95% Wilson interval 60.8–66.7%. The
amount bands and two stricter sensitivities are below. The result does **not** confirm or revise the 1–5% the price band
rests on: that is a claim-probability assumption about a specific person, and this is a name-match rate. They are
different quantities, and the difference is the finding.

## 1. The file, the URL and the page that links it

| fact | value |
|---|---|
| Download URL | `https://yourmoney.ok.gov/upd-property-records/RegularFinderFile_20261029.csv` |
| Page that links it | `https://yourmoney.ok.gov/Oklahoma-Unclaimed-Property-Data-Portal` |
| Bytes | 472,620,888 |
| SHA-256 | `e1657ff0594ed50b607676cfbb05a7e972681d14cbbd28ccc70eb26f8b340c54` |
| Data rows | 2,000,784 |
| Columns | 25 |
| Columns used | `OwnerName`, `OwnerCity`, `RemainingCash` |
| Published | 2026-10-29 (file name `20261029`; `Last-Modified: Thu, 29 Oct 2026 14:15:18 GMT`) |
| Fetched | 2026-12-05T07:55Z, HTTP 200, `content-type: binary/octet-stream` |

The page is an Angular SPA, so the link is not in the served HTML: the route
`Oklahoma-Unclaimed-Property-Data-Portal` in `https://yourmoney.ok.gov/main.611d079f7d855578.js` renders the
`sws-data-portal` component, whose template carries
`href="/upd-property-records/RegularFinderFile_20261029.csv"` with `id="download-regular-master-list"`. The route itself
answers 200 with the SPA shell. The file is served by AmazonS3 through CloudFront and needs no authentication.

The byte size and SHA-256 agree with the file row #693 fetched on 2026-12-05, so this is the same build, not a newer
annual regeneration. **Nothing was substituted**: no other state, no sample invented in place of the file.

## 2. How the 1,000 neutral names were derived

The repo had no name list, so the sample is derived and committed with its derivation. It is drawn **independently of
Oklahoma's file** — a name was not chosen because it matched:

- **Surnames:** US Census Bureau, 2010 Census surnames (`Names_2010Census.csv`), weighted by the number of people
  carrying each name. The `ALL OTHER NAMES` aggregate row is dropped; the 162,254 listed surnames are the population.
- **Given names:** US Census Bureau, 1990 Census first-name distributions (`dist.female.first`, `dist.male.first`),
  weighted by frequency and pooled 50/50 across the two lists (the files give each name as a percentage of its own sex,
  so the even-sex-ratio assumption is stated, not hidden).
- **Draw:** Efraimidis–Spirakis weighted sampling **without replacement**, key `-ln(u) / weight` with
  `u = (int(sha256("<seed>|<kind>|<NAME>")[0..13 hex], 16) + 1) / 2^52`; the 1,000 smallest keys win. Seed
  `r704-neutral-2026-12-05`. The two independent draws are paired by rank.

The seed, both source URLs, their SHA-256 hashes and byte sizes are stored in `data/r704/neutral-names.json`. The same
source files and seed reproduce the same 1,000 names; a changed source file fails `scripts/r704-neutral-names.mjs --check`.

## 3. The match

- **Key:** `OwnerName` is surname-first (` LAMBRIGHT A C`), so the first token is the surname and the first character of
  the second token is the given-name initial. A name is a **hit** if at least one row matches surname + initial.
- **Entities skipped:** owner names carrying a legal suffix (`LLC`, `INC`, `TRUST`, `ESTATE`, `CORP`, `LP`, …) are not
  people, and counting a business as a person's hit would inflate the rate. The skip list is named in the script.
- **Records:** 24 of the 2,000,784 rows carry a stray quote in an address field, which breaks quote parity after
  `OwnerName`. The file is the state's and was not edited. Those rows are still counted and their owner name still
  matched; their city and amount are reported as unknown rather than guessed.
- **Sensitivities:** a **city-qualified** hit requires the matching row to carry a usable `OwnerCity` (not blank,
  `UNKNOWN`, `UNK`, `N/A`, `NONE`). An **exact-given** hit requires the file's second token to be a full given name equal
  to the sampled one; a record carrying only initials cannot match, so this is a conservative floor.

## 4. Result

| measurement | value |
|---|---|
| names screened (denominator) | 1,000 |
| names with at least one matching record | 638 |
| names with no matching record | 362 |
| city-qualified hits | 622 |
| exact-given hits (conservative floor) | 92 |
| matched rows in total | 31,081 |

The rate is **638 / 1,000 = 63.8%**, 95% Wilson interval **60.8% to 66.7%**. On the same denominator the city-qualified
subset is 62.2% (95% CI 59.2–65.2%) and the exact-given subset is 9.2% (95% CI 7.6–11.2%).

The median hit name matched **11** rows and the busiest matched 2,336, which is the shape of the problem: common
surnames return dozens of unrelated people. Because of that, the amount bands use **the largest single matched record**
for each hit name, not the sum across homonyms:

| largest matched record | hit names |
|---|---|
| under $50 | 0 |
| $50 to $99.99 | 53 |
| $100 to $499.99 | 188 |
| $500 to $999.99 | 57 |
| $1,000 or more | 340 |

## 5. Does it confirm or revise the 1–5%?

**Neither.** The 1–5% is a claim-probability assumption: the chance that a screened **person** turns out to own property.
This measurement counts whether the bulk file returns **any record for a name**. A common name returns a record for
someone else, so the 63.8% is an upper bound on screening *recall*, not a claim probability. The exact-given rate at 9.2%
is the closest this file gets to precision without an address or city to disambiguate — and it is still inflated by
homonyms, while undercounted where the file stores initials only.

What can be said from the measurement:

- the file returns something for most neutral names (63.8%), so the product's bottleneck is **identity resolution**, not
  recall;
- a name-only match is weak evidence of ownership: the median hit name has 11 unrelated records;
- the 1–5% input stays an **assumption**, now sitting beside a measured name-match rate rather than alone. Nothing here
  moves the price band.

## 6. Limits, stated

- One state, one annual file (published 2026-10-29); the rate is not projected to another state or another vintage.
- US national name frequencies are a documented neutral population, not an Oklahoma-specific one. Oklahoma's surname mix
  is not measured here.
- The neutral names carry no city or address, so the city field can only qualify a matched row, not narrow the query.
  That is why precision is unmeasured.
- "Hit" means the file returns a row, never that the row belongs to the sampled person.

## 7. Reproduce

```
curl -o /tmp/r704/RegularFinderFile_20261029.csv \
  https://yourmoney.ok.gov/upd-property-records/RegularFinderFile_20261029.csv
node scripts/r704-neutral-names.mjs --surnames /tmp/r704/Names_2010Census.csv \
  --female /tmp/r704/dist.female.first --male /tmp/r704/dist.male.first \
  --out data/r704/neutral-names.json
node scripts/r704-match.mjs --csv /tmp/r704/RegularFinderFile_20261029.csv \
  --names data/r704/neutral-names.json --out data/r704/ok-match.json
node scripts/gen-unclaimed-hit-rate.mjs
node scripts/check-unclaimed-hit-rate.mjs   # re-derives the rate; zero denominator is an error, not 0%
```

## What this opens

A precision measurement, not another recall number: join a query-side city or address (or a second identifier) to the
1,000 names and measure how many of the 638 name matches belong to the screened person. That is the quantity the 1–5%
price input actually means, and it is the next row this answer produces.
