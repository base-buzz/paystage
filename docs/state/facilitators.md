# Facilitators — what each one actually publishes

Started 2026-11-29 (#485). The rule for this file: **a column with no source stays empty**, and "no public `/supported` endpoint"
is a finding, not a gap to fill from memory. Fees are the part nobody publishes in machine-readable form, which is itself the
answer to "compare them on fees".

Observed `2026-11-29T09:05Z`. Each row's source is the URL in the last column; the payload is the facilitator's own `/supported`.

| facilitator | x402 versions | schemes | networks seen | fee | source |
|---|---|---|---|---|---|
| PayAI | 1 | `exact` | `base`, `base-sepolia`, `avalanche`, `avalanche-fuji`, `sei`, `sei-testnet`, `polygon…` (list truncated at 400 chars in the probe) | not published | `https://facilitator.payai.network/supported` — 200 |
| x402.org (Coinbase reference) | 2 | `exact`, `upto`, `batch-settlement` | `eip155:84532`, `solana:EtWTRABZ…` | not published | `https://x402.org/facilitator/supported` — 200 |
| Daydreams (OpenFacilitator) | 2 | `exact` | `eip155:1` and others | not published | `https://facilitator.daydreams.systems/supported` — 200 |
| Coinbase (CDP) | — | — | — | — | `facilitator.coinbase.com` does not answer (000); documented at `docs.cdp.coinbase.com` — docs not read yet |
| FluxA | — | — | — | — | `fluxapay.xyz/supported` returns **HTML, not JSON** — no machine-readable `/supported` |
| Meridian | — | — | — | — | `docs.mrdn.finance` is the documentation; `merit.systems/supported` → 404 |
| Ultravioleta | 1 | `exact` | `hyperevm-testnet` (alias `eip155:998`) with a named USDC token | not published | `https://facilitator.ultravioletadao.xyz/supported` — 200 |

## What this already says

- **PayAI is x402 v1, x402.org is v2** — a client written against one shape cannot treat the other as a drop-in, which is a
  compatibility fact worth stating before "we chose Coinbase".
- **`upto` and `batch-settlement` exist only on the x402.org row** among the two probed — schemes, not just networks, are the
  comparison that matters.
- Every empty cell above is unprobed, not equal.

## Next, to close #485

1. Probe FluxA, Meridian and Ultravioleta for a `/supported`; record 200/404/timeout per host.
2. Coinbase: read the CDP facilitator docs page and cite it, since the endpoint does not answer.
3. Fee: ask each for its fee schedule in writing (docs or an issue) and record the answer verbatim, including "no public answer".
