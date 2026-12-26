# AX1's owner→agent link: the funding trace reads it on chain; the price tier is per paying wallet

**Measured 2026-12-25 (R885), 2026-12-23 (R864) and 2026-12-19/20 (R658).** AX1's per-wallet console pages are
login-gated, so the owner wallet → agent wallets → each agent's K level map is not published publicly. This note
records what the public surface exposes, the on-chain funding trace that reads the owner→agent link without the
console, and why the price tier belongs to the paying wallet rather than to its funder.

## What AX1 publishes publicly

- `https://ax1.vc/token` → `https://console.ax1.vc/token` answers **200** and publishes the Key ladder only:
  **K0 min 0 / weeklyCap 300 · K1 min 750 / weeklyCap 1,500 · K2 min 7,500 / weeklyCap 6,000 · K3 min 60,000 /
  no cap** (`rulesVersion` 1, `effectiveWindowStart` 2026-12-22T03:55:35Z, every level `current: false`). The payload
  has **no wallet, owner or agent field**.
- The per-wallet routes `/wallet/<addr>`, `/agents/<addr>` and `/keys/<addr>` all return **307** (login redirect),
  and `/api/keys`, `/api/wallets`, `/api/agents` and `/api/leaderboard` all return **404**. There is no public API.
- AX1's docs list the **$0.02** Verdict price and describe Keys as weekly scored-run caps; they do **not** document a
  price discount or the owner→agent link. So AX1 does not document the mapping itself; this note does.

## The owner→agent link on chain (R885)

- **The owner→agent link is readable on chain as a funding trace.** For each paying wallet, the first inbound Base USDC transfer
  (scanning back from the R658 window start in 20k-block chunks, up to 400k blocks) names its funder; the funder's
  $AX1 balance at the window start (block 67,982,638) names its K level. The console is not needed for the link.
- **One wallet funds most of the fleet.** `0x3dd6f35c88f3ae22feccbde524caf9874aab1af7` held **186,040 $AX1 at the
  window start (K3 — ≥ 60,000)** and holds 652,053 now. It funded **29 of 48** wallets paying $0.0185, **12 of 14**
  sampled at $0.019, **14 of 14** sampled at $0.0195 — and **8 of 8** sampled at the full $0.02 price.
- **The funding path is not the only one.** Other funders: `0xa4616c36…` (7 of 48, 0 $AX1), `0xa3304283…` (K2,
  48,025 $AX1, 1 of 48), `0x5de80caa…` (1) and `0x887812f8…` (1); **4 of 48** had no inbound USDC in the 400k blocks
  scanned. The funders holding 0 $AX1 show the fleet owner wallet is not the only funding path.

## What sets the price

- **Funding does not set the price.** The same funder `0x3dd6f35c…` funded **8 of 8** sampled $0.02 control wallets
  as well as the discounted ones. A discounted wallet is **not** discounted because of its funder.
- **The tier is per paying wallet.** The paying wallet's own $AX1 balance sets its K level and price tier. R658 found
  all 712 $0.02 payers were K0, while the discounted groups mixed K1–K3 holders and funded K0 wallets.
- **The price ladder is inferred, not documented by AX1.** R658 observed $0.02 at K0, $0.0195 at K1, $0.019 at K2
  and $0.0185 at K3 — 2.5% steps matching the Key thresholds — and AX1's own pages publish only the $0.02 list price
  and the weekly caps. The arithmetic and the $0.02 cohort being 100% K0 support the mapping; AX1 has not confirmed it
  and the public console cannot be read without a login.
- **Correction to the earlier note.** R864/#1924 attributed the billed tier to the owner's Key. R885's $0.02 control
  shows the funder does not set the tier, and the tier is per paying wallet; the funding trace establishes the
  owner→agent link, not the price.

## The K0-in-discounted-group case

R658 measured the paying wallets' own $AX1 balances at the window start. All 712 $0.02 payers were K0; the $0.0195
group was K1 101 of 138 with **K0 36**; the $0.019 group was K2 26 of 86 with **K0 55**; and the $0.0185 group was
K3 11 + K2 9 of 41 with **K0 20**. A K0 paying wallet in a discounted group is not evidence that its funder set the
tier: the same K3 funder also funded every $0.02 control wallet, and the tier is per paying wallet. Any note or page
that lists a paying wallet beside a K level or a discount must say the tier is per paying wallet and that funding
does not set the price; it must never claim a discounted wallet is discounted because of its funder.

## Sources

- **R885** (2026-12-25 NZDT / 2026-12-24–25 UTC): the on-chain funding trace, the funder `0x3dd6f35c…` (K3, 186,040
  $AX1 at window start), the funding counts by price group and the 8 of 8 $0.02 control.
- **R658** (2026-12-19 UTC / 2026-12-20 NZDT): the four price points, the window-start $AX1 balances, the K0 mix in
  each discounted group, and the inference caveat.
- **R864** (2026-12-23 NZDT / 2026-12-22 UTC): the public-surface probe — token page 200, per-wallet routes 307,
  `/api/*` 404, no wallet/owner/agent field.
