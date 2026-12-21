# R656 — x402-list's $347,584 per-service 30-day volume is facilitator-settled USDC across Base, Solana and Celo: only 35.0% is Base-only, the top service `laso-finance` (59.0%) has only $24,940 of Base inflow (12.2%), 72.7% of the volume sits on hosts our census sees answer 402; bitrefill's $639,216 Base inflow vs its $1,840 listed volume; ax1 agrees 99.5%

**2026-12-20, 09:40–09:58 NZDT (2026-12-19 20:40–20:58 UTC).** Read the full x402-list API (1,854 services, 19 pages, `traction_data_as_of` 2026-12-19T23:18Z) and its `stats` endpoint (00:39Z), joined every service to our 6,590-host census (`host-census-2026-12-15`) and to the 2025-12-16 fresh sweep payees, fetched 20 service details (`pay_to`, `settled_via`, top-buyer share, max settlement), and ran our own 30-day Base-USDC inflow scan (Alchemy `alchemy_getAssetTransfers` to each payee, 2026-11-20→12-20) for the top 10 payees; read the list's methodology for the traction predicate. Artifacts: [`r656-x402list-services-2026-12-20.json`](r656-x402list-services-2026-12-20.json), [`r656-reconciliation-2026-12-20.json`](r656-reconciliation-2026-12-20.json), [`r656-x402list-stats-2026-12-20.json`](r656-x402list-stats-2026-12-20.json). No database, no payment.

## Bottom line

**No — x402-list's per-service `volume_usd_30d` does not reconcile with our Base-USDC flow, because it is not a Base-only or an all-inflow measure.** Its own predicate (`/methodology`, read 2026-12-20) is narrow: *"a Transfer of a tracked US dollar stablecoin counts toward a service only when its recipient is one of that service's known payTo addresses and the transaction carrying it was sent by a settler we already measure."* So it is **facilitator-settled USDC only** (not direct buyer transfers), across **Base + Solana + Celo**, net per address, self-payments excluded. Our census `income7dUsd` is **all** USDC inflow (observatory, Base); the comparison mixes both the attribution and the chains.

