# Facilitators — what each one actually publishes

Started 2026-11-29 (#485). The rule for this file: **a column with no source stays empty**, and "no public `/supported` endpoint"
is a finding, not a gap to fill from memory. Fees are the part nobody publishes in machine-readable form, which is itself the
answer to "compare them on fees".

**Re-probed 2026-11-29 between 19:26Z and 19:30Z.** Every source cell below was fetched in that window with `curl -sSL`
(`Accept: text/markdown, text/plain` for docs, the raw body for JSON). The earlier pass at `2026-11-29T09:05Z` is kept at the
bottom: three of its rows probed the wrong host, and one row (Coinbase) had no source at all. That is why the rule is *verify
rather than trust*.

## The six, one row each

| facilitator | chains supported | fee — and who pays it | documented settlement time / finality | source (fetched 2026-11-29) |
|---|---|---|---|---|
| **Coinbase (CDP)** | Base, Base Sepolia, Polygon, Arbitrum, Monad, World, World Sepolia, Solana, Solana Devnet. Schemes: `exact`, `upto`, `batch-settlement` on EVM; `exact`, `upto` on Solana. | **Seller pays.** First 1,000 onchain facilitator transactions each month free, then **$0.001 per onchain transaction**. Verification is always free. Billed per onchain activity, not per request. | **No numeric SLA published.** Settlement is synchronous and can miss: after a `500 / settlement_pending` the transaction is already broadcast and may still confirm; the documented recovery is to resend the same payload once. | [facilitator.md](https://docs.cdp.coinbase.com/x402/seller/facilitator.md) · [settlement-pending.md](https://docs.cdp.coinbase.com/x402/seller/settlement-pending.md) · `/supported` returns **401 Unauthorized** without CDP credentials |
| **FluxA** | **Base only** — `base` (x402 v1) and `eip155:8453` (x402 v2), `exact`. Docs say it explicitly: "Base Sepolia is not supported." | **Not published.** Neither the facilitator page nor `/supported` states a fee or who pays gas; the docs only say the facilitator pays gas for `transferWithAuthorization`. Fee cell: **unverified**. | **No time published.** `/settle` submits `transferWithAuthorization` and returns the transaction hash. No confirmation count, no pending/timeout behaviour documented. **Unverified.** | [facilitator-evm](https://docs.fluxapay.xyz/x402/facilitator-evm.html) · [facilitator.fluxapay.xyz/supported](https://facilitator.fluxapay.xyz/supported) — 200, 2 kinds, signer `0x3be45f57…311D` |
| **Meridian** | **25 network identifiers** live, all `x402Version: 1`: ethereum, base, arbitrum, optimism, polygon, avalanche, bsc, monad, sei, hyperevm, unichain, ink, worldchain, megaeth, tempo, robinhood, bot-chain, arc, solana + 6 testnets. Docs table lists 18 mainnets. Schemes live: `exact`, `upto`. | **No published rate, and the seller is not quoted one.** "Platform and treasury fees" accrue inside the facilitator contract, but no bps/default is documented. The marketplace fee is **seller-set**: "Enter your fee in basis points. Example: `500` bps = `5%`." Not the same thing as Meridian's charge. Fee cell: **unverified** (rate), direction: seller-side deduction. | **`< 2s` same-chain** (buyer-experience row in Payment Types); cross-chain via Across fill; Circle Gateway path is "instant signature verification; onchain settlement batched by Circle". This is a docs claim, not our measurement. | [supported-networks](https://docs.mrdn.finance/api-reference/supported-networks.md) · [payment-types](https://docs.mrdn.finance/api-reference/payment-types/overview.md) · [api.mrdn.finance/v1/supported](https://api.mrdn.finance/v1/supported) — 200, 47 kinds, **v1 only** |
| **OpenFacilitator** | **10 kinds** at `pay.openfacilitator.io`: Base, Base Sepolia, Solana, Solana Devnet, plus Stacks testnet; `exact` only (`upto` on EVM v2). The docs' Networks page lists **more than the endpoint serves** — Polygon, Avalanche, Sei, IoTeX, Peaq, X Layer and Stacks. The two disagree, so only the endpoint counts as testable. | **Nobody.** "Free, public, open source … no signup, no account, and no rate limits." No fee per settlement, no API key. | **No time published.** Docs describe `settle()` returning a transaction hash; the only timing statement is that public stats at `api.openfacilitator.io/public/stats` include "Solana settlement timing". **Unverified.** | [openfacilitator.io/docs](https://openfacilitator.io/docs) · [README](https://raw.githubusercontent.com/bentatum/OpenFacilitator/main/README.md) · [pay.openfacilitator.io/supported](https://pay.openfacilitator.io/supported) — 200 |
| **PayAI** | **18 networks**, v1 names and v2 CAIP-2 IDs both listed: base, base-sepolia, arbitrum(+sepolia), avalanche(+fuji), polygon(+amoy), sei(+testnet), bsc (56/97), xlayer (196/1952), skale-base (1187947933/324705682), solana, solana-devnet. Schemes: `exact` (and `batch-settlement` reported by `/supported`). | **Merchant/seller pays.** 1 credit = $0.001; 1,000 free credits, testnets free. Per payment = that network's rate, which "tracks the on-chain gas PayAI pays to settle on that network, plus 30%, and refreshes daily". Never a percentage of the payment amount. Live rates at `/pricing` (`marginBps: 3000`). | **Bounded wait, not a finality guarantee.** `POST /settle` waits up to **100 seconds**; then answers `settlement_pending` (`success: false`), which is explicitly "not a verdict" — the job keeps running. Re-POST the same payload to reconcile. | [pricing.md](https://docs.payai.network/x402/facilitators/pricing.md) · [capacity-and-limits.md](https://docs.payai.network/x402/facilitators/capacity-and-limits.md) · [supported-networks.md](https://docs.payai.network/x402/supported-networks.md) · [facilitator.payai.network/supported](https://facilitator.payai.network/supported) — 200 |
| **Ultravioleta DAO** | **88 network identifiers / 172 kinds** — by far the widest. EVM: base, ethereum, polygon, arbitrum, optimism, avalanche, monad, bsc, hyperevm, unichain, celo, scroll, robinhood, arc, skale-base, hashkey + testnets. Non-EVM: solana, near, sui, stellar, xrpl, algorand, hedera (v2 only), fogo. Schemes: `exact`, `upto`, `escrow`, `commerce`. | **Nobody.** "It does not sell anything, it takes no fee … There is no fee, no account and no API key." Gas is paid by the service's own wallets; the buyer's stablecoin goes to the seller. | **No SLA published; failure is documented.** On timeout after broadcast it returns `502 settlement_unconfirmed` with the hash, and says the tx may still land; references "the chain's finality window" without a number. | [llms.txt](https://facilitator.ultravioletadao.xyz/llms.txt) · [skill.md](https://facilitator.ultravioletadao.xyz/skill.md) · [facilitator.ultravioletadao.xyz/supported](https://facilitator.ultravioletadao.xyz/supported) — 200 |

## What we actually run (not changed by this row)

`apps/hosted/wrangler.toml`: mainnet is **Coinbase CDP** — the facilitator URL is built from `CDP_API_KEY_ID` /
`CDP_API_KEY_SECRET` secrets, and the file carries an explicit "do NOT set `FACILITATOR_URL` for mainnet". The `sepolia`
env sets `FACILITATOR_URL = "https://x402.org/facilitator"`, which is the **x402.org reference facilitator**, not one of
the six above. Changing that is a separate decision; this row only records what the six publish.

For provenance, the x402.org host that testnet actually uses: [x402.org/facilitator/supported](https://x402.org/facilitator/supported)
— 200 at 19:26Z, 11 kinds, `exact` + `upto` + `batch-settlement` on `eip155:84532`, plus Solana Devnet, Algorand, Aptos,
Stellar, Hedera and XRPL testnets. No fee is published there either.

## What this does not tell us

- **A published fee list is not a fee we paid.** Nothing in this table is a measured cost on our traffic. Coinbase's $0.001
  is a price, not an invoice, and at our volume the 1,000/month free tier means the marginal cost is $0. PayAI's rate moves
  daily with gas; Meridian's and FluxA's rates are not published at all. No `/settle` call, no payment and no signup was made
  for this row — so "fee" here means "what the seller is told they will be charged", nothing stronger.
- **"Chains supported" is a claim at fetch time.** `/supported` changes without notice. Ultravioleta's 172 kinds are not 172
  chains: rows repeat per scheme and per alias (`base` and `eip155:8453` both appear). Count identifiers only after collapsing
  aliases, and re-probe before relying on one.
- **Documented settlement time is not observed settlement time.** Only Meridian publishes a number (`< 2s` same-chain). Coinbase,
  PayAI and Ultravioleta document what happens when settlement *fails to resolve in time* (`settlement_pending`,
  `settlement_unconfirmed`) rather than a finality guarantee. FluxA and OpenFacilitator document neither. A green `/settle`
  proves a transaction was submitted; it does not prove the money is final.
- **Fee direction differs, so the rows are not subtractable.** Coinbase and PayAI charge the seller; OpenFacilitator and
  Ultravioleta charge nobody; FluxA and Meridian publish no rate. Meridian's bps setting is the *seller's own* marketplace fee,
  not Meridian's price.
- **Not compared at all:** uptime, rate limits, auth/KYB, gas-wallet funding risk, error semantics, refunds/disputes, and
  whether the facilitator's screening policy would decline one of our payments. "One of them one day settles our traffic" is
  a decision about those, and this table does not make it.

## Previous pass, kept for provenance

Observed `2026-11-29T09:05Z` (original probe; do not delete — it records what the earlier pass saw):

- PayAI `https://facilitator.payai.network/supported` — 200, v1 `exact` on base/avalanche/sei/polygon…; fee "not published".
- x402.org `https://x402.org/facilitator/supported` — 200, v2 `exact`/`upto`/`batch-settlement`; fee "not published".
- Daydreams `https://facilitator.daydreams.systems/supported` — 200, v2 `exact` on `eip155:1` and others; fee "not published".
- Coinbase: `facilitator.coinbase.com` did not answer (000); docs not read. **Now sourced above** — the API host is
  `api.cdp.coinbase.com/platform/v2/x402` and answers 401 without credentials.
- FluxA: `fluxapay.xyz/supported` returned HTML. **Corrected:** that was the marketing site. The facilitator host is
  `facilitator.fluxapay.xyz`, and `/supported` returns JSON (2 kinds).
- Meridian: `merit.systems/supported` → 404. **Corrected:** the API is `api.mrdn.finance/v1/supported` (200, 47 kinds).
- Ultravioleta: `facilitator.ultravioletadao.xyz/supported` — 200, then recorded as `hyperevm-testnet` only; the live body
  now lists 88 identifiers. The truncation was the probe, not the service.

One prior row is deliberately not carried forward as a country: `facilitator.daydreams.systems` is a **separate deployment
running OpenFacilitator software**, with a different network set (16 kinds, v2-only EVM + Solana) from the canonical
`pay.openfacilitator.io` (10 kinds). It is not a seventh facilitator in the explorer's list; it is the same software, hosted
by someone else.
