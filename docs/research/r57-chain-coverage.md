# R57 — Chain coverage for the top 20 sellers: half the measured value arrives on Solana, and five 402 addresses receive less than half their credited income

2026-12-02. **Transfer window:** 24 hours ending 2026-12-02T17:54:34Z on Base, 17:54:38Z on Arbitrum, 17:54:43Z on Polygon, and 18:02Z on Solana. **Credited-income window:** the x402 Observatory's 7 days to its 2026-12-01 capture. The two windows are not the same; the share column is `24h measured ÷ (7d credited ÷ 7)` and is an order-of-magnitude test, not a same-window ratio.

## The answer in one paragraph

For the top 20 sellers by credited income, every advertised `accepts[]` network was probed and transfers were counted per (chain, address), except Lightning (no public counter) and `api.flashpoint.ai` (no challenge reached). The 17 distinct sellers we could measure (21 distinct address strings across their advertised chains) received **$185,239.95 in 24 hours**: **Solana $92,633.79 (50.01%)**, **Base $45,007.71 (24.30%)**, **Arbitrum One $28,243.83 (15.25%)** and **Polygon PoS $19,354.62 (10.45%)**. Twelve of the 17 measured sellers receive at least half their credited daily income at the 402 address; five receive less than half, and one more (`api.flashpoint.ai`, $442/week credited) could not be probed. **R57's 23 Base transfers for bitrefill did not reproduce: 194 Base ERC-20 transfers reached the same address in this 24-hour window.**

Two caveats matter as much as the numbers. First, **an address inflow is not x402 revenue**: the same address receives ordinary business transfers, and for several sellers the address takes in *more* than the credited figure (`api.bitrefill.com` 486%, `laso.finance` 4,005%, `api.slamai.dev` 421%, `x402-kalshi.onrender.com` 534%). Second, the credited figure is the observatory's 7-day attribution and the measured figure is one 24-hour window; a seller's week may not look like this day.

## How "top" was ranked

Ranked by `income7dUsd` — the x402 Observatory's **7-day USDC transfers to a payout address** — from `/work/ops/docs/state/observatory-providers-2026-12-01.json` (source: `https://logicnodes.io/v1/observatory/providers`, capture 2026-12-01). The list is the 20 highest `income7dUsd` records **after excluding `api.cleave.fi`**, which the published market figure already excludes as an outlier (`/work/ops/docs/state/market-observatory.source.json`: more than 100× the median of the top 20; $758,622,896 over 7 days). This is the same exclusion R57 used when it called bitrefill the largest seller at $215,572/week.

Two pairs of host records share one payout address and keep the same credited figure:

- `ax1-new.vercel.app` and `console.ax1.vc` → `0x7284D41b…`
- `api.slamai.dev` and `slamlink-ai-main-50fbb45.d2.zuplo.dev` → `0xd85096fA…`

They are shown as separate records because the observatory publishes them that way, but the chain totals count each address once. **"17 distinct measured sellers"** = 20 records − 2 duplicate records − `api.flashpoint.ai` (no address obtained). Counting the EVM and Solana addresses separately across those sellers gives 21 distinct address strings.

## Where `accepts[]` lives

**There is no committed file in the repository that holds sellers' `accepts[]` networks and `payTo` addresses.** What exists:

- `apps/console/src/lib/payments-incoming.generated.json` models our own incoming payments on Base only.
- `apps/console/src/lib/checked-sellers.generated.json` holds seller verification rows (host, calls, price shape), not `accepts[]`.
- `apps/console/src/lib/board-probe.ts` decodes a live challenge at runtime but does not persist seller `accepts[]`.
- The observatory detail endpoint (`/v1/observatory/providers/<host>`) publishes `endpoints[].networks` **but not `payTo`**.
- `/work/ops/docs/state/harvest-models-raw.jsonl` holds earlier live `accepts[]` probes for 99 sellers, which is the best persisted source, but it is ops state and not committed to this repository.

