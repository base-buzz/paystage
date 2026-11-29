# grok-cli × PayStage

`superagent-ai/grok-cli` wraps a wallet in `createX402Fetch` (`src/payments/agentkit-loader.ts`,
upstream `fb97af8`, v1.1.7). That function creates an `@x402/core` client and registers the exact
EVM scheme — but no `onBeforePaymentCreation` hook. `@x402/fetch` therefore signs **every** 402 the
agent asks for. The approval flag in `payments.approval` is read from settings and never consulted
on this path.

The seam exists in `@x402/core` 2.x: `client.onBeforePaymentCreation(hook)` runs before
`createPaymentPayload`, and a hook returning `{ abort: true, reason }` aborts creation. The
integration is one registration.

## Files

| File | Purpose |
|---|---|
| `grok-cli-x402-hook.patch` | Upstream-ready diff: guard option, hook registration, refusal path in `paidRequest`, vitest test. |
| `guarded-x402-fetch.mjs` | The same function with the hook, signer injectable so the demo can prove no signature. |
| `demo.mjs` | Loopback fake 402, over-cap challenge. Exit 0 = refused, 1 = paid. `--without-gate` is the control. |

## Run it

```sh
npm run build                     # @paystage/x402-guard resolves from dist
node integrations/grok-cli/demo.mjs                 # PASS, exit 0
node integrations/grok-cli/demo.mjs --without-gate  # control: signs and retries, exit 0
```

## Current output

```
mode:              with PayStage gate
requests:          402 challenge served
signature calls:   0
payment retries:   0
outcome:           refused — Failed to create payment payload: Payment creation aborted: amount 1 USDC exceeds max_amount 0.05 USDC
demo: PASS — over-cap 402 refused, nothing signed, no payment retry.
```

The control removes only the hook and signs + retries, which is what proves the refusal comes from
the gate rather than from a fixture that never reaches the signer.

No funds, no real key, no external network: the server is loopback and the signer is a stub.
