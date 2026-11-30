# Upstream offer: let the x402 client be injected

**Status: sent 2026-11-30** — as a comment on an issue that already existed, not as a new one:
[coinbase/agentkit#1576](https://github.com/coinbase/agentkit/issues/1576#issuecomment-7283684882), *"x402 action provider: optional
beforePayment hook to approve or block a payment"*, with an earlier sibling in
[#1402](https://github.com/coinbase/agentkit/issues/1402) *"a neutral pre-payment recipient hook"*.

**The finding that changed the plan:** opening a new issue would have been the third ask for the same seam. The offer is now a comment that adds
the file:line evidence, the working subclass approach, and the named fragility — what a maintainer needs to decide, without another duplicate
thread. `#1576` even frames it the way this project does: the cap is not a policy.

## Where to send it

`github.com/coinbase/agentkit` — an issue first, or a PR if the maintainers prefer the diff.

## The problem, with lines

`@coinbase/agentkit@0.10.4`, `dist/action-providers/x402/x402ActionProvider.js`:

```js
// 369
async createX402Client(walletProvider) {
    const client = new fetch_1.x402Client();          // 370
    if (walletProvider instanceof wallet_providers_1.EvmWalletProvider) {
        const signer = walletProvider.toSigner();
        (0, client_1.registerExactEvmScheme)(client, { signer });   // 373
    }
    else if (walletProvider instanceof wallet_providers_1.SvmWalletProvider) {
        const signer = await walletProvider.toSigner();
        (0, client_2.registerExactSvmScheme)(client, { signer });   // 377
    }
    return client;
}
```

- `createX402Client` is a `private` method (see `x402ActionProvider.d.ts`).
- The constructor takes **no arguments** — no client, no factory, no options.
- Both call sites construct and immediately consume a fresh client:
  `retryWithX402` at line 223 and `makeHttpRequestWithX402` at line 308, each followed by
  `wrapFetchWithPayment(fetch, client)`.

`@x402/core` already has the extension point this package needs:
`client.onBeforePaymentCreation(hook)` runs in `createPaymentPayload` **before** the scheme
produces a signable payload, and a hook returning `{ abort: true, reason }` throws
`Payment creation aborted: <reason>`. There is simply no way for an AgentKit user to reach the
client that the stock provider builds, so any payment-safety layer — allowlists, spend caps,
sanctions checks — runs outside the payment path or not at all.

## Proposed change (small, backwards compatible)

Make the factory an option, keeping today's behaviour as the default:

```ts
// x402ActionProvider.ts
export interface X402ActionProviderOptions {
  /** Build the client the actions pay with. Defaults to the built-in x402Client + scheme registration. */
  createX402Client?: (
    walletProvider: WalletProvider,
    registerSchemes: (client: x402Client, walletProvider: WalletProvider) => Promise<void> | void,
  ) => Promise<x402Client>;
}

export class X402ActionProvider extends ActionProvider<WalletProvider> {
  constructor(private readonly options: X402ActionProviderOptions = {}) { ... }
  protected async createX402Client(walletProvider: WalletProvider) {
    if (this.options.createX402Client) return this.options.createX402Client(walletProvider, this.registerSchemes);
    const client = new x402Client();
    await this.registerSchemes(client, walletProvider);
    return client;
  }
  private async registerSchemes(client: x402Client, walletProvider: WalletProvider) { /* lines 371-378 */ }
}
```

Why an option rather than only widening the visibility of the method:

- A subclass override works today only because a `private` TypeScript method is a normal prototype
  method at runtime. That is a brittle contract: renaming, inlining, or `#private`-ing the method
  silently breaks every wrapper built on it. A constructor option is a promise, not an accident.
- The `registerSchemes` callback lets a caller add the exact EVM/SVM schemes AgentKit already knows
  without reimplementing wallet-provider detection, which is the part an external package cannot
  safely copy.
- Passing nothing preserves current behaviour exactly, so it is a minor release.

If the maintainers prefer the smaller diff, making `createX402Client` `protected` (and documented)
is enough for this package to lose its override shim and use the supported hook.

## What is being offered alongside it

`@paystage/agentkit-provider` — a companion package that does not require the upstream change:

```diff
- import { x402ActionProvider } from "@coinbase/agentkit";
+ import { guardedX402ActionProvider } from "@paystage/agentkit-provider";
...
- actionProviders: [x402ActionProvider()],
+ actionProviders: [guardedX402ActionProvider({ policy })],
```

Same provider class, same action names (verified against 0.10.4: all four identical, including the
`X402ActionProvider_` prefix AgentKit applies), same wallet providers. The client built by the
inherited `createX402Client` gets one extra `onBeforePaymentCreation` hook, wrapped fail-closed
(timeout, throw, and unrecognisable answers all become refusals).

## Ready-to-send text

> **Title:** x402 actions: allow the `x402Client` to be supplied (needed for pre-signature payment policy)
>
> `X402ActionProvider` builds its own `x402Client` in a private `createX402Client`
> (`dist/action-providers/x402/x402ActionProvider.js:369`) and the constructor accepts no client or
> factory, so an application cannot register an `onBeforePaymentCreation` hook — the hook
> `@x402/core` provides specifically to decide whether a payment may be signed. Today the only way to
> add a spend cap, payee allowlist or sanctions check is to subclass and override the private method,
> which works only by accident and breaks if the method is renamed or made `#private`.
>
> Would you accept an optional `createX402Client` constructor option (and/or making the method
> `protected`), defaulting to today's behaviour? It is a minor-version change and lets payment-policy
> layers — including ours, `@paystage/agentkit-provider` — attach to the real client instead of
> monkey-patching. A sketch is in this issue; happy to send the PR against your preferred shape.

## Not claimed

- No upstream contact has been made; this file is the draft.
- The compatibility run is against 0.10.4 only; later minors were not tested.
- `@paystage/agentkit-provider` is not published to npm.