Because of that, this run **re-probed every top-20 seller's advertised endpoints on 2026-12-02** and decoded `PAYMENT-REQUIRED` from the header or body. Three sellers needed a body that passed validation before the payment middleware answered: `api.surplusintelligence.ai` (a valid chat-completions body), `cheaptokens.ai` (`{ usdPaid: 1 }`) and `chat-api.memchat.io` (a valid model id and duration string). `api.flashpoint.ai` never returned a 402 on any advertised route.

## Measured 24h per (seller, network, address)

`transfers` counts USD-stablecoin ERC-20 transfers (USDC, USDbC, USDC.e, USDT, DAI) on EVM chains and transactions with a positive USDC/USDT balance delta on Solana. Non-stable ERC-20 transfers to the same address are excluded from both count and value — e.g. 2 on `api.surplusintelligence.ai`, 1,696 on `api.slamai.dev`, 1,683 on `chat-api.memchat.io`, 12 on `x402.clashofcoins.com`, 3 on `www.kognai.ai`. **Value** is the USD-stable amount moved; it is an address inflow, not a count of x402 calls.

| # | seller | network | payTo address | transfers 24h | value 24h (USD) | credited 7d (USD) | share of credited daily |
|---:|---|---|---|---:|---:|---:|---:|
| 1 | `api.bitrefill.com` | Base (8453) | `0x480CD46E6faDe651a0437DeaddA53D5c8e7D846A` | 192 | $23,164.25 | $215,572.00 | 75.22% |
| 1 | `api.bitrefill.com` | Arbitrum One (42161) | `0x480CD46E6faDe651a0437DeaddA53D5c8e7D846A` | 170 | $28,243.83 | $215,572.00 | 91.71% |
| 1 | `api.bitrefill.com` | Polygon PoS (137) | `0x480CD46E6faDe651a0437DeaddA53D5c8e7D846A` | 257 | $19,354.62 | $215,572.00 | 62.85% |
| 1 | `api.bitrefill.com` | Solana | `5yASLjtNssGXDv6bR9e71WXKxRymDiUzbgkGPqkQNgRn` | 231 | $78,951.10 | $215,572.00 | 256.37% |
| 1 | `api.bitrefill.com` | Lightning | `03c913d061dfe0adbfd87c0e98e66033be0dbbb2413de26bd363c63970480a9a80` | not probed | not probed | $215,572.00 | — |
| 2 | `api.surplusintelligence.ai` | Base (8453) | `0x0F99fc0CBD7A114b2DA171FDa5A0167858f7afC2` | 60 | $8,500.00 | $133,000.15 | 44.74% |
| 3 | `ax1-new.vercel.app` | Base (8453) | `0x7284D41b5b852F2bd4c99bDf95043D84452d299C` | 172,417 | $3,204.54 | $24,831.12 | 90.34% |
| 4 | `console.ax1.vc` | Base (8453) | `0x7284D41b5b852F2bd4c99bDf95043D84452d299C` | 172,417 | $3,204.54 | $24,831.12 | 90.34% |
| 5 | `api.vapinetwork.ai` | Base (8453) | `0x29A57013BbF3fDBE2cCD6D3612FD45fd7ef27984` | 150 | $0.15 | $18,524.90 | 0.01% |
| 6 | `api.gondola-ai.com` | Base (8453) | `0x8180A3CB090815D50dE7D786fA98f4a908E70cD0` | 3 | $1,797.95 | $18,366.56 | 68.52% |
| 7 | `api.slamai.dev` | Base (8453) | `0xd85096fAeC1aC03075667B4C1a1661F5623Bf111` | 18 | $6,062.46 | $10,081.25 | 420.95% |
| 8 | `slamlink-ai-main-50fbb45.d2.zuplo.dev` | Base (8453) | `0xd85096fAeC1aC03075667B4C1a1661F5623Bf111` | 18 | $6,062.46 | $10,081.25 | 420.95% |
| 9 | `www.api-xpay.com` | Base (8453) | `0x589a2314a2E05F45e40C4823Da3Ba58D421dB3d8` | 48,226 | $680.10 | $6,580.02 | 72.35% |
| 10 | `laso.finance` | Base (8453) | `0x3291e96b3bff7ed56e3ca8364273c5b4654b2b37` | 30 | $382.45 | $2,457.29 | 108.95% |
| 10 | `laso.finance` | Solana | `3MZVk97x9SeRxbYpc3jhzRfU2fyA3emYutnqfn9kNfYX` | 51 | $13,678.10 | $2,457.29 | 3896.43% |
| 11 | `x402.clashofcoins.com` | Base (8453) | `0x8b29DABD6fBb5A09DAcbC7978eaed66A8540721d` | 8,320 | $340.31 | $1,914.73 | 124.41% |
| 12 | `chat-api.memchat.io` | Base (8453) | `0x9deEBB5D1b22e4a6e027977CeAd13893A7E4cC1a` | 5 | $91.30 | $923.65 | 69.19% |
| 13 | `cheaptokens.ai` | Base (8453) | `0x213c8d7434E2ae7AA1C392767c5120778D413215` | 27 | $125.08 | $751.02 | 116.58% |
| 14 | `blockrun.ai` | Base (8453) | `0xe9030014F5DAe217d0A152f02A043567b16c1aBf` | 4,824 | $221.66 | $636.35 | 243.84% |
| 15 | `www.blockchainiq.co` | Base (8453) | `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e` | 25 | $3.69 | $579.46 | 4.46% |
| 15 | `www.blockchainiq.co` | Solana | `HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu` | 7 | $4.58 | $579.46 | 5.53% |
| 15 | `www.blockchainiq.co` | Polygon PoS (137) | `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e` | 0 | $0.00 | $579.46 | 0.00% |
| 16 | `win.oneshotagent.com` | Base (8453) | `0x9fb365E4E9385E2a39FeBAd70368267e6f571d9A` | 3,546 | $140.60 | $523.13 | 188.14% |
| 17 | `ausca.com` | Base (8453) | `0x26572ff23c6c52bfb1a69cb0c9114a8be443b422` | 7 | $1.15 | $499.77 | 1.61% |
| 18 | `www.kognai.ai` | Base (8453) | `0x260E18591371A6E7A3da0AC5f9d47Ff06508B61F` | 56 | $31.79 | $461.80 | 48.19% |
| 18 | `www.kognai.ai` | Solana | `AVkn9dntXgtphvkEVBdPCvdDqhYKNYE6KgbVBgqbw8Tv` | 0 | $0.00 | $461.80 | 0.00% |
| 19 | `api.flashpoint.ai` | Base (8453) | not obtained | not probed | not probed | $442.03 | — |
| 20 | `x402-kalshi.onrender.com` | Base (8453) | `0x6d7be981c103eD360874a7703ad3CD6a98929aFB` | 2 | $260.21 | $341.09 | 534.01% |

