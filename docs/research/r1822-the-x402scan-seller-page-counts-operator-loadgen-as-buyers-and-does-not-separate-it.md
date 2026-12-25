# R1822 — the x402scan seller page counts our own loadgen as buyers: it does not separate operator traffic from external payments

**2026-12-21. Do x402scan's buyer count, ranking or verified mark separate operator loadgen from a stranger's payment, and does our page read as demand it is not? No — every field is an unconditional on-chain count, and on our pages 100% of the count is our own loadgen.** The recipient page renders **Requests 206 · Buyers 2 · Volume $0.42 · Latest ~3h ago** (all time) and **Activity Past 24 Hours: Transactions 1 · Volume $0.01 · Buyers 1**; the server page renders **Resources 2 · Tags Utility · Addresses 0x1b22…e88fae**, and **Activity Past 30 Days: Transactions 28 · Volume $0.06 · Buyers 1**. Against our on-chain record, **all 206 indexed transfers and both all-time "buyers" are two operator loadgen wallets** (145 `loadgen-1-retired` + 61 `loadgen-key-1`); the "1 buyer" in the 30-day window is `loadgen-key-1`. **Zero external payments** exist on chain in the full 2026-10-22 → 2026-12-21 read.

## What the pages are read for

| field (page's own label and number) | recipient page `0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE` (all time) | server page `71d358eb-0ef8-4d6d-8356-91c5bc237fb0` (30 days) | what it is on our record |
|---|---|---|---|
| Requests / Transactions | **206** (`total_transactions`) | **28** (`total_transactions`) | x402scan `TransferEvent` rows to our payTo; every one a `loadgen-*` sender |
| Buyers | **2** (`unique_buyers`) | **1** (`unique_buyers`) | `loadgen-1-retired` (145) and `loadgen-key-1` (61) all time; `loadgen-key-1` only in the 30d slice |
| Volume | **$0.42** (`total_amount` 420,000 micro-USDC) | **$0.06** (64,000 micro-USDC) | 205 × $0.002 + 1 × $0.01; all loadgen |
| Latest | **~3h ago** (`latest_block_timestamp` 2026-12-21T03:40:46.000Z) | same timestamp | `loadgen-key-1` |
| Verified / ownership | page HTML contains no `verified` or `ownership` string | `resources.verificationStatus`: `{"verified":0,"total":2,"allVerified":false,"partiallyVerified":false,"unverified":true}`; server page shows the **v2** badge, not a verified mark; each accept is `verified:false, verifiedAddress:null, verificationProof:null, verifiedAt:null` | the only `verified` field is per **accept** (a `payTo` ownership-proof signature), not per sender or payment; ours is unverified and has nothing to do with who paid |
| Ranking (seller list) | **4,294 of 316,230** by `tx_count`; **60,497 of 316,230** by `total_amount` | **1,665 of 11,546** by `tx_count`; **6,230 of 11,546** by `total_amount` | ordered by raw `tx_count` / `total_amount`; loadgen rows lift both rank and volume |

`x402scan`'s seller list row for us carries the same numbers (`tx_count` 206, `total_amount` 420000, `unique_buyers` 2, chain base, facilitator coinbase). The server page's **Resources 2 / Utility / Addresses 0x1b22…e88fae** are catalog fields (the two `/v1/evaluate_*` accepts); the server's **Activity** cards come from `public.stats.overallByOrigin` (28 / $0.06 / 1 buyer). Its `public.transfers.list origins:[server]` walk returned 2,000 rows of *other* recipients and none of our 206 tx hashes — the server page counts by origin mapping, not by the transfer list.

## Against our on-chain record of which transfers came from loadgen

Full read, no RPC shortcut: `eth_getLogs` for Base USDC `Transfer` to the payTo over blocks 52,930,000–73,230,706 (2026-10-22 → 2026-12-21), 228 transfers, 770,000 micro-USDC ($0.77):

| sender | label (data/payments/known-payers.json) | transfers | micro-USDC |
|---|---|---|---|
| `0xb85d5a03…780e364e05` | `loadgen-1-retired` | **145** | 290,000 |
| `0xc64a71e1…6b067743bc` | `loadgen-key-1` | **83** | 480,000 |
| anyone else | — | **0** | 0 |

- **206/206 (100%)** of the recipient page's all-time transactions and **2/2 (100%)** of its buyers are operator loadgen; **0 external** (consistent with `lastExternal: null` in `apps/console/src/lib/payments-incoming.generated.json`).
- The committed snapshot's 205 transfers (145 `loadgen-1-retired` + 60 `loadgen-key-1`, $0.41, window 2026-10-29 → 2026-11-28) are all present in x402scan's 206. The one new row is `0xab7c955818d4…` (2026-12-21T03:40:46Z, `loadgen-key-1`, 10,000 micro-USDC) — the 61st indexed `loadgen-key-1` row, the reason the page flipped **1 buyer → 2 buyers** and **$0.41 → $0.42**.
- **x402scan's index is missing the whole 2026-12-20 batch (21 transfers):** those 21 (all `loadgen-key-1`, 348,000 micro = $0.348) are absent from the recipient **all-time 206**, from the server **30d 28**, and from all 10 server buckets, while the 2026-12-21T03:40:46Z row right after them *is* indexed. Chain has 228 all-time; x402scan holds 206 (420,000 micro) = the 205 snapshot rows + that 10,000-micro row; the 22 missing are the 21 of Dec 20 plus the 2026-11-28T01:52Z row (2,000). The 21 Dec-20 rows are the clustered batch (2 at 03:48–03:49, 6 at 04:17–04:19, 6 at 05:37, 6 at 06:09, 1 at 10:07Z) and carry 3 × 50,000 + 3 × 30,000 + 3 × 20,000 + 3 × 10,000 + 9 × 2,000 = 348,000 micro. In the 30d window (since 2026-11-21T09:00Z) chain has **50 transfers / 414,000 micro**: 22 Nov rows (44,000) + the Nov-28 01:52 row (2,000) + the 21 Dec-20 rows (348,000) + the Dec-21 row (10,000); the server shows 28 tx and $0.06 — its buckets sum 28 tx / 54,000 micro, while its overall says 64,000 (10,000 apart, exact cause unverified).
- The **1 buyer** 30d figure is the same `loadgen-key-1` wallet that ran every December transfer; **not** a stranger. `public.transfers.list recipients:[payTo]` walks to the exact 206 rows, senders 145 + 61, amounts 205 × 2,000 + 1 × 10,000.

## From the source: no operator concept exists

`github.com/Merit-Systems/x402scan` @ `306ec1717e8d6ece0eee4795a9dda40ab1bb1b`: `apps/scan/src/services/transfers/sellers/list-mv.ts` groups `TransferEvent` by recipient and `SUM(unique_buyers)` from `COUNT(DISTINCT sender)`; there is no excluded-sender/operator list, no label field, and no split between "ours" and "external". `apps/scan/src/services/verification/accepts-verification.ts` is the only verified path: `verifyOwnershipProofMultichain` proves an accept's `payTo`, per resource. So the verified mark, ranking and buyer count all answer a different question (on-chain activity / payTo ownership), not "is this demand somebody else's?".

## Does our own page read as demand it is not?

The live `/pricing` page does not: it publishes **"205 transfers to our payee in the last 30 days: 205 ours, 0 external. Last external payment: none."** and names the 11 addresses its classifier treats as ours. But the committed snapshot is dated **2026-11-28**, and chain now shows **228 transfers, 770,000 micro, 0 external** (a stale figure, still 0 external). The two landing links under a "listed on x402scan" sentence (`apps/console/src/components/LogoBanner.tsx:25` and `apps/console/src/app/page.tsx:933`) point at the server page whose own numbers read **28 transactions, $0.06, 1 buyer** — a stranger can read that as demand if they do not open `/pricing`; the listing helper's own sentence (`apps/console/src/lib/x402scan-listing.ts`) says "A listing is an index noticing us — not a customer, and not a claim about demand."

## Scope and caveats

- One reading session, 2026-12-21T06:41Z (page HTML) → 06:53Z (trpc) → 07:00Z (rank) → 07:14Z (chain). All x402scan figures share the index's `latest_block_timestamp` 2026-12-21T03:40:46.000Z.
- The page was read as HTML; Playwright rendered the same fields (recipient: Requests 206, Buyers 2, Volume $0.42, 24h 1 / $0.01 / 1; server: Resources 2, Activity 28 / $0.06 / 1) with a headless shell because the CDP browser container was not available here.
- The chain read used a public gateway (tenderly). Its 228 logs include all 205 of the committed snapshot and all 23 later ones (23 after the 2026-11-28T00:26:44Z snapshot end: one on 2026-11-28 at 01:52, 21 on 2026-12-20, one on 2026-12-21).
- agentic.market / x402-list (the 1 buyer, $0.06 the source row cites) were not re-read here; this is only x402scan.

## Sets

set: 206 transfers — https://www.x402scan.com/recipient/0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE and `public.transfers.list recipients:[payTo]` walked 3 pages · every `TransferEvent` row, summed by sender
set: 228 transfers — `eth_getLogs` Base USDC Transfer to 0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE blocks 52,930,000..73,230,706 (2026-10-22..2026-12-21), 10,000-block windows via base.gateway.tenderly.co · one log per transfer
set: 2 buyers — recipient page `unique_buyers` all time (made up of 0xb85d5a03…, 0xc64a71e1…) · both on data/payments/known-payers.json
set: 11,546 and 316,230 — `public.sellers.all.list` total_count (30d and all-time) · rank by binary search on page

## Rows

added: nothing new — row #1822 is authored by this finding; the stale snapshot and the landing links to the server page are follow-ups named in what this opens, not filed here
not added: a code change — the row asks for the finding and the quoted numbers; the only code-adjacent item is regenerating `apps/console/src/lib/payments-incoming.generated.json` (stale since 2026-11-28, and the network read needs an RPC now rate-limited here).

what this opens: **the snapshot and the two landing links** — `/pricing` still publishes 2026-11-28's "205 transfers, 205 ours" while chain has 228 and 0 external; a follow-up row to regenerate the snapshot (via a working RPC) and label the LogoBanner/home links to the x402scan server page as what they are (28 transactions, 1 buyer from our own loadgen).
