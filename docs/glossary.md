# Glossary

Every term this project uses, in the order a stranger meets it. If a word appears on the site and is not here, that
is a bug in this file.

## The protocol

**x402** — an HTTP payment protocol. A server answers `402 Payment Required` with machine-readable terms; the client
pays and retries. Revived by Coinbase in 2025 and now governed in the open. PayStage evaluates the terms *before* the
client pays.

**x402Version** — which revision of the protocol a 402 response speaks. Ours handles `2`. A receipt from another
version is refused rather than interpreted hopefully.

**PAYMENT-REQUIRED** — the HTTP header a server sends with its 402. It carries a base64 JSON document: networks,
assets, amounts, payees, timeouts. `decode_payment_required` turns it into JSON.

**PAYMENT-RESPONSE** — the header a facilitator returns after a successful payment. It carries the settlement result:
`success`, `transaction`, `network`, `payer`. This is the only place the payer appears — not in the request.

**facilitator** — the service that verifies a payment and settles it on chain. Coinbase (CDP) and PayAI are
facilitators. A facilitator moves money; it does not judge whether you should. PayStage is not a facilitator.

**settlement** — the moment value actually moves on chain. Before it, a payment is a signed intention.

**CAIP-2** — the naming scheme for a chain, e.g. `eip155:8453`. The number is the chain id, not a nickname.

**eip155:8453** — Base mainnet. `eip155:84532` is Base Sepolia, the test network.

**EIP-3009** — a token standard allowing a transfer authorised by a signature rather than by the sender holding gas
(`transferWithAuthorization`). This is what makes gasless x402 payments possible, and why a payment can be signed and
settled by someone else.

**Permit2** — a Uniswap contract that batches token approvals. Its authorisations are long-lived, which is why
`evaluate_outstanding_auths` exists: a signature you forgot about is still spendable.

**ERC-20 allowance** — the older approval mechanism. "Infinite approval" is an allowance of `2^256-1`; it survives
almost any incident.

**atomic units** — how tokens are counted on chain. USDC has 6 decimals, so `12500000` is 12.5 USDC. Misreading the
decimals by 10^12 turns a 0.05 cap into a 40,000 USDC payment, which is why the policy schema refuses a mismatch.

**payTo** — the on-chain address that receives the payment, inside the 402 terms. Must be 40 hex characters; a
malformed one is refused because funds sent to it are unrecoverable.

**USDC** — the stablecoin x402 payments are denominated in. On Base, `0x8335…2913`.

**HIP-3** — Hyperliquid's framework for third-party perpetual markets, used by `trade.xyz`. `evaluate_hip3_trade`
judges an order against a local policy; it is not financial advice and cannot place an order.

## Counting the market

**resource** — one advertised x402 endpoint URL. A host can serve many resources: CDP's 51,129 resources are not 51,129 sellers, and a resource count is never called a seller count.

**host (hostname)** — the URL hostname a resource is served from. The directory and the daily market series count hostnames; the observatory's `providers` field is a hostname count (one provider is one hostname), and one hostname can list several payees.

**payee** — the lower-cased `payTo` address a 402 names. Distinct payees are the seller unit: one payee can appear on many hostnames and one hostname can carry several payees, so a payee count, a hostname count and a resource count are three different numbers.

## The decision

**policy** — the JSON document stating what an agent may pay: a cap, allowed networks, assets and payees, a timeout,
optional velocity and time windows. You write it; we only enforce it.

**allowlist** — the set of payees a policy permits. Unknown payees are denied by default (`unknown_payee: "deny"`),
because an allowlist that defaults to permissive approves everything.

**allowance / authorisation** — a standing permission to spend someone's tokens. Different from a payment: it does not
need a signature each time, which is what makes a drain possible long after the incident.

**velocity** — spend rate over a rolling window. A per-payment cap does not stop twenty small payments; a velocity
check does.

**time window** — the hours (UTC) in which a policy permits payment. `[22, 6]` wraps midnight; the end hour is
exclusive.

**drainer** — an address or approval that takes funds without delivering. Our list is curated and every entry carries
a citation; it is deliberately precise rather than exhaustive.

**sanctions / OFAC** — the US Treasury's list of blocked persons, including crypto addresses. We screen the 123 EVM
addresses the Treasury publishes, regenerated from their own feed.

