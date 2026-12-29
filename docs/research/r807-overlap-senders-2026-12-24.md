# R807 — the 6 senders paying both payees are multi-seller x402scan buyers; x402scan seller rows are address-only

**Read 2026-12-24** from the R807 capture (`ops-run/docs/research/r807-overlap-senders-2026-12-24.json`), 7-day Base USDC
transfer scan for the shared `0x480cd4` and moonbeam's own `0x3574`, joined to the x402scan buyer list and seller rows.
This note is the attribution label behind row #1949; the console reads the same figures from
`apps/console/src/lib/shared-payee-overlap.generated.json`.

## Answer

**The 6 overlapping senders are all listed x402scan buyers and multi-seller buyers** — `unique_sellers` 24–352 (24, 45, 45, 120, 145 and 352). In the 7-day window they made 15,912 Base USDC transfers to 1,374 payees: 27 to the shared `0x480cd4`, 11
to `0x3574`, and 13,423 (84%) to 744 x402scan seller payees.

**The 46 listed buyers of the shared address** made 18,262 transfers to 1,436 payees: 188 to the shared address and 84%
(15,357) to 765 other x402scan seller rows.

**x402scan seller rows are address-only** — keyed by recipient address with no host/name field. `0x480cd4` = 24 tx · 10
buyers · $23.66; `0x3574` = 5 tx · 4 buyers · $0.007. **x402scan names neither moonbeam nor bitrefill for these rows.**

**The overlap is not the shared payee's demand:** 27 of their 15,912 transfers (about 0.17%) go to the shared address. The 6 are general multi-seller buyers, not moonbeam or bitrefill customers.

## The numbers

| | value |
|---|---:|
| 6 overlap senders — all listed x402scan buyers | yes (`unique_sellers` 24, 45, 45, 120, 145, 352) |
| 6 overlap senders' 7d transfers | 15,912 (1,374 payees) |
| — to shared `0x480cd4` / own `0x3574` | 27 / 11 |
| — to x402scan seller payees | 13,423 (84%) across 744 payees |
| 46 listed buyers' 7d transfers | 18,262 (1,436 payees) |
| — to shared / own | 188 / 11 |
| — to x402scan seller payees | 15,357 (84%) across 765 payees |
| x402scan seller row `0x480cd4` | 24 tx · 10 buyers · $23.66 |
| x402scan seller row `0x3574` | 5 tx · 4 buyers · $0.007 |

## Where the label appears

- 402board market tab: the `PayerOverlapTop8` cross-seller payer-overlap section, as the shared-seller-row callout
  (`SharedSellerOverlapCallout`).
- `/market/payees`: the shared-seller overlap panel beside the shared-payee attribution (`SharedSellerOverlapPanel`).
- This note and the dated record `apps/console/src/lib/shared-payee-overlap.generated.json` (read date 2026-12-24).

## What this settles

1. The 6 overlapping senders are multi-seller x402scan buyers (24–352 sellers), and only 27 of their 15,912 transfers
   land on the shared address — the overlap is not the shared payee's demand.
2. x402scan names no host on these seller rows: they are keyed by recipient address only.
3. The 46 listed buyers of the shared address are marginal to its flow: 188 of 18,262 transfers go there, and 84% go to
   765 other x402scan seller rows.

## Rule

Any copy on the overlap or the shared seller row uses these numbers and cites the address-only x402scan row — never a
named host as the x402scan seller, and never the overlap as the shared payee's demand.
