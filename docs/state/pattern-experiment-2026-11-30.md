# The Sepolia pattern experiment — 2026-11-30

Row #408. **Base Sepolia only** (`eip155:84532`). No wallet was funded, no contract was
deployed, no SQL was applied and no service was restarted. The paid path used the
provisioned `LOADGEN_KEY_1` (`0xC64A71E150Cd21EBC4b12695850bED6B067743Bc`), which holds
USDC but **0 ETH**; the gas was paid by PayStage's self-facilitator, as in
`revocation-refusal-2026-11-29.md`. Closing balance 29.858 USDC, 0 ETH.

## The design this row names does not exist — read this first

The row says the design is `docs/research/synthetic-surface-scaling.md` (§ experiment).
That file is **not in this clone, any branch, any git object, `/work/paystage`, or
`/work/ops`**; `docs/research/` has never existed in this repository's history. It was one
of the documents lost with the pre-2026-11-28 backlog, the same loss recorded against row
424. What survives is the row's own summary sentence, quoted here in full as the only
surviving prediction:

> design in docs/research/synthetic-surface-scaling.md (§ experiment). The limiting factor
> is **not** the chain: **block gas 120M at 0.006 gwei** means 1,000 USDC transfers fit in
> one block, and our own faucet drips 0.5 USDC per address (250 payments), so **1,00…**

The six patterns and their per-pattern predictions are **unrecoverable**. Everything below
called a "pattern" is a reconstruction from what the run can actually distinguish, not a
quotation from the design. This is the row's first finding: a design that lived only in a
lost tree cannot be tested, only replaced.

## What was actually run

Two measured surfaces, both real Sepolia transactions:

1. **The 100-wallet soak's own history, read from its journal.** **16,707** dev-loadgen
   payments (`transfer(address,uint256)` to USDC
   `0x036CbD53842c5426634e7929541eC2318f3dCF7e`) from 100 wallets between
   2026-11-18T23:43Z and 2026-11-30T00:30Z. Receipts were read back from the public RPC
   for **1,518** of them. The public RPC rate-limited individual calls inside each batch,
   which scattered the successes: the sample covers every day of the run (120–168
   receipts per day), so it is run-wide rather than a prefix. This is a **measured
   subset** of the 1,000-wallet target: 10% of the wallets and 167% of the 10,000-payment
   target. Totals below are per-payment measurements × 16,707, labelled as such.
2. **A fresh sponsored exact-scheme run** through `https://sepolia.api.paystage.xyz`:
   **56 settled EIP-3009 `transferWithAuthorization` payments** (292-byte calldata) across
   serial and concurrent trials, plus one `payment-roundtrip.mjs` smoke payment — 0.114
   testnet USDC total. Settlement was reconciled against the payer's on-chain `Transfer`
   logs: 56 reported, 56 on chain, none hidden.

The soak is still running; its count is a snapshot, not a final total. It was read, not
written.

## Predictions beside measurements

| prediction (only surviving source) | measured | verdict |
|---|---|---|
| Base block gas is **120M** | `eth_getBlockByNumber` at 2026-11-30T00:24Z: `gasLimit` **120,000,000**, base fee 0.005 gwei | confirmed |
| gas price **0.006 gwei** | median **0.006 gwei** on the sampled direct transfers and on all 56 settlements; p99 0.006035 gwei; max 0.0577 gwei on 0.2% of sampled payments (a Base fee spike, not a pattern) | confirmed as the median, with a measured tail |
| **1,000 USDC transfers fit in one block** | 120,000,000 ÷ **45,047** = **2,664** warm direct transfers; ÷ **85,720** = **1,400** sponsored settlements | confirmed, conservative by 1.4–2.7× |
| 10,000 payments fit in a handful of blocks | 10,000 × 45,047 = **450,470,000 gas = 3.75 blocks** direct; 10,000 × 85,720 = **857,200,000 gas = 7.14 blocks** sponsored | extrapolation, linear from measured per-tx gas |
| cost is small | mean **0.0000002739 ETH ($0.000453)** per direct transfer; **0.0000005143 ETH ($0.000851)** per sponsored settlement; 10,000 ≈ **$4.53** / **$8.51** | measured per-payment fee × measured price; total is extrapolation |
| faucet 0.5 USDC = **250 payments** | at the measured median amount 0.00543 USDC (not the 0.002 the design assumed), 0.5 USDC covers **91** payments; ten payments per wallet cost 0.054 USDC | corrected downward |

ETH price: Coinbase `ETH-USD` spot **$1,654.01**, read 2026-11-30T00:25Z. USDC: $1.00.

## The six patterns, as reconstructed and as run

