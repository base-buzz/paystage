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
| Hook throws | gate never runs; **payment signs** | the throw becomes `{ abort: true }`, **before** signing |
| Hook hangs / exceeds the timeout | gate never runs; **payment signs** | aborts with `paystage_check_timeout`, **before** signing |
| Hook returns something unreadable | gate never runs; **payment signs** | aborts with `paystage_unparseable_decision` |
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

```
npm test -w @paystage/agentkit-provider     # 9 tests, no wallet, no chain, no network
```

- over-cap amount and unknown payee (`do_not_pay`) → abort, `signCount === 0`
- hook throws → abort `paystage_check_failed`, `signCount === 0`
- hook never settles → abort `paystage_check_timeout`, `signCount === 0`
- hook returns `undefined` → abort `paystage_unparseable_decision`, `signCount === 0`
- `review` verdict → refused by default; `onReview: "pay"` opts in, `signCount === 1`
- allowed payment → `signCount === 1`, verdict `pay`
- construction without a policy throws; `getActions()` is unchanged and only `createX402Client`
  is overridden on the subclass prototype

The fixture is `tests/fixtures/agentkit.ts`, a local copy of the members this package touches. It is
a stand-in, not the claim. The claim is checked against the published package:

```
npm install @coinbase/agentkit@0.10.4 --no-save --ignore-scripts
node packages/agentkit-provider/scripts/verify-real-agentkit.mjs
```

That run (2026-11-30, agentkit 0.10.4) reported: instance of the real `X402ActionProvider` ✓,
`getActions()` identical to the stock provider — `X402ActionProvider_discover_x402_services`,
`X402ActionProvider_make_http_request`, `X402ActionProvider_make_http_request_with_x402`,
`X402ActionProvider_retry_http_request_with_x402` ✓, exactly one `beforePaymentCreation` hook
installed on the client the real method built ✓.

## Fragility, stated plainly

This works by overriding a method the upstream package marks `private`. At runtime it is an ordinary
prototype method, so the override is real — the compatibility run above proves it for 0.10.4. It is
still not a supported extension point: if a future AgentKit renames `createX402Client`, inlines it, or
converts it to a `#private` field, this provider stops overriding it and throws instead of silently
running unguarded. `UPSTREAM-OFFER.md` proposes the supported version of the seam (a constructor
option, or `protected`), so this package can eventually drop the shim.

## Not claimed

- Not published to npm.
- The offer to upstream is written in `UPSTREAM-OFFER.md`, not sent.
- Tested against AgentKit 0.10.4 only; `@x402/core` here resolves to 2.29.0 (guard) and 2.32.0 (via
  `@x402/fetch`), both of which have `onBeforePaymentCreation`.