## The chain-attribution finding

| chain | transfers 24h | value 24h | share of measured value |
|---|---:|---:|---:|
| Solana | 289 | $92,633.79 | 50.01% |
| Base (8453) | 237,908 | $45,007.71 | 24.30% |
| Arbitrum One (42161) | 170 | $28,243.83 | 15.25% |
| Polygon PoS (137) | 257 | $19,354.62 | 10.45% |
| **total** | **238,624** | **$185,239.95** | **100.00%** |

**Base is where the sellers advertise, not where most of the measured value lands.** Every one of the 20 records advertises Base; only four advertise Solana and only two advertise Polygon. But Solana carries **half the measured value** on 289 transfers, because two large addresses (`api.bitrefill.com` $78,951 and `laso.finance` $13,678) receive far more per transfer than the Base sellers. Base carries the **count** (237,908 transfers, 99.7% of all transfers) but only 24.3% of the value; `ax1-new.vercel.app`'s 172,417 USDC transfers move just $3,204.54, and `www.api-xpay.com`'s 48,226 move $680.10. **A "Base only" headline undercounts the top of the market by roughly three quarters of the measured value.**

This is a 24-hour, top-20 measurement, not a decomposition of the observatory's $448,769/7d market total. It establishes the direction and the mechanism; it does not replace the market total.

