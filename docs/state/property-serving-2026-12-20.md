# What each property actually serves, probed 2026-12-20

Row **#1761**. Every line below is a live read taken 2026-12-20 10:02–10:32Z (23:02–23:32 NZDT), not a recollection. The question
the row answers: **do `intel402.xyz` and `vouchguard.app` serve their own x402 endpoint hosts, or do their routes live under the one
registered `api.paystage.xyz` prefix?** They do not serve separate API hosts; the answer and the evidence follow.

## The hosts

| host | DNS | apex | what it serves |
|---|---|---|---|
| `paystage.xyz` | resolves | 200 | the console/umbrella Next app; also the paid endpoint host (`/api/hosted/<slug>`) |
| `api.paystage.xyz` | resolves | 404 at `/` | the hosted x402 Worker: every paid route |
| `402board.com` | resolves | 200 | the board (console Worker, host rewrites) |
| `the402pump.fun` | resolves | 200 | the game (console Worker) |
| `mint402.xyz` | resolves | 200 | the mint funnel (console Worker) |
| `intel402.xyz` | resolves | 200 | the static lander (Cloudflare Pages project) |
| `vouchguard.app` | resolves | 200 | the VouchGuard Next app (its own Worker) |
| `www.vouchguard.app` | resolves | 200 | same app |
| `api.intel402.xyz` | **no record** (`ENODATA`) | **000** | nothing |
| `api.vouchguard.app` | **no record** (`ENODATA`) | **000** | nothing |
| `www.intel402.xyz` | **no record** (`ENODATA`) | **000** | nothing |

`dig`/`node:dns` for the three missing names return an empty answer while the parent zones (`intel402.xyz`, `vouchguard.app`) are
live on Cloudflare nameservers `etta`/`ricardo`. So the 000 is a name that does not exist, not a host that is down.

## Where the x402 routes actually live

`api.paystage.xyz` is the only host answering 402. Probed 2026-12-20:

| route | answer |
|---|---|
| `POST /v1/intel402/seller` | **402** — x402 v2, `exact` + `batch-settlement`, `eip155:8453`, `amount "20000"`, USDC `0x8335…2913`, payTo `0x1b22…8fAE` |
| `POST /v1/intel402/category` | **402** |
| `POST /v1/intel402/cost` | **402** |
| `POST /v1/intel402/ask` | **401** `api_key_required` (the keyed free ask) |
| `POST /v1/evaluate_mcp_payment` | **402** |

`GET https://api.paystage.xyz/openapi.json` (read today) lists 37 paths and declares `servers: [{url: "https://api.paystage.xyz"}]`;
its intel402 paths are `/v1/intel402/{seller,category,cost,ask}`. `GET /.well-known/x402` on the same host lists all seven paid
resources, all under `https://api.paystage.xyz/…`.

The two properties point at that host rather than serve it:

- `intel402.xyz/llms.txt` (live): *"Live: the three routes are served at https://api.paystage.xyz/v1/intel402."* Its pages name no
  other API host: `/status` mentions `api.paystage.xyz` six times and nothing else, and `/quickstart` links only `intel402.xyz`,
  `paystage.xyz` and `api.paystage.xyz`.
- `vouchguard.app/.well-known/vouchguard.json` (live): `"verify":{"api":"https://api.paystage.xyz/v1/mandate/{serial}"}`, and its
  `approved_payees[0].payee` is `api.paystage.xyz` with the three intel402 endpoints at 0.02/0.03/0.01 under
  `per_purchase_cap_usdc: 0.03`. `brand.json → apiBase` is the same host.

`vouchguard.app` does run its own application API on its own origin (`/api/keys` POST 201, `/api/ask` POST 400 without a body,
`/api/build` 200, `/api/siwe/nonce` 200). Those are Next route handlers for the app's own sessions and keys; none answers an x402
challenge, and none is a paid endpoint. `intel402.xyz` has no application API at all.

## The one authoritative fact this corrects

The master-plan table rendered in the admin (`apps/console/src/lib/master-plan.ts`, `PLAN_PROPERTIES`) still says intel402 is
`"live (routes not deployed)"`. That is false today: the certificate routes answer a real 402 challenge on `api.paystage.xyz`
(above), and the corresponding row #594 is closed `done 2026-11-30`. The constant is a verbatim copy of
`docs/plan/MASTER-PLAN.md` (ops volume), and that document carries the same stale cell, so the fix belongs in the plan document
first and in the constant second; this note is the correction of record until both are updated.

## What is stale but not this row's

- `intel402.xyz/.well-known/x402`, `/openapi.json` and `/missing-api` are committed in `apps/intel402` but answer **404** live: the
  Pages deploy is manual-dispatch only and has not been re-run (the live `llms.txt` is byte-identical to its 2026-11-30 version).
  `node scripts/check-intel402-site.mjs` is green on the tree, so the drift is deploy, not source.
- `intel402.xyz/.well-known/security.txt` is live (200), so that one file did get published.
- The live `intel402.xyz` pages still carry pre-#1731 copy ("once the routes are live", "0 external callers · as of 2026-11-29") while
  `apps/intel402` has the corrected paid-only copy. Same cause: no deploy since 2026-11-30.

## What this means for a listing

A separate product for `intel402.xyz` or `vouchguard.app` cannot point at an x402 endpoint on their own hosts, because there is no
such host. The endpoint URL any listing must carry is `https://api.paystage.xyz/v1/intel402/...` (and
`https://api.paystage.xyz/v1/mandate/...` for pass verification). If a per-property endpoint host is wanted later, it is a DNS plus
Worker-route change (`apps/hosted/wrangler.toml`), not a copy change.
