# #684 — the top 200 x402 sellers, classified

Generated from `apps/console/src/lib/listings.generated.json` (snapshot 2026-11-30T22:00:37.633Z, Observatory dated 2026-12-01). Population: the first 200 listing hosts with `transfers7d > 0`, ranked by 7-day transfers; cutoff 1124 transfers.

## What the top 200 sells

| category | sellers | share |
|---|---:|---:|
| `data` | 134 | 67.0% |
| `search` | 9 | 4.5% |
| `inference` | 8 | 4.0% |
| `payments` | 2 | 1.0% |
| `infra` | 7 | 3.5% |
| `media` | 12 | 6.0% |
| `other` | 8 | 4.0% |
| `uncertain` | 20 | 10.0% |

- **Agent-facing:** 181 true · 1 false · 18 unknown.
- **Confidence:** 160 high · 18 medium · 2 low · 20 uncertain.
- **Evidence kind:** llms.txt 151 · openapi 30 · homepage 2 · unusable 16 · root 1.

## Concentration, not 200 independent firms

The 200 hosts carry 35 distinct 7-day `(transfers, payers, income)` triples. 123 are `*.halowerk.com` subdomains of one operator and 21 are `*.paywithlocus.com` wrappers of another. The category totals above are therefore **listing composition** — how many endpoints sell what — not a count of independent businesses. The JSON keeps the operator triple on every row so this can be re-cut.

## Review and uncertainty

- **Sent to the second model (Gemini):** 184 sellers. **Changed:** 27. **Kept:** 157.
- **Remain uncertain:** 20 sellers — of these, 16 had no usable evidence URL at all, and the rest were reviewed but stayed uncertain.
- **Reviewer unreachable:** 0 sellers stayed low/uncertain rather than being promoted.

A label without an evidence URL does not exist: no URL, no category. The JSON stores the exact URL and a verbatim excerpt for every non-uncertain row; the model never saw anything the URL did not return.

## Method and limits

- First pass: `nvidia/nemotron-3.5-bolt-e4b` via the free endpoint, batches of 10, `enable_thinking:false`, `max_tokens` 2400. It is triage only — no verdict, no security claim, no public copy, and nothing shipped calls it at runtime.
- Review: Gemini through the authenticated browser, not the free endpoint, for every seller with usable evidence — a superset of the low/uncertain rows the row requires, because a confident first pass can still be confidently wrong.
- The window is the census's 7-day window ending 2026-11-30; an unlisted seller is outside the frame. A seller that publishes only a payment challenge can be correctly uncertain: the market's composition for it is unknown, and this note does not fill the gap.
- "Other" means the evidence describes a game, storefront, pass or a multi-product platform; it is not a judgement about the business.

## Sources

- Population: `apps/console/src/lib/listings.generated.json` (committed).
- Reused probe evidence: `/work/ops/docs/state/harvest-models-raw.jsonl` where it covers the host (no re-probe).
- Every seller's evidence URL is in `docs/state/harvest-models-2026-12-03.json`. First three: [ax1-new.vercel.app](https://ax1-new.vercel.app/llms.txt), [console.ax1.vc](https://console.ax1.vc/llms.txt), [www.api-xpay.com](https://www.api-xpay.com/openapi.json).

## What this opens

The 21 Locus wrappers and 123 HALOWERK subdomains are one label each in this file, but their products span most categories. The next question is whether a **product-level** cut (one row per route, not per host) changes the distribution — that is the follow-up subject this run hands over.
