# Token evaluation (#1174) — precondition not met (checked 2026-12-15)

**This is a deferral record, not the evaluation.** Row #1174's done-when is:

> there are **100+ paying sellers** in the marketplace and **12 consecutive weeks of attributable external volume** — **then** an evaluation covers: the fee mechanism (listing fee or seller-paid revenue share, never a skim on the buyer's payment), the jurisdiction question, and what "holders" means if nothing is held.

As of 2026-12-15 (checked 2026-12-14T22:25Z) neither condition is met, and neither has a committed instrument that can measure it. **Do not close #1174 on this file.**

## The two conditions, measured

| condition | required | measured | met? |
|---|---|---|---|
| paying sellers in the marketplace | 100+ | marketplace not deployed; live `/market` and `/market.json` return 404; listing table absent from `origin/main` | no |
| attributable external volume | 12 consecutive weeks | 10 captures over 15 calendar days (2026-11-30 → 2026-12-14) in the stored series; no external-only volume series | no |

### 1 · 100+ paying sellers in the marketplace

- **The 402board marketplace is not live.** The marketplace built by #1172 (`apps/console/sql/marketplace_listings.sql`, `/market` and `/market.json`) is not on `origin/main` (`0b54fd2c`): those files are absent, and the commits are on `origin/lane/1172-build-the-data-marketplace-sellers-list-wrap` (`b31d2f01`, `cc8ce0ba`). Live probes on 2026-12-15 11:25 NZDT (2026-12-14T22:25Z): `GET https://402board.com/market` → **404**; `GET https://402board.com/market.json` → **404**. The public listed population is therefore zero, not 100.
- **The listing table counts listed sellers, not paying sellers.** #1172 gates a listing on a live 402 with a resolvable `payTo`; the buyer pays the seller's own payee directly, so the marketplace holds no custody and records no payment. "Paying" would need an attributed on-chain payment to the seller's payee joined to the listing — a join that does not exist yet. The condition needs that definition and join before it can be measured at 100.
- **The wider market is not the marketplace.** The observatory capture dated 2026-12-14 has **5,680 providers**, **4,082 with a USDC transfer in the source's 7-day window**, and **44,010 payer addresses** — a host/transfer population from a third-party source, not the 402board marketplace's paying sellers, and not attributed x402 settlements. It must not be substituted for condition 1.

### 2 · 12 consecutive weeks of attributable external volume

- **The stored series is two weeks, not twelve.** `/work/ops/docs/state/market-series.jsonl` holds **10 captures from 2026-11-30 to 2026-12-14** — a 14-day span (15 calendar days). This repo's `apps/console/src/lib/market-observatory.source.json` ends at **2026-12-06** (7 lines). Twelve consecutive weeks is 84 days; even with uninterrupted weekly capture from the first stored date, the span cannot reach 84 days before 2027-02-22.
- **There is no market-wide attributable-external-volume series.** The only market-wide volume field is the source's `transfers7d`: USDC received by payout addresses on Base, whatever source, not x402 calls, and not split into external vs our own. The 2026-12-14 series line records it as source-reported and not independently reproducible (`chainTransfers` 63,879 vs `sourceTransfers` 898,488, ratio 14.07, over a 310,000-block window; the definitions line records 12.3×–25.6× across three providers). R299 measured the aggregate as a sum of per-host windows ending up to 18 days apart, with 81.3% of the 2026-12-12 total from rows whose window ended 2026-11-20. R170 found the field 8× the chain on its first sample; later 7-day and 310,000-block checks give different factors. Either way the field is not a 7-day x402 call count.
- **Our own demand instrument is our-endpoints-only.** `/work/ops/docs/state/demand-scope.json` (2026-12-14): 12 intel402 rows, 6 distinct hosts, 6 `dev-loadgen` and 6 `unknown-agent`; "Neither is a market-wide demand count." It cannot supply condition 2.

## What is already fixed if the trigger is later met

These are the recorded constraints; they are not the evaluation the row asks for.

- **Fee mechanism:** a listing fee or a seller-paid revenue share, **never a skim on the buyer's payment**; money never touches us, no escrow, no float (row #1174; #1172; `docs/decisions.md` 2026-12-14 in `/work/ops`). The rate, instrument and collector are open and money-gated.
- **Jurisdiction:** open. No legal opinion on token issuance is recorded; issuance is both money and identity; rule 5 already constrains what may be said (no trading-advice language, never claim US access). The unpublished NZ-entity endpoint (`docs/nz-entity-unpublished.md`) is a data-resale gate and says nothing about token jurisdiction.
- **"Holders" if nothing is held:** the recorded positioning is a token **not in the payment path**, paying for verified measurement (`/work/ops/docs/research/token-models.md`, 2026-12-14): value from the accuracy of the index, not a share of marketplace USDC. If nothing is held, staked or claimed, a holder holds no revenue claim; how the token is earned, what a holder is entitled to, and whether a bond is required remain unanswered. The row's prohibition stands: a token that rewards volume manufactures the volume it reports.

## Corrections found in the row source

- The row says "**two operators holding 67.9% of income (R334)**". R334 (2026-12-13) measured **7-day income $363,896 on 2,286 mapped payees** with **top-1 payee 67.9%** of income and top-10 96.8% — one payee at 67.9%, not two operators. Correct that line before reuse.
- The row cites R170's "**`transfers7d` is 8× the chain**". The magnitude is window-dependent: the 2026-12-13 true 7-day re-derivation on one payee was source/chain 1.13×, while the 310,000-block window was 14.07× on 2026-12-14. The durable fact is that the field is a source-reported transfer count, not an x402 call count.

## What this means for #1174

- **The lane cannot complete or close #1174.** The done-when is a real precondition and it is unmet. The row should be parked or released by the claim holder, not proposed as done from this commit. `loop-state block --row 1174 --gate external` with an ask to reopen when (a) the 402board marketplace is live and has ≥100 listed sellers with ≥1 attributed payment each and (b) a weekly, external-only, x402-attributed volume series has 12 consecutive weeks, would stop the picker re-serving it. Plain `release` returns it to the queue head (F089) and it will be claimed again with the same result.
- **Missing prerequisite (not filed from this lane):** a weekly external-only attributable volume series, plus the marketplace payment→listing join, is the instrument the trigger needs before any evaluation can be scheduled. This lane owns the paystage worktree only and does not edit `docs/backlog.md`.