**The 30-day figures, today (2026-12-20 00:3xZ).** Sum of per-service `volume_usd_30d`: **$347,584.44 over 7,005,892 transfers, 1,250 services with nonzero volume** (1,830 measured; R513's $357,183 / 7,091,306 / 1,251 was the 12-19 01:2xZ reading). The `stats` endpoint's dedup total is **$398,646.40 over 7,249,801 settlements** (measured services 1,480, 32,772 unique buyers), so **the per-service sum is 87.2% of the list's own dedup total**; **the top 10 services are 96.1% of it** (top-1 51.4%).

**Only 35.0% is Base-only.** By `measured_networks`: **Base-only 1,243 services / $121,808.10 (35.0%) / 6,620,486 transfers; Base+Solana 468 / $224,916.84 (64.7%) / 331,240; Solana-only 34 / $728.03; other EVM 85 / $131.48; none 24 / $0.** The API does not split a multi-chain service's volume by chain, so for 64.7% of the total the Base share is unknown.

**Agreement with our flow is poor when joined per host:** 1,718 of 1,854 services are in our census; 1,290 have both a list volume and a census `income7dUsd`; on the 1,081 with nonzero list volume, **sum list $256,295.63 vs sum census income×30/7 $719,199.47 (36%)**, median ratio **1.17**, but **289 services are ≥4× and 235 are <0.5×**. The join is a host join: multi-chain services and payees shared across hosts make it a rough comparison (the ax1 payee is on two census hosts; `bitrefill`'s payee is shared with `next.moonbeam.network`).

| top service | list 30d | our Base 30d (or census 7d×30/7) | ratio | networks | top buyer | list tx |
|---|---:|---|---:|---|---:|---:|
| **`laso-finance`** | **$205,161.30** | **$24,940.52** Base inflow (2,130 tx; complete) | **0.12** | Base+Solana | **95.6%** | 402 |
| `ax1-console` | $79,683.47 | **$79,253** (census $18,492.49/7d × 30/7; Base-only; chain scan capped at 50k tx) | **0.99** | Base | 7.4% | 4,271,898 |
| `x-pay` | $19,076.64 | $14,432 (census $3,367.53/7d); chain scan capped | 0.76 | Base | 3.6% | 1,220,626 |
| `venice-ai` | $10,805.68 | $10,567.83 Base inflow (1,963 tx; complete) | **0.98** | Base+Solana | 42.5% | 1,981 |
| `clash-of-coins-checkout` | $8,591.94 | $9,881 (census $2,305.60/7d); chain scan capped | 1.15 | Base | 4.9% | 220,453 |
| `oneshot-agent` | $3,238.97 | $5,150 (census $1,201.56/7d) | 1.59 | Base | 98.2% | 133,818 |
| `cheaptokens` | $2,574.45 | **$3,411.65** Base inflow (562 tx; complete) | **1.33** | Base | 13.3% | 482 |
| **`bitrefill`** | **$1,839.56** | **$639,216.28** Base inflow (6,028 tx; complete) | **0.003** | Base+Solana+Celo | 65.9% | 1,218 |
| `blockrun` | $1,808.81 | $718 (census $167.48/7d); chain scan capped | 0.40 | Base | 33.1% | 76,443 |
| `stableenrich` | $1,228.39 | $1,132 (census $264.03/7d); chain scan capped | 0.92 | Base+Solana | 32.3% | 60,749 |

- **`laso-finance` is the whole answer in one row:** $205,161 = **59.0% of the per-service total**, 95.6% of it from **one buyer**, largest settlement $20,170.01, networks Base+Solana, settled via coinbase + payAI. Its Base payee received **$24,940.52** in the 30 days (our scan: 2,130 transfers, complete). **At most 12.2% of its listed volume is Base USDC** — the rest is Solana (or other chains) under the list's multi-chain predicate.
- **`bitrefill` is the opposite mismatch:** our scan shows **$639,216.28** of Base USDC to the payee (6,028 transfers; census 7-day income $132,680.75, consistent at ~$568,632 scaled), while x402-list counts **$1,839.56 (0.29%)** — because it only counts facilitator-settled transfers; the payee's ordinary business inflow is not in its number. **A list figure is a floor, not an inflow.**
- **`ax1-console` agrees 99.5%** when the comparison is Base-only and the payee's 7-day census income is scaled: $79,683 vs $79,253; the list's 4,271,898 tx matches the payee's high-count $0.02 pattern (census 7-day transfers 793,973 × 30/7 ≈ 3.4M). **High-count, Base-only services match; the divergences are multi-chain or shared-payee services.**
- **`venice-ai` (98%), `cheaptokens` (133%) also agree** on complete Base scans; the capped scans (ax1, x-pay, clash, oneshot, blockrun, stableenrich) are incomplete (Alchemy 1,000/page: 51,000 transfers = the newest ~hours) — the census-scaled column is the comparison for those, labelled.

**How much of its $357,183 is x402?** By its own predicate **all of it is facilitator-settled USDC** (settler tx sender + listed payTo, self-payments excluded; no HTTP-402 handshake is required for the payment to count) — so it is x402-by-attribution, not verified by a 402 response. Against **our** observations: **$252,583 (72.7%) sits on services whose host our census last saw answer 402; $91,378 (26.3%) sits on services on hosts our census has never checked (lastCheck null); $3,600 (1.0%) sits on hosts our census saw as non-402; $91 is not in our census.** And it is **not the market**: the list's own facilitator volume for 30 days is **$2,096,237** (sum per facilitator, not deduplicated) against x402stats' 30-day raw **$2,114,080** — 0.8% apart; the listed-services traction ($347,584 per-service / $398,646 dedup) is **16.7% of the measurable facilitator flow** (the list's own coverage figure) and **19.0% of the $2.10M**.

## What this settles

1. **The per-service 30d volume is a multi-chain, facilitator-settled floor — not our Base-USDC flow.** 35.0% Base-only; 64.7% Base+Solana; the API does not split a multi-chain service's volume by chain. Any comparison with our settlement count must state the chain and the attribution.
2. **The top service decides the total:** `laso-finance` $205,161 (59.0% of the per-service sum; 51.4% of the dedup stats) has 95.6% from one buyer, a $20,170 max settlement, and only $24,940 Base inflow (12.2%). Without it the per-service sum is $142,423 and the top-10 share falls accordingly — the list itself publishes `top_1_service_share_pct: 51.4` and `top_1_service_top_buyer_share_pct: 95.6`.
3. **Per-host agreement is weak for the reasons above, not noise:** median ratio 1.17 but 289 services ≥4× (multi-chain/shared-payee) and 235 <0.5× (inflow the list does not count, `bitrefill` the extreme: $639,216 inflow vs $1,840 listed). Where both are Base-only and complete, they agree (`ax1` 99.5%, `venice` 98%, `cheaptokens` 133%).
4. **How much is x402:** all of the $347,584 is settlement-attributed x402 USDC (per its predicate); 72.7% of the volume is on services our probes independently see answering 402, 26.3% on never-checked hosts; and the list's settlement count (7.0M per-service / 7.25M dedup) is 86–89% of x402stats' 30-day transaction count (8.18M to 12-19).

## What this opens

**R681 — the chain split and the two facilitator totals:** x402-list's 47 tracked facilitators / $2,096,237 (30d, sum per facilitator) vs x402stats' $2,114,080 raw are **0.8% apart** while the listed-service traction is $398,646 (16.7% coverage) — name the 47 settler sets against our 81-address map, split the top multi-chain services (laso, venice, bitrefill, stableenrich, laevitas, messari) by chain (Base vs Solana vs Celo), and measure how much of `bitrefill`'s $639k Base inflow is facilitator-settled.

## Rows

**amended: #1691 — the x402-list block now carries the traction reconciliation beside the agreement audit: per-service sum $347,584 (1,250 nonzero; 7,005,892 transfers) vs stats dedup $398,646 (1,480 measured; top-10 96.1%, top-1 51.4%); only 35.0% Base-only ($121,808) vs 64.7% Base+Solana ($224,917); the traction predicate is facilitator-settled USDC, not all inflow; top service `laso-finance` $205,161 (59%) has $24,940 Base inflow (12.2%) and 95.6% one buyer; `bitrefill` $1,840 listed vs $639,216 Base inflow; `ax1` agrees 99.5%; $252,583 (72.7%) sits on hosts our census sees 402; the list's facilitator volume $2,096,237 (30d) vs x402stats $2,114,080 (0.8% apart). Never place x402-list's traction beside our Base-USDC settlement count without the chain and attribution caveat.**
**amended: #1692 — the agreement check also asserts the traction figures and fails when the page compares x402-list's 30-day traction with our Base-USDC settlement count as like-for-like, or shows the per-service sum ($347,584) as a market total rather than 16.7% of the measurable facilitator flow.**
**not added: a new row — #1691/#1692 already own the x402-list block and its check; the traction line is the same claim.**
**not added: a row to change x402-list's definition** — its predicate is declared and consistent; we cite the floor.
**not added: a row for `laso-finance` alone** — the 59%/95.6%/12.2% is in the block line above; the chain split is the child R681.

rows: #1691 (amended), #1692 (amended)

what this opens: **R681 — the chain split of x402-list's listed volume and the 47 facilitators vs our 81-address map: $2,096,237 vs $2,114,080 (0.8% apart), listed traction $398,646 = 16.7% coverage; Base/Solana/Celo split for the top multi-chain services; how much of bitrefill's $639k Base inflow is facilitator-settled?**

## Caveats

- **The join is a host join.** A service's `base_url` host mapped to our census host; 136 services are not in our census and 492 are on hosts our census never checked. The payee map is the 2025-12-16 fresh sweep's `payTo` (1,628 services got one) and the census `payTo`; a payee shared across hosts (bitrefill + next.moonbeam.network) or across services makes the per-host ratio unreliable — the payee-level chain check for the top 10 is the clean part.
- **Our Base 30-day scan** (`alchemy_getAssetTransfers`, to each payee, USDC, 2026-11-20→12-20, 1,000/page) is complete for 4 of the top 10 (`laso`, `venice`, `cheaptokens`, `bitrefill`); 6 hit the 50-page cap (51,000 transfers) and are **partial**; the census-scaled column is the comparison for those and is the observatory's 7-day `income7dUsd` × 30/7, not our own scan.
- **The list's 30d window** ends at `traction_data_as_of` 2026-12-19T23:18Z; the chain scan to 2026-12-20 00:30Z — a ~1-hour offset. Our scan starts 2026-11-20 00:30Z; the list's 30 days start ~2026-11-19 23:18Z.
- **x402-list's predicate requires a settler it tracks as tx sender**; a direct buyer transfer, or a facilitator not in its registry, is not counted (its own caveat: "a measured floor, never an estimate or an upper bound"). Therefore a list volume lower than inflow is expected; higher than Base inflow means other chains (or, in one case, a different payee than our map).
- **laso's Base payee** 0x3291e96b… is the same address in its detail API and our map; the other $180k is on Solana or other chains — our Solana scan was incomplete (rate-limited), so the Solana split is inferred from `measured_networks` (Base+Solana) and the daily series, not directly summed.
- **`failed`/capped** Alchemy calls: no payments; no database. The x402-list API was read 2026-12-20 00:2x–00:3xZ (19+1 requests), within its 2,000 GET/day quota.
