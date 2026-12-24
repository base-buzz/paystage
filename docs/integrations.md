# Gating the clients people already use

Every payment client below **signs before it asks.** Each one already exposes a seam — a hook, a factory, a subclassable method — and in every case the
seam was wired for accounting or spend caps, not for a rule about *who* is being paid. This page is where the integrations we have built live, with
the file and line that establishes each seam, so you can check the claim rather than take it.

| client | what it is | the seam, as it actually exists | our integration |
|---|---|---|---|
| **vAPI** `vAPI-Network/vapi-network` | x402 client/wallet: search catalogues, pay per call under spend caps | no pre-sign hook in `payRequest` (`packages/core/src/x402-pay.ts:176`) — it sends, then completes the payment on a 402 | we own the **challenge**: fetch once, evaluate, and call `payRequest` only on `pay` — [integrations/vapi](../integrations/vapi/README.md) |
| **Coinbase AgentKit** `@coinbase/agentkit@0.10.4` | agent framework whose default action pays x402 services | `private async createX402Client(walletProvider)` (`dist/action-providers/x402/x402ActionProvider.js:369`), no constructor args; both call sites wrap the client immediately | we **subclass**, call the inherited factory, and attach the gate to the returned client — [packages/agentkit-provider](../packages/agentkit-provider/README.md) |
| **Coinbase AgentKit, upstream `main`** (not yet released) | the same action provider, after the spend-controls work | `constructor(config: X402Config = {})` and `createX402Client(walletProvider, selectedPaymentOption?)` — read 2026-12-12 from `github.com/coinbase/agentkit` `typescript/agentkit/src/action-providers/x402/x402ActionProvider.ts` | **the pinned 0.10.4 signature above is what we subclass today; this row exists so the next bump is anticipated rather than discovered** — a subclass calling the old factory will not survive it |
| **clawrouter** `@blockrun/clawrouter@0.12.331` | LLM router: 93 models, paid per call over x402 from a USDC wallet | `schemeHooks.onBeforePaymentCreation` is forwarded into the payment path, and `registerCostCapHook(hooks)` sits beside it — a **cap**, not a payee rule | we register the same hook and evaluate the payee first — [integrations/clawrouter](../integrations/clawrouter/README.md) |
| **x402 v2 client** `@x402/core` | the reference client most SDK integrations drive directly | `client.onBeforePaymentCreation(hook)` (`@x402/core/client`) runs before a payment payload exists and can abort with a reason | `paystageClientHook` fills it with the local evaluator; `paystageHostedHook` fills it with the hosted verdict and verifies its receipt — tested against `@paystage/x402-guard@0.5.3` — see below |

## The three shapes, and why there are three

There is no single answer because the clients expose different things:

- **a hook** (clawrouter) — register ours beside theirs; the cap answers *how much may this session spend*, the gate answers *may this address be paid*.
- **a factory with no arguments** (AgentKit) — subclass and attach to the client it returns.
- **no hook at all** (vAPI) — own the 402 challenge; the payment function is called only when the verdict says `pay`.

The rule that survives all of them: **the refusal must happen before anything is signed, and a refusal must not break the caller.** A gate that stops the
loop teaches people to remove it, so each integration's tests assert both — the payment function is never reached on a refusal, and the next call still
works.

## The hosted verdict hook on `@x402/core`

`@x402/core`'s `x402Client` exposes `onBeforePaymentCreation`, which runs before any payment payload exists and can abort with a reason.
`paystageClientHook` fills it with the local evaluator; `paystageHostedHook` fills the same seam with the hosted evaluator — the one that
can reach `seller_reputation` — and refuses unless the response carries a receipt it can verify for the exact terms being paid.

```ts
import { x402Client } from "@x402/core/client";
import { paystageHostedHook } from "@paystage/x402-guard";

const client = x402Client.fromConfig({ schemes: [/* … */] });
client.onBeforePaymentCreation(paystageHostedHook({ policy }));
```

It POSTs the selected requirement to `https://api.paystage.xyz/v1/evaluate_mcp_payment` (override with `baseUrl`), then verifies the
returned receipt with `@paystage/receipt-verify`: the ES256 signature against the published key, the signed `payment` terms (scheme,
amount, payee, asset, network) and the receipt's `expires_at`. A response whose receipt does not cover exactly those terms is not an
approval. The challenge posted carries the requirement the client selected, so the receipt binds the option it is about to pay rather than
`accepts[0]` of a multi-option offer.

| refusal code | when |
|---|---|
| `gate_unreachable` | timeout, network error, non-2xx (including 5xx), malformed body or missing receipt |
| `receipt_mismatch` | the receipt fails verification, is expired, carries no expiry, or covers different terms |
| `do_not_pay` | the verified receipt says `do_not_pay`; the reason carries the gate's rule |
| `review_refused` | the verified receipt says `review`; `onReview: "pay"` is the explicit opt-in |

A refusal returns `{ abort: true, reason }`, so `x402Client` throws before it asks the scheme to create a payload and nothing is signed.
`fetchImpl`, `now`, `timeoutMs`, the receipt key (`jwk`/`keyUrl`) and the `onReview` policy are injectable, which is how the tests run with
no network.

## What is shipped and what is only here

| | status |
|---|---|
| `@paystage/x402-guard`, `@paystage/preflight` | published on npm; the guard is the one line in the README |
| `@paystage/agentkit-provider` | published on npm; AgentKit is an optional peer so it never lands in a default install |
| `integrations/vapi`, `integrations/clawrouter` | in this repo, not published — wrappers you can read, copy or ask us to publish |

None of them is a fork, and none patches a dependency. That is deliberate: a fork is maintenance we would owe forever, and a patch is a bug we would
be hiding.

## If your client is not on this list

Two questions decide it:

1. **Is there a seam before signing?** A hook, a factory, a subclassable method, a client you construct. If there is, the wrapper is small.
2. **If there is not, can you own the challenge?** Fetch the URL once, evaluate the 402, and call the payment only on `pay`.

If neither is true, the client signs before anyone can decide — and that is worth telling its maintainers, which is what
[UPSTREAM-OFFER.md](../packages/agentkit-provider/UPSTREAM-OFFER.md) did for AgentKit.
