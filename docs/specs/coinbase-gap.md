# The gap Coinbase names in its own docs, and the row we do not have

2026-12-01. Every quote below is from **`docs.cdp.coinbase.com/coinbase-for-agents`**, read 2026-12-01, in a section titled *Safety and limits*. Source
research: `ops/docs/research/r19-member-projects.md`.

## What they built

> **Spend limits** — *"You can set two limits, in USD: Per order… Rolling 24 hours… Coinbase refuses any order that would go over a limit. The order
> isn't placed, and the error says how much of the limit is left. A limit of 0 pauses all agent orders. If you set no limits, orders aren't capped."*

That is a good design, and worth saying plainly: per-order **and** rolling-24h, a refusal that **states the remaining budget**, and a zero that pauses.

> **Permissions** — *"When you connect an agent, you approve what it can do and which portfolios it can use. Coinbase checks that approval on every
> call."*

## What they do not do — in their words

> **Limits and payment safety** — *"Payments are capped at **5 USDC per payment**… `max_amount` is an optional per-request ceiling for fetch, in atomic
> USDC units… **It does not set a session or daily budget.**"*

> *"Fetch accepts curated catalog resources and x402 v2 challenges. **It is not an unrestricted web-fetch or Bazaar-discovery tool.**"*

So for x402 specifically: **a per-payment cap, and no session or daily budget.** The spend-limits machinery exists — it is applied to *orders*, not to the
x402 payments their agent makes.

## The row we do not have, stated as a table

| question a buyer asks | Coinbase `coinbase-for-agents` | PayStage |
|---|---|---|
| per-payment ceiling | **yes** — 5 USDC, and `max_amount` per request | **yes** — `max_amount` in the policy, required, no default |
| per-order and rolling-24h budget | **yes, for orders** | **yes for x402** — `daily_cap` and `velocity` windows |
| refusal says how much budget is left | **yes** | **partly** — the verdict names the reason; the remaining budget is not always in it |
| **who is being paid is checked** | **not stated** | **yes** — sanctions, Circle freezes, known drainers, allowlists |
| session budget across many x402 calls | **explicitly not set** | **yes** |
| open discovery to pay anyone | **no** — curated catalogue | **n/a** — we never pay; we decide |

## The honest reading

This is not a competitor gap to crow about. Coinbase built the safer half for its **own** agent and said so; the gap is that their x402 path inherits a
**per-payment cap only**, and their fetch is deliberately catalogue-bound. What that means for us:

1. **"Session budget for x402" is a real, named gap**, not our invention — the largest member documents its absence.
2. **Our `verifier` and payee checks answer a different question** than their order limits, and both are worth having: a session budget stops a runaway
   agent, a payee check stops a wrong one.
3. **One thing we owe from this comparison:** the remaining-budget line in a refusal. They do it and we do not always — that is a small, concrete
   improvement, and it came from reading their docs rather than from our own backlog.

## Unverified

- Whether `coinbase-for-agents` applies its spend limits to x402 payments in a later section this pass did not read.
- Whether the 5 USDC per-payment cap is the protocol limit or this product's choice; our own pricing page cites 5 USDC as the protocol ceiling, and this
  note repeats that without re-deriving it.