## Sellers whose 402 address receives less than half its credited income

Using the per-seller test (`24h measured ÷ credited daily`, per-address credited where two records share an address):

| seller | credited 7d | measured 24h | share | which chain actually carries it |
|---|---:|---:|---:|---|
| `api.surplusintelligence.ai` | $133,000.15 | $8,500.00 | 44.74% | **Base** is the only advertised chain and carries the whole measured amount — but only 44.7% of the credited daily, so the rest is not on the 402 address. |
| `api.vapinetwork.ai` | $18,524.90 | $0.15 | 0.01% | **None.** Base is the only advertised chain and received $0.15 in 150 transfers; the credited income is not arriving at the 402 address. |
| `www.blockchainiq.co` | $579.46 | $8.27 | 9.99% | **None.** Largest measured is Solana $4.58 (5.5%), then Base $3.69 (4.5%) and Polygon $0.00. |
| `ausca.com` | $499.77 | $1.15 | 1.61% | **None.** Base is the only advertised chain and received $1.15 in 7 transfers. |
| `www.kognai.ai` | $461.80 | $31.79 | 48.19% | **Base** carries $31.79 (56 transfers); Solana received $0.00. Just under half. |
| `api.flashpoint.ai` | $442.03 | not probed | — | **Unknown.** No `accepts[]` address was obtained (see below). |

`ax1-new.vercel.app` / `console.ax1.vc` is the one ambiguous case worth stating: measured against the **per-address** credited figure ($24,831.12) the share is 90.34%; if the two host records' credited figures are summed ($49,662.25) the share is 45.17%, just under half. The observatory's own definition is "per payout address; shared addresses excluded from the count", so this report uses the per-address figure and does **not** list AX1 as under half. The duplicate record is a data-quality problem to fix upstream.

## What was not probed, exactly

- **Lightning (`lnbtc:…`) — `api.bitrefill.com` only.** The 402 advertises node id `03c913d061dfe0adbfd87c0e98e66033be0dbbb2413de26bd363c63970480a9a80`, but counting payments to a Lightning node requires that node to expose its own channel/HTLC or invoice data. No public endpoint can count payments to an arbitrary node id. **No number is estimated.**
- **`api.flashpoint.ai` — the seller itself.** The root returns 200 with no payment route, `/mcp` returns `401 {"error":"missing bearer token"}` before any payment challenge, and `/.well-known/x402` is 404. No `accepts[]` address was obtainable, so its $442.03/week is unmeasured here. The observatory lists `eip155:8453` for it; that is a network claim without an address, not a measurement.
- **BSC (56) and X Layer (196).** No top-20 seller advertises either chain, so none were probed. The method would support them if a seller did.
- **Alchemy scope.** The vault `ALCHEMY_API_KEY` is provisioned for **Base only**; Arbitrum, Polygon, BNB and Solana return `is not enabled for this app`. Base used Alchemy `alchemy_getAssetTransfers`; Arbitrum used `https://arb1.arbitrum.io/rpc` and Polygon used `https://polygon-bor-rpc.publicnode.com` with `eth_getLogs` (Transfer topic, `topics[2]` = address, 10,000–50,000 block chunks); Solana used `https://api.mainnet-beta.solana.com`. No key value was printed, logged or committed.

## Reconciliation with R57

R57 recorded **23 Base transfers in 24h** to `0x480CD46E…` and concluded those 23 "cannot be $215,572 a week". Two things changed:

1. **The 23-transfer figure did not reproduce.** This run measured **194 Base ERC-20 transfers** to the same address in a 24-hour window (192 USDC + 2 other tokens; 194 distinct transaction hashes). We did not rebuild R57's exact filter or block range, so this supersedes the earlier number rather than reconciling it. The `23` should not be reused.
2. **The premise is reframed.** The address received **$149,713.81 across four chains in 24 hours** — more than the credited weekly figure, not less. R57's inference ("the revenue lands elsewhere") was directionally right about **multi-chain**, but the sharper finding is that the `payTo` address is not an x402-only wallet: it is a treasury that receives ordinary business flows. That means **address inflow cannot be used as x402 revenue**, and the observatory's credited figure and the address balance are measuring different things.

