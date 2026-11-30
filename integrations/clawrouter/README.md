# clawrouter — a payee rule beside its spend cap

`@blockrun/clawrouter` (v0.12.331, published 2026-11-30) routes LLM calls across 93 models and pays for them over x402 from a USDC wallet. It already
has a pre-payment seam and already uses it for **spending**: `dist/index.js` forwards `client.schemeHooks.onBeforePaymentCreation` into the payment
path and installs `registerCostCapHook(hooks)` next to a Solana batch mark.

**A cap is a limit, not a policy.** A drainer payee charging 0.4¢ passes a 5¢ cap happily. What the router does not carry is a rule about *who* is
being paid — the same gap we describe about AgentKit, vAPI and every other client that signs first and asks later.

## The integration, in one line

`gate.mjs` wraps the router's client so the payee is evaluated before the cap is consulted:

```js
import { guardClawrouter } from "./gate.mjs";

const client = guardClawrouter(rawClient, { policy, evaluate });
```

It attaches through the **same hook the router already exposes**, so nothing is patched and the router's own cost cap keeps working — the two checks
compose: the cap answers *how much this session may spend*, the gate answers *whether this address may be paid at all*.

## What the test proves

`gate.test.mjs` (no wallet, no chain, no network) drives a stub client whose hook behaves the way the router's does:

| case | assertion |
|---|---|
| `do_not_pay` provider | the payment function is **never called**; the next model still routes |
| `review` | refused by default (`onReview: "refuse"`), because a router has no prompt channel |
| evaluator throws / times out | refused — a broken check must not become a payment |
| allowed provider | reaches the payment function exactly once |

The second column of the first row is the part that matters for a router: **a refused provider must not take the session down**. Routing is the
feature; a gate that stops the whole request teaches people to disable it.

```bash
node --test integrations/clawrouter/gate.test.mjs
```