| # | pattern | n | gas / payment | calldata | fee / payment | status |
|---|---|---|---|---|---|---|
| 1 | direct `transfer`, warm payee (both balances already non-zero) | 16,707 (1,518 receipts) | **45,047** median | 68 B | $0.000453 | measured (soak history) |
| 2 | direct `transfer`, **cold payee** (zero USDC balance) | 0 | — | — | — | **not measurable**: every payee in the roster was funded before the run, and the 45,023–45,047 gas range across 1,518 receipts shows no cold-storage outlier; the direct path also needs payer gas and the provisioned keys hold 0 ETH |
| 3 | sponsored exact settlement (EIP-3009, payer holds no ETH) | 56 | **85,720** (85,708–85,740) | 292 B | $0.000851 | measured (fresh run) |
| 4 | sponsored, **serial** | 23 | 85,720 | 292 B | $0.000851 | measured: **0 failures**, 0.86 payments/s |
| 5 | sponsored, **concurrent burst** | 58 attempts (33 settled) | 85,72x | 292 B | — | measured: K=2 5/10, K=4 23/32, K=8 5/16 |
| 6 | **batched multi-send** (one tx, N payees) | 0 | — | — | — | **not run**: needs a deployed dispenser contract; deploying is out of scope |

Pattern 5 detail: under concurrency the seller returns HTTP 402 with an empty body and no
transaction; no USDC moves. Serial runs never failed (23/23). The client nonce is random
32 bytes, so this is not a client-side nonce collision; the mechanism is on the settlement
side and **is not observable from the client**, so it is recorded as a reproducible
concurrency ceiling, not as a diagnosed bug.

## What the run corrected

1. **The 10,000-payment target was already exceeded before this row was picked up.** The
   soak produced **16,707** real Sepolia payments from 100 wallets in 11.03 days —
   **1,514 payments/day**. At that cadence 10,000 takes **6.6 days**; the chain is not the
   constraint, the tick schedule is.
2. **Block space is negligible under every pattern.** All 16,707 payments used an estimated
   **752,600,000 gas = 6.27 blocks** of 120M, which is **0.0013%** of the gas Base
   produced in the window and about **12.5 seconds** of chain time if packed back-to-back.
   The heaviest sampled block carried 180,188 gas of ours (0.15% of a block). The row's
   "1,000 transfers in one block" is right; 10,000 is 4–7 blocks, not a scaling problem.
3. **Pattern choice moves cost by at most 1.9×.** Direct 45,047 gas versus sponsored
   85,720 gas; $0.000453 versus $0.000851. Every measurable pattern is sub-cent per
   payment. 10,000 payments cannot be made expensive by pattern selection, only by count.
4. **The real ceiling is settlement concurrency, not block space.** Sponsored settlement
   is clean serially (23/23) and lossy in parallel (28–69% failures at K=4–8). 10,000
   payments serialized at the measured 0.86/s is **3.2 hours**; the same 10,000 is 7.1
   blocks of gas. A plan that assumes a burst of 1,000 sponsored payments lands in one
   block is wrong: at this facilitator it fails before it reaches the mempool.
5. **The cold-payee case cannot be measured in this setup, and the faucet premise is why.**
   Funding every wallet before the run means every payee's USDC balance is already
   non-zero, so the cold-storage surcharge never appears. That number is **not measured
   here** and must not be quoted as if it were; measuring it needs unfunded payees and a
   payer that can pay gas.
6. **The fee tail is a Base property, not a payment-pattern property.** 0.2% of sampled
   payments paid up to 0.0577 gwei in a base-fee spike — 9.6× the median. A budget built on
   the 0.006 gwei median is right on average and low on the tail.

## What remains

- **The other 900 wallets.** 100/1,000 wallets were measured; block space and cost scale
  linearly (stated as extrapolation), but RPC call volume does not stay flat — row #417
  (three Sepolia endpoints) is the real prerequisite for the 1,000-wallet run.
- **The cold-payee pattern**, with a funded payer and deliberately unfunded payees.
- **The batched multi-send pattern**, which needs a dispenser contract; out of scope here.
- **Concurrency root cause** on the settlement side: 402/no-tx under parallel load, not
  observable from the client.

## Reproduce

```sh
# sponsored exact settlement, serial (the paid path used above)
/work/ops/bin/with-secret LOADGEN_KEY_1 node scripts/pattern-experiment.mjs \
  --payments 20 --concurrency 1 --out /tmp/sponsored.json

# the soak history's receipts (read-only; needs /work/clients), every 10th by default
node scripts/soak-block-space.mjs --journal /work/clients/journal.jsonl
```

Every number above came from `eth_getTransactionReceipt` / `eth_getTransactionByHash` on
the public Base Sepolia RPC, joined to the soak journal by transaction hash, or from the
sponsored run's own receipts. No number is estimated except the count-scaled totals and the
10,000-payment figures, which are explicitly extrapolations, and the cold-payee surcharge,
which is marked unmeasured and is not stated.