## The published headline

Current headline (`apps/console/src/components/MarketObservatoryPanel.tsx`): *"Income, 7 days. $448,769 counted of a naive $759,071,665."* It names no chains and no capture date.

**Proposed copy** (rendered sentence, to replace the current headline):

```text
Income, 7 days to the observatory's 2026-12-02 capture: $448,769 counted of a naive $759,071,665. The total is chain-blind — it counts USDC transfers to payout addresses on whichever chain they receive, with no per-chain split. A separate 24-hour probe of the top 20 sellers' payTo addresses (2026-12-01T17:56Z–2026-12-02T17:56Z) measured $185,240: Solana $92,634 (50.0%), Base $45,008 (24.3%), Arbitrum $28,244 (15.2%) and Polygon $19,355 (10.4%); Lightning was not probed. The probe covers the top 20 only, and address inflow is not the same measure as x402 revenue.
```

**Diff applied in this worktree** (copy only; nothing deployed):

```diff
diff --git a/apps/console/src/components/MarketObservatoryPanel.tsx b/apps/console/src/components/MarketObservatoryPanel.tsx
index 7e2957f..6f01ccb 100644
--- a/apps/console/src/components/MarketObservatoryPanel.tsx
+++ b/apps/console/src/components/MarketObservatoryPanel.tsx
@@ -147,8 +147,8 @@ export function MarketObservatoryPanel({ snapshot = SNAPSHOT }: { snapshot?: Mar
       ) : null}
 
       <p style={{ marginTop: 14, fontSize: 13, lineHeight: 1.65 }}>
-        <strong>Income, 7 days.</strong> <strong>{usd(income.countedUsd)}</strong> counted of a naive{" "}
-        <strong>{usd(income.naiveUsd)}</strong>. Excluded but still shown:{" "}
+        <strong>Income, 7 days to the observatory&apos;s 2026-12-02 capture.</strong>{" "}
+        <strong>{usd(income.countedUsd)}</strong> counted of a naive <strong>{usd(income.naiveUsd)}</strong>. Excluded but still shown:{" "}
         {income.excluded.map((provider) => (
           <span key={provider.host}>
             <code style={{ fontSize: 12 }}>{provider.host}</code> at <strong>{usd(provider.income7dUsd)}</strong>
@@ -158,6 +158,14 @@ export function MarketObservatoryPanel({ snapshot = SNAPSHOT }: { snapshot?: Mar
         . {income.rule}
       </p>
 
+      <p style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85 }}>
+        <strong>Chain coverage.</strong> The 7-day total is chain-blind: the observatory counts a USDC transfer on whichever
+        chain a payout address receives on and publishes no per-chain split. Our 24-hour probe of the top 20 sellers&apos;
+        payTo addresses (2026-12-01T17:56Z–2026-12-02T17:56Z) measured $185,240 — Solana $92,634 (50.0%), Base $45,008
+        (24.3%), Arbitrum $28,244 (15.2%) and Polygon $19,355 (10.4%); Lightning was not probed. The probe covers the top
+        20 only, and address inflow is not the same measure as x402 revenue.
+      </p>
+
       <p style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.6, opacity: 0.85 }}>
         <strong>The parts do not balance to the dollar:</strong> {identity}.{" "}
         {income.unattributedUsd !== 0 ? (
```

The same chain-coverage sentence should replace "all networks" in `apps/console/src/lib/listings.ts` (`MARKET_SOURCE.definition`) and `MarketSections.tsx`, because "all networks" reads as coverage when it is an absence of a chain split.

## What this opens

**A chain-scoped market total.** The observatory publishes one chain-blind 7-day figure; this lane measured the top 20 by hand. The next step is to add per-address `accepts[]` capture to the daily sweep so the whole $448,769 can be split by chain, and to state the split (and the Lightning hole) beside every market number. Until then the honest headline is the one above: a chain-blind total plus a measured top-20 split, not "the x402 market on Base".
