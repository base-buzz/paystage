# Gating the clients people already use

Every payment client below **signs before it asks.** Each one already exposes a seam — a hook, a factory, a subclassable method — and in every case the
seam was wired for accounting or spend caps, not for a rule about *who* is being paid. This page is where the four integrations we have built live, with
the file and line that establishes each seam, so you can check the claim rather than take it.

| client | what it is | the seam, as it actually exists | our integration |
|---|---|---|---|
| **vAPI** `vAPI-Network/vapi-network` | x402 client/wallet: search catalogues, pay per call under spend caps | no pre-sign hook in `payRequest` (`packages/core/src/x402-pay.ts:176`) — it sends, then completes the payment on a 402 | we own the **challenge**: fetch once, evaluate, and call `payRequest` only on `pay` — [integrations/vapi](../integrations/vapi/README.md) |
| **Coinbase AgentKit** `@coinbase/agentkit@0.10.4` | agent framework whose default action pays x402 services | `private async createX402Client(walletProvider)` (`dist/action-providers/x402/x402ActionProvider.js:369`), no constructor args; both call sites wrap the client immediately | we **subclass**, call the inherited factory, and attach the gate to the returned client — [packages/agentkit-provider](../packages/agentkit-provider/README.md) |
| **Coinbase AgentKit, upstream `main`** (not yet released) | the same action provider, after the spend-controls work | `constructor(config: X402Config = {})` and `createX402Client(walletProvider, selectedPaymentOption?)` — read 2026-12-12 from `github.com/coinbase/agentkit` `typescript/agentkit/src/action-providers/x402/x402ActionProvider.ts` | **the pinned 0.10.4 signature above is what we subclass today; this row exists so the next bump is anticipated rather than discovered** — a subclass calling the old factory will not survive it |
| **clawrouter** `@blockrun/clawrouter@0.12.331` | LLM router: 93 models, paid per call over x402 from a USDC wallet | `schemeHooks.onBeforePaymentCreation` is forwarded into the payment path, and `registerCostCapHook(hooks)` sits beside it — a **cap**, not a payee rule | we register the same hook and evaluate the payee first — [integrations/clawrouter](../integrations/clawrouter/README.md) |
| **x402 reference client** `@x402/core@2.29.0` | the v2 client underlying most SDK integrations: `x402Client.fromConfig(...)`, `createPaymentPayload()` | `onBeforePaymentCreation(hook)` runs after requirements are selected and before the scheme creates a payload (`dist/esm/client/index.mjs:253` `createPaymentPayload`, hook loop at `:264`; hook type at `dist/esm/x402Client-BJMUIthr.d.mts:1844`) | `paystageClientHook` decides locally; `hostedVerdictHook` posts the challenge to `/v1/evaluate_mcp_payment`, verifies the signed receipt against the exact terms, and aborts with `gate_unreachable` / `receipt_mismatch` — tested against `@paystage/x402-guard@0.5.2`, **which is not on npm yet: the publish is owed** — [hosted-hook.ts](../packages/x402-guard/src/hosted-hook.ts) |

## The three shapes, and why there are three

There is no single answer because the clients expose different things:

- **a hook** (clawrouter) — register ours beside theirs; the cap answers *how much may this session spend*, the gate answers *may this address be paid*.
- **a factory with no arguments** (AgentKit) — subclass and attach to the client it returns.
- **no hook at all** (vAPI) — own the 402 challenge; the payment function is called only when the verdict says `pay`.

The rule that survives all three: **the refusal must happen before anything is signed, and a refusal must not break the caller.** A gate that stops the
loop teaches people to remove it, so each integration's tests assert both — the payment function is never reached on a refusal, and the next call still
works.

## What is shipped and what is only here

| | status |
|---|---|
| `@paystage/x402-guard`, `@paystage/preflight` | published on npm; the guard is the one line in the README |
| `@paystage/agentkit-provider` | **in this repo, `private: true`** until it publishes; AgentKit is an optional peer so it never lands in a default install |
| `integrations/vapi`, `integrations/clawrouter` | in this repo, not published — wrappers you can read, copy or ask us to publish |

None of the three is a fork, and none patches a dependency. That is deliberate: a fork is maintenance we would owe forever, and a patch is a bug we would
be hiding.

## If your client is not on this list

Two questions decide it:

1. **Is there a seam before signing?** A hook, a factory, a subclassable method, a client you construct. If there is, the wrapper is small.
2. **If there is not, can you own the challenge?** Fetch the URL once, evaluate the 402, and call the payment only on `pay`.

If neither is true, the client signs before anyone can decide — and that is worth telling its maintainers, which is what
[UPSTREAM-OFFER.md](../packages/agentkit-provider/UPSTREAM-OFFER.md) did for AgentKit.
