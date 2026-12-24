# x402helper listing — remaining paid routes submitted and `/discovery` re-checked (2026-12-15)

Row **#1315** (source R405, 2026-12-15). x402helper's BYO directory (`POST
https://x402helper.xyz/api/save-apps`, unauthenticated) was given the rest of our paid routes with
our own price and payTo, then `/discovery` was queried once after the IP ban lifted.

## What was submitted

**`POST https://x402helper.xyz/api/save-apps`** (headers `Content-Type: application/json`,
`X-Requested-With: XMLHttpRequest`) answered at **2026-12-15T20:13:02.189Z** (2026-12-16 09:13:02
NZDT):

```json
{"success":true,"updated":0,"added":5,"total":15,"timestamp":"2026-12-15T20:13:02.189Z"}
```

Service block for all five: `PayStage` · `https://api.paystage.xyz`. Every `paymentOptions` entry was
set from the live route itself, not from memory: `eip155:8453`, USDC, payTo
`0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE` (the payTo in the live 402 challenges on
`POST /v1/evaluate_mcp_payment`, `POST /v1/evaluate_outstanding_auths` and `GET /v1/gleif/entity`).

| # | method | endpoint | price (USDC) | source of the price |
|---|---|---|---|---|
| 1 | POST | `/v1/evaluate_outstanding_auths` | `0.002` | live 402 `amount: "2000"` |
| 2 | POST | `/v1/intel402/seller` | `0.02` | live `/openapi.json` `x-payment-info`; free-preview mode returns the same answer for 20/day |
| 3 | POST | `/v1/intel402/category` | `0.03` | live `/openapi.json` `x-payment-info`; free-preview mode |
| 4 | POST | `/v1/intel402/cost` | `0.01` | live `/openapi.json` `x-payment-info`; `GET` quote is free |
| 5 | GET | `/v1/gleif/entity` | `0.05` | live 402 `amount: "50000"` |

The row named three routes. `/v1/evaluate_outstanding_auths` and `/v1/intel402/seller` were
submitted as asked; the live paid-route inventory also held `/v1/intel402/category`,
`POST /v1/intel402/cost` and `GET /v1/gleif/entity`, which are the other payable routes and were
submitted in the same batch (`added: 5`). `total` rose from 10 to 15.

## Corrections to the row's premise

- **`/v1/screen` is not a paid route.** A live `POST https://api.paystage.xyz/v1/screen` with
  `{"name":"Test Person"}` answered **HTTP 200** with a verdict (`no-match`), not a 402; its call
  carried no `Payment-Required` header, live `/openapi.json` has no `x-payment-info` for it, and
  `apps/hosted/src/app.ts` mounts it before the payment gate ("name screening is a read of a
  committed snapshot, not a paid evaluation"). It has no price or payTo to carry, so listing it in
  a paid directory would advertise a price we did not set. **Not submitted.**
- **`/v1/paid/evaluate_mcp_payment`** is the paid-only alias of `/v1/evaluate_mcp_payment` (already
  listed on 2026-12-15 10:25:31Z, `added: 1, total: 10`); skipped to avoid a duplicate path for the
  same product.
- **`GET /v1/nz/entity`** is priced at `0.05` in the table but answers 503 until
  `MBIE_PUBLISH_APPROVED=true`; skipped because it is not a callable paid route today.

## `/discovery` re-check after the ban

Ban expired at `2026-12-15T11:27:47Z` (2026-12-16 00:27:47 NZDT); a POST at 11:29:19Z was 200
(R416). One `POST https://x402helper.xyz/discovery` at **2026-12-15T20:13:13Z** (2026-12-16
09:13:13 NZDT) with five `queries`, `maxRoutesPerQuery: 5`:

- **HTTP 200**, `routesConsidered: 23`, `routesRecommended: 15`, 15 routes returned.
- **None of ours is returned.** 0 route URLs or descriptions match `paystage`, `api.paystage.xyz`,
  `evaluate_mcp_payment`, `evaluate_outstanding_auths`, `intel402/seller`, `intel402/category`,
  `intel402/cost` or `gleif/entity`. (`paystage` appears only as an echo of the query text.)
- The 101,422,584-byte `/.well-known/x402` manifest head still says
  **`generatedAt: 2026-11-25T16:59:52.095Z`** and a full streamed grep counts **0** occurrences of
  `paystage`.
- So `/discovery` does **not** return any of our routes 9 h 48 m after the first registration
  (10:25:31Z) or 11 s after the five-route submission; the manifest is still the Nov 25 snapshot.

## External indexes (read 2026-12-15 20:14–20:16Z)

| index | resources read | `x402helper.xyz` / `nginx402.com` resources | our routes | app-prefixed (`/<hex>/…`) resources |
|---|---|---|---|---|
| **CDP** `POST https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources` | 51,555 of 51,559 | 3 (`/test-billing`, `/rtc`, `/topup-balance`) | **1**: `https://api.paystage.xyz/v1/evaluate_mcp_payment` (`lastUpdated 2026-11-27T23:26:06.663Z`, 48 calls/1 payer 30d) | **0** |
| **PayAI** `GET https://facilitator.payai.network/discovery/resources` | 21,870 of 21,870 | 9 (core `/test-billing`, `/discovery`, `/svg`, `/topup-balance`, `/rtc` across both hosts) | 0 | **0** |
| **Circle** `GET https://api.circle.com/v2/x402/discovery/resources?limit=200&offset=…` | 3,857 of 3,857 | 0 | 0 | **0** |

**One line: no external index lists an app-prefixed BYO route of x402helper's (0 prefixed paths in
CDP, PayAI and Circle); CDP already listed our canonical `/v1/evaluate_mcp_payment` (last updated
2026-11-27) while PayAI and Circle list none of ours.**

## Rate limit and ban — recorded so no client hammers it

Read from the response headers on 2026-12-15:

| surface | request | policy header | limit / remaining / reset |
|---|---|---|---|
| `POST https://x402helper.xyz/discovery` (with `queries`, free) | 20:13:13Z, HTTP 200 | `RateLimit-Policy: 200;w=10` | `200` / `199` / `10` |
| `GET https://x402helper.xyz/discovery` | 20:15:53Z, HTTP 200 | `RateLimit-Policy: 60;w=60` | `60` / `59` / `60` |

- **The longer penalty is a separate per-IP ban, not the window limit.** On 2026-12-15 at ~10:40Z,
  after ~10 POSTs in a few minutes, `/discovery` answered
  `429 {"error":"banned","scope":"ip","until":1797334067009}`; `until` is epoch milliseconds =
  **2026-12-15T11:27:47Z (2026-12-16 00:27:47 NZDT)**. It did not clear early; a POST at 11:29:19Z
  answered 200.
- **Client rule:** on 429 read `until` (epoch ms) and do not call again until then; never retry
  between. One check per day for the daily listing watch (row #1321), one POST with up to five
  `queries` and `maxRoutesPerQuery <= 5`; do not loop or re-poll. This lane spent two requests
  total (one POST + one GET; remaining 199 and 59).
