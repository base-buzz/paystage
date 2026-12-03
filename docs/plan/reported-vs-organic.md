# Reported and organic, side by side (#671)

**Status:** plan, committed before any code. **Read date:** 2026-12-03.

## The defect this fixes

R47 put our 30-day figure within **1.8%** of x402stats' raw **$2,096,722**. That is independent confirmation the
market number is real. It is also incomplete: x402stats publishes its **organic** figure at **82% of raw**, because a
large share of the "market" is facilitated settlement throughput — USDC moving through a facilitator's own settlement
wallet — rather than buyers paying sellers. Publishing only `reported` invites the reader to treat turnover as
demand. Publishing both answers the question the first one raises.

## What `reported` counts

`reported` is the income figure the observatory capture already publishes: **USDC transfers to seller payout
addresses in the capture's window, all networks**, after the existing >100×-median outlier rule. It is the
observatory's count, not our index, not HTTP calls, and not invoices. The page shows the same window and read date
the capture carries (today: **7 days to 2026-12-03**), because a figure without its window is not a figure.

## What `organic` removes, and why

```
organic = reported − settlements to excluded facilitator settlement addresses
```

A facilitator settles many sellers' payments through a wallet it controls. When that wallet is read as a seller, its
inflow is aggregated throughput, not a sale: the buyers paid someone else, and the facilitator only moved the money.
Leaving those addresses in the population inflates the market and can put the facilitator at the top of a seller
ranking, which is a category error, not a ranking. `organic` subtracts the income attributable to those addresses
and keeps `reported` visible beside it. It does **not** attempt the other x402stats filters (minimum revenue, buyer
count, dust); those need per-seller buyer data this capture does not carry, and pretending to apply them would be a
second, unstated correction.

## Where the exclusion list lives, and how it is versioned

- Path: `data/exclusions/facilitator-addresses.json`.
- It is a **versioned data file**: `version` increments whenever an entry is added, removed or re-sourced, and
  `readOn` is the date the whole list was last checked. Each entry carries `address`, `operator`, `source` (the URL
  that says the address belongs to that facilitator) and `readOn` (the date that URL was read). An entry missing any
  of the four is invalid; the schema check and the tests refuse it.
- Only addresses with a live source and a date may enter. An address we cannot attribute stays out of the file and is
  counted in the "checked but not attributable" line rather than being guessed into the list.
- In this pass the list takes the three facilitators x402stats names in its organic methodology (Meridian, RelAI,
  FluxA) and their published settler addresses, read from `x402stats.io/methodology` and the
  `x402-trust.com/facilitator/<name>` pages on **2026-12-03**. Nine addresses, three operators, every one sourced.

## What the page says beside each figure

Both figures appear in the same block, each with its definition on the same line a reader meets the number:

- **Reported · 7 days:** the observatory's USDC income after the outlier rule, with the capture date.
- **Organic · 7 days:** reported minus settlements to the facilitator addresses on the exclusion list, with the
  subtraction shown.
- **The list:** file name, version, date, number of addresses and operators, and how many of those addresses appear
  as payees in this capture.
- **What could not be removed:** the capture carries per-provider income but **no payee address for most providers**.
  The page says how many excluded addresses were present, how many were not, and that `organic` equals `reported`
  here only because nothing was removable — never that the market is wholly organic.
- **What is not reproduced:** the R47 30-day figure and x402stats' 82% belong to a 30-day capture that is not in this
  repository. The page does not print a 30-day number from the 7-day committed bytes, and does not present the
  partial subtraction as the whole correction.

## The ranking rule

An address on the exclusion list may not appear as a seller in the market ranking. `deriveMarket` removes a seller
whose known payee is excluded **from the ranked rows only**: the seller still counts in `reported` and in the
"settled sellers" population, and the view reports `excludedFromRanking` so the removal is visible. A settlement to
an excluded address is not attributed to a ranked seller; it is counted in the join's dropped total.

## Done when

1. `data/exclusions/facilitator-addresses.json` exists, versioned, with a source and a date on every entry.
2. Both figures render with their definitions and the list's version/date.
3. A test constructs a provider whose payee is on the list and asserts it is absent from the ranking while still
   counted in `reported`.
4. Tests cover: both figures render with definitions, `organic ≤ reported`, the ranking filter, and the schema
   refusing an entry with no source or no date.
5. `node scripts/ci-local.mjs` passes; nothing is pushed.
