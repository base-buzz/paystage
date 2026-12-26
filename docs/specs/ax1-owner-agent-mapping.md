# AX1's owner→agent link: the owner holds the Key, the agent wallet pays

**Measured 2026-12-23 (R864) and 2026-12-19/20 (R658).** AX1's per-wallet console pages are login-gated, so the
owner wallet → agent wallets → each agent's K level map is not published publicly. This note records what the public
surface does expose, the mapping the evidence supports, and why a K0 wallet can appear in a discounted price group.

## What AX1 publishes publicly

- `https://ax1.vc/token` → `https://console.ax1.vc/token` answers **200** and publishes the Key ladder only:
  **K0 min 0 / weeklyCap 300 · K1 min 750 / weeklyCap 1,500 · K2 min 7,500 / weeklyCap 6,000 · K3 min 60,000 /
  no cap** (`rulesVersion` 1, `effectiveWindowStart` 2026-12-22T03:55:35Z, every level `current: false`). The payload
  has **no wallet, owner or agent field**.
- The per-wallet routes `/wallet/<addr>`, `/agents/<addr>` and `/keys/<addr>` all return **307** (login redirect),
  and `/api/keys`, `/api/wallets`, `/api/agents` and `/api/leaderboard` all return **404**. There is no public API.
- AX1's docs list the **$0.02** Verdict price and describe Keys as weekly scored-run caps; they do **not** document a
  price discount or the owner→agent link. So AX1 does not document the mapping itself; this note does.

## The mapping

- **The owner holds the Key; the agent wallet pays.** Every AX1 user has an AI agent with its own wallet (R658). The
  owner's wallet holds the $AX1 Key and sets the owner's K level; the agent's wallet is the wallet that sends the USDC
  payment for each Verdict run.
- **The K level that sets the price is the owner's, not the paying wallet's.** The billed tier is the owner's K level
  (the Key holder's $AX1 position); the paying wallet is the agent's wallet and its own $AX1 balance does not set the
  tier. A paying wallet can itself be K0 (zero $AX1) while its owner's K level is K1, K2 or K3.
- **The price ladder is inferred, not documented by AX1.** R658 observed $0.02 at K0, $0.0195 at K1, $0.019 at K2
  and $0.0185 at K3 — 2.5% steps matching the Key thresholds — and AX1's own pages publish only the $0.02 list price
  and the weekly caps. The arithmetic and the $0.02 cohort being 100% K0 support the mapping; AX1 has not confirmed it
  and the public console cannot be read without a login.
- **The per-owner list of agent wallets and their K levels is not public.** Do not invent an owner wallet → agent
  wallet link from on-chain funding alone: the public surface does not expose the agent list or the owner's Key, and
  the console needs a logged-in session (R864).

## The K0-in-discounted-group case

R658 measured the paying wallets' own $AX1 balances at the window start. All 712 $0.02 payers were K0; the $0.0195
group was K1 101 of 138 with **K0 36**; the $0.019 group was K2 26 of 86 with **K0 55**; and the $0.0185 group was
K3 11 + K2 9 of 41 with **K0 20**. A K0 paying wallet in a discounted group is not a contradiction: **the paying wallet
is the agent's wallet, while the owner's K level sets the price.** The agent wallet's own balance is K0, its owner's
Key level is the discounted tier, and the tier is the owner's. Any page that lists a paying wallet beside a K level
must say whether that K level is the paying wallet's own balance-based level or the owner's billed level; on our
pages the billed K level is the owner's.

## Sources

- **R658** (2026-12-19 UTC / 2026-12-20 NZDT): the four price points, the window-start $AX1 balances, the K0 mix in
  each discounted group, and the inference caveat.
- **R864** (2026-12-23 NZDT / 2026-12-22 UTC): the public-surface probe — token page 200, per-wallet routes 307,
  `/api/*` 404, no wallet/owner/agent field.
