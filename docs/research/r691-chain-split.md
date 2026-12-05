# #691 — the per-chain split, measured weekly for the top 50 sellers

Published at `/market/chain-split`; machine-readable at `/api/market/chain-split`; series of record at
`apps/console/src/lib/market-chain-split.generated.jsonl`.

## What the two source artefacts carry

| field | source | what it is |
|---|---|---|
| `income7dUsd` | observatory capture, `market-snapshots/<date>-<sha>.json.gz` | one seller's trailing-7-day income, all chains |
| `networks` | same capture | the chains that seller advertises |
| `payers7d`, `transfers7d` | same capture | the seller's payer and transfer counts |
| `payoutAddressShared`, `largeValueAddress` | same capture | whether the payout address (or value) is shared |
| `income7dCounted`, `providers`, `withTransfer` | `market-series.jsonl` row for the same date | the counted market total and population |
| `excludedProviders` | same market row | the outlier host excluded from the counted total |

**Neither file has per-seller per-chain income.** The capture has one income figure per seller and a
list of chains; the market row has one counted total. The split therefore publishes only what the
bytes support:

- a seller listing **one** chain, with no shared payout address, is counted on that chain;
- a seller listing **several** chains is `multi-chain — split not measured`, and every per-chain cell is
  `null` with `status: "not measured"`;
- a seller with a shared payout address is `shared payout address — not measured`, even on one chain;
- no income is divided between chains, and a cell the capture cannot fill is never rendered as `$0`.

Attribution is **by advertised chain, not by a settlement log**: a seller advertising one chain is
counted there because that is what the capture can support, not because a transfer was observed on it.

## Why the series is one row per ISO week

Each row measures the trailing 7-day window named by its capture. The first capture in a week becomes
that week's row and is never rewritten; later captures in the same week wait for the next week. The
JSONL is append-only, and `scripts/check-market-chain-split.mjs` fails when a row's arithmetic stops
re-deriving or when a non-counted cell carries a number.

## The gap this leaves, stated

The corrected x402 share against a multi-chain denominator is **not measured**. The published x402
share is Base-only and joins Base transfers to known payees; the market denominator here is multi-chain.
Putting the two together without a per-chain x402 measurement would be the comparison R60 warned about,
so `x402Share.status` stays `not measured` until that measurement exists.

## Commands

```sh
node scripts/gen-market-chain-split.mjs            # append new weeks + refresh the JSON projection
node scripts/gen-market-chain-split.mjs --check    # re-derive each committed week from its capture
node scripts/check-market-chain-split.mjs          # static guard: arithmetic, append-only, labels
node --test scripts/market-chain-split.test.mjs    # negative cases, offline
```
