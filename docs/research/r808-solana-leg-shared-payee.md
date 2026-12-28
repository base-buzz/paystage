# R808 — the Solana leg over 7 days: the shared payee `5yASLjtN…` took $448,638.39 in 3,274 transfers from 1,059 senders — $63,952.57 (16.6%) above the bounded read's ≥$384,685.82, 1.12× the quoted EVM 3-chain $401,153.84, and 55.6% of the shared set's $806,483.66; moonbeam's own Solana payee took $0.0001; and yes — the shared set puts one Solana wallet in two host records (bitrefill and moonbeam)

**2026-12-24 (03:1x–03:3x NZDT; 14:1x–14:3x UTC).** R808 (follow-up to the top-20 Solana-leg question) asked how much the Solana leg of the top 20 took over the same 7 days — the bounded 2,000-signature read gave `5yASLjtN…` ≥ $384,685.82, more than the 14 EVM wallets on 3 chains ($401,153.84) — and whether the shared payee set means one wallet's inflow belongs to several host records. **Read the completed 7-day scan in `docs/research/1797-bitrefill-moonbeam-chains-2026-12-22.json` (window 2026-12-15T10:25Z → 2026-12-22T10:25Z, unbounded pagination, unread signatures/transactions empty) and the committed provider-report capture in `apps/console/src/lib/provider-reports.capture.json`.**

**Answer: over the same 7 days the Solana shared payee took $448,638.39 in 3,274 USDC transfers from 1,059 senders** (avg $137.03) — **$63,952.57 (16.6%) more than the bounded read's ≥ $384,685.82**, **1.12× the quoted EVM 3-chain total ($401,153.84)**, and **55.6% of the shared set's $806,483.66** (EVM three chains $357,845.27). **Moonbeam's own Solana payee `GQcEn5p…` took 1 transfer / $0.0001.** **And yes: the shared payee set means one wallet's inflow is in two host records** — both `api.bitrefill.com` and `next.moonbeam.network` list `5yASLjtN…` (plus `0x480cd4` on polygon/arbitrum/base and `03c913` Lightning) as payout addresses; moonbeam's report says `payoutAddressShared: true`, bitrefill's says `false`.

## The numbers (7 days, 12-15 10:25Z → 12-22 10:25Z)

| item | value |
|---|---:|
| Solana shared `5yASLjtN…` | **3,274 tx · $448,638.39 · 1,059 senders** |
| bounded read (2,000 signatures) | ≥ $384,685.82 |
| **over the bound** | **+$63,952.57 (+16.6%)** |
| quoted EVM 3-chain total | $401,153.84 → Solana = **1.12×** |
| EVM shared (base+polygon+arbitrum) | $357,845.27 |
| **shared set total** | **$806,483.66 (Solana 55.6%)** |
| moonbeam own Solana `GQcEn5p…` | 1 tx · $0.0001 · 1 sender |

**Size bands (Solana shared):** 500–5k: 235 tx / $212,317.74 · 50–500: 1,374 / $203,570.41 · 5–50: 1,467 / $32,507.42 · 0.5–5: 99 / $240.13 · <0.5: 99 / $2.69 · ≥5k: 0. **The two large bands are 92.7% of the value.**

## What this settles

1. **The Solana leg is not a tail**: $448,638.39 in 7 days on one shared wallet is 1.12× the EVM 3-chain total and 55.6% of the shared set — an EVM-only chain split is a minority view of this seller set.
2. **The bounded read understated it by 16.6%** ($384,685.82 → $448,638.39): signature-cap reads are lower bounds, not estimates.
3. **The shared set double-counts one wallet**: `5yASLjtN…` is named by both bitrefill and moonbeam — one inflow in two host records (R728; Base had the same shape R793).
4. **Moonbeam's own Solana payee is empty** (1 tx, $0.0001): the Solana volume is the shared bitrefill wallet.

## What to build

- **Label the Solana leg: the shared `5yASLjtN…` took $448,638.39 over 7 days (3,274 tx, 1,059 senders) — 55.6% of the shared set ($806,483.66) and 1.12× the EVM 3-chain total; the bounded read is a lower bound (16.6% under); both bitrefill and moonbeam list the wallet (`payoutAddressShared` disagree).** Any chain-split page or note shows Solana per chain and marks the shared wallet as belonging to two host records; a check fails an "EVM-only" market claim that omits the Solana shared wallet.

## What this rules out

| tempting shortcut | why not |
|---|---|
| **"Solana is a small tail"** | **$448,638.39 — 55.6% of the shared set, 1.12× the EVM total.** |
| **"$384,685.82 is the amount"** | **a 2,000-signature bound; unbounded is $448,638.39.** |
| **"the wallet is moonbeam's"** | **both hosts list it; moonbeam's own payee took $0.0001.** |
| **"one wallet, one host record"** | **the shared set puts `5yASLjtN…` in two host records.** |
| **"the value is in many small payments"** | **the 50–5k bands are 92.7% of the value; 0 transfers ≥ $5k.** |

## What this opens

**The shared-wallet attribution on Solana: the observatory lists `5yASLjtN…` for both bitrefill and moonbeam — which host owns the $448k, and does summing host income double-count the shared wallet across chains (EVM + Solana)? Queued as R895.**

## Rows

added: #1951 — label the Solana leg: shared `5yASLjtN…` $448,638.39 over 7 days (3,274 tx, 1,059 senders), 55.6% of the shared set ($806,483.66), 1.12× the EVM 3-chain total ($401,153.84); the bounded read is a lower bound (16.6% under); both bitrefill and moonbeam list the wallet (`payoutAddressShared` disagree); a chain-split page shows Solana per chain and marks the shared wallet as two host records; a check fails an "EVM-only" claim that omits it. (paystage)
not added: a row for the shared-wallet ownership — child R895.
not added: a row for the size bands — in the row.
not added: a row for the moonbeam own payee — in the row.
not added: a row for the scan — R1797.

rows: #1951