**verdict** — the answer: `pay`, `review` or `do_not_pay` for payments; `allow`, `review`, `do_not_trade` for trades.
`review` means the payment needs stronger attestation before it is signed — not that a human must be interrupted.
The policy's `step_up` block says which non-interactive answers count; a person is the fallback.

**step-up** — a `review` triggered by a `step_up` threshold: amount above X, a payee the payer has not recorded
paying, or the payer's first payment. The reason names the threshold (`step_up.amount`, `step_up.unknown_payee`,
`step_up.first_payment`) and the result lists the principal's pre-arranged answers — a pre-signed allowance, a
second key, or a bounded auto-approve — so the agent can continue without a browser.

**reason codes** — the rule that fired, as a stable string, e.g. `amount 1.00 USDC exceeds max_amount 0.05 USDC`. This
is what makes a refusal arguable instead of mysterious.

## The evidence

**receipt** — a signed statement of a decision: what was judged, what the verdict was, when, and by which key. Bound to
the payment terms and valid for five minutes.

**verify / provenance** — checking a receipt against our published key without trusting us. `INVALID` (altered),
`EXPIRED` (too old), `payment-mismatch` (about a different payment), `UNVERIFIABLE` (the key could not be fetched —
which is a refusal, not a pass). npm provenance is a separate, unrelated attestation about how a package was built.

## The plumbing

**MCP** — Model Context Protocol, the interface agents use to call tools. `api.paystage.xyz/mcp` speaks Streamable
HTTP; the npm package speaks stdio.

**Streamable HTTP** — the transport where an MCP client POSTs JSON-RPC to one URL and may receive a stream in reply.

**ERC-8021 / builder code** — an attribution tag appended to calldata so a transaction can be credited to the tool that
produced it. Our builder code is `bc_f7k4qn7g`.

**Bazaar** — an index of paid x402 endpoints. Being listed there is discovery, not endorsement.

## Demand units

**registered account** — a free sign-up on a platform. **It is not a buyer** and not evidence of paid demand. vAPI's
2026-12-14 post claims **200,000 registered accounts**; that is a registration count, not a customer count.

**paid call** — a **settled x402 USDC** payment to a listed API (the response carries `PAYMENT-RESPONSE` and the
client writes a receipt; search and inspect are free and need no wallet). **A paid call is not by itself demand**: a
count can be produced by quests or by one wallet repeating a cheap API. A paid-call figure carries its concentration —
**unique paying wallets**, **top-payer share**, **median payer spend** and **top-listing share** — and its paid
volume. The vAPI example: the vAPI-routed subset was **218,556 transactions / $467.77 over 30
days ($0.00214 per call)**; in 7 days it was **4.7% of Call transactions but 0.18% of volume**. One listing —
**LI.FI** at $0.001 — was **29,517 of 69,926 vAPI-routed 7-day calls (42.2%)** and 10.0% of the routed volume; a
sample of 5,000 LI.FI settlement rows had **112 payers, top-10 79.8% of the calls, top payer 16.2%, median payer spend $0.002**
(the public routed unique-payer count is not published; 318 LI.FI 7-day buyers is a lower bound).

**inference token** — a unit of Router model inference billed to **Compute** (a daily USD limit from active vAPI
stake, treasury-funded and free to the user) or to a prepaid Router balance. **It is not a paid Call.** vAPI's **1B
inference tokens** and 178K inference requests are Router usage, not x402 paid demand.

**seller milestone** — a claim that a seller has reached a demand number. The milestone post must name its **unit**
(registered account vs paid call vs inference token), its **paid volume** and its **distinct paying buyers**. A
seller-milestone post that cites an account or token count without its unit, paid volume and distinct paying buyers is
a campaign metric, not demand.

### The vAPI campaign as the worked example

vAPI's 2026-12-14 post claims **200,000 registered accounts**, **1B inference tokens** and **+188K paid API calls**
in two weeks. All three are **platform/campaign usage**, not buyer demand. The Earn campaign has a **1M vAPI reward
pool**, separate from the launch allocation (25% unlock, the rest linearly over six months), and no points-to-token
rate, distribution formula or date is published. It pays points for paid-call **count** — monthly quests at 100, 500
or 2,000 eligible paid Calls and badges at 10 and 50 — and **repeated paid Calls to the same API count, also when
sent from a script**; calls to an API you listed yourself do not count. The public Call data **cannot separate the
188K from Earn quest participation**. The 1M vAPI pool and the repeated-script-call rule are campaign mechanics, not
a buyer measure.
