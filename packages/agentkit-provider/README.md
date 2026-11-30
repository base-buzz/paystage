# `@paystage/agentkit-provider`

A drop-in `x402` action provider for `@coinbase/agentkit` that runs the PayStage
payment gate before a payment is signed.

## The seam

`@coinbase/agentkit@0.10.4` builds its own `x402Client` and never lets one be
injected. In the published package, `dist/action-providers/x402/x402ActionProvider.js`:

```js
// line 369
async createX402Client(walletProvider) {
    const client = new fetch_1.x402Client();          // line 370 — built here
    if (walletProvider instanceof wallet_providers_1.EvmWalletProvider) {
        const signer = walletProvider.toSigner();
        (0, client_1.registerExactEvmScheme)(client, { signer });
    }
    ...
    return client;
}
```

`createX402Client` is `private`, takes only the wallet provider, and the class
constructor takes no client or options. The two call sites
(`retryWithX402`, line 223; `makeHttpRequestWithX402`, line 308) immediately wrap
the result with `wrapFetchWithPayment(fetch, client)`. There is no callback, no
DI hook, and no schema field that reaches that `new`.

That matters because `@x402/core` **2.29.0** (the version resolved on disk here)
does expose the gate we need: `client.onBeforePaymentCreation(hook)`. The hook
runs in `createPaymentPayload` *before* the scheme's `createPaymentPayload`
produces a signable payload, and returning `{ abort: true, reason }` throws
`Payment creation aborted: <reason>` — so an aborted payment is never signed.
`packages/x402-guard` already implements that function as
`paystageClientHook({ policy })`. With the stock provider it cannot run, because
we never hold the client.

## The one-line swap

The provider subclasses `X402ActionProvider` and overrides `createX402Client`,
which exists on the prototype at runtime even though TypeScript marks it
`private`. Same action names, same schemes, same wallet providers — one extra
step: the hook is attached to the client before it is returned.

```diff
- import { x402ActionProvider } from "@coinbase/agentkit";
+ import { guardedX402ActionProvider } from "@paystage/agentkit-provider";
...
- actionProviders: [x402ActionProvider()],
+ actionProviders: [guardedX402ActionProvider({ policy })],
```

Everything else is unchanged: `AgentKit.from(...)`, the wallet provider, the
`make_http_request_with_x402` and `retry_http_request_with_x402` actions, and
their schemas.

## What fail-closed means here

The guard's verdict is necessary but not sufficient, so the provider wraps the
hook before attaching it:

| Situation | Stock provider | This provider |
|---|---|---|
| Hook returns `do_not_pay` | gate never runs; **payment signs** | gate aborts; nothing is signed |
| Hook returns `review` | gate never runs; **payment signs** | refused by default (`onReview: "refuse"` opt-in to pay) |
| Hook throws | gate never runs; **payment signs** | the throw is re-raised as an abort **before** signing |
| Hook hangs / exceeds the timeout | gate never runs; **payment signs** | the wrapper rejects with `paystage_hook_timeout`, **before** signing |
| Hook returns `pay` | — | signing proceeds exactly once |

"Fail-closed" therefore means two things, both tested: a **refusal** is turned
into an abort rather than a warning, and a hook that **fails to decide** (throw
or timeout) is treated as a refusal, not as permission. A gate that cannot
answer is not a gate that says yes. The wrapper never swallows the error into
`undefined`, because `undefined` would let `createPaymentPayload` continue to
signing.

The timeout is not cosmetic: core `await`s the hook with no deadline, so without
one a stalled policy endpoint means a request that never resolves and never
signs — safe but wedged. With it, the caller gets a named refusal in bounded
time.

## Tested without a wallet or a chain

`packages/agentkit-provider/tests/` drives the real `x402Client` from
`@x402/core`, a stub scheme whose `createPaymentPayload` is the signing event,
and a stubbed `fetch` returning a 402. The assertions are on the signing counter,
not on log text:

- `do_not_pay` → abort, `signCount === 0`
- hook throws → abort, `signCount === 0`
- hook times out → `paystage_hook_timeout`, `signCount === 0`
- `pay` → `signCount === 1`
