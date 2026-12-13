# @paystage/x402-guarded-client

The PayStage check installed inside x402's **own v2 client**, so a buyer does not have to remember to call it.

`@x402/fetch@2.32.0` and `@x402/axios@2.32.0` both accept the `x402Client` the caller already built — they do
not construct one internally. `@x402/core` exposes `client.onBeforePaymentCreation(hook)`, which runs after the
402 is parsed and **before** a payment payload (and therefore a signature) exists. This package attaches
PayStage's hook to that client and hands the client to the upstream wrapper.

## Fail-closed by construction

The check's failure mode is refusal. Every one of these produces **no signature**:

| the check… | result |
|---|---|
| allows (`pay`, or `review` with `onReview: "pay"`) | payment proceeds |
| refuses (`do_not_pay`) | `Payment creation aborted: <reason>` |
| throws / rejects (network failure) | `Payment creation aborted: paystage_check_failed: …` |
| never answers within `timeoutMs` (default 10 s) | `… paystage_check_timeout` |
| returns an unrecognised value | `… paystage_unparseable_decision` |
| returns `void` without a `pay`/`review` verdict | `… paystage_unparseable_decision` |

The last row is the one worth stating: **no recognised verdict means no signature**. An allow is never inferred
from silence.

## `@x402/fetch`

```js
// before
import { wrapFetchWithPayment } from "@x402/fetch";
const fetch402 = wrapFetchWithPayment(fetch, client);

// after — one line
import { createGuardedFetch } from "@paystage/x402-guarded-client";
const fetch402 = createGuardedFetch({ client, policy });
```

Per call, if you prefer:

```js
import { guardedFetch } from "@paystage/x402-guarded-client";
const res = await guardedFetch("https://api.example.com/paid", { client, policy });
```

Replacing `wrapFetchWithPaymentFromConfig`:

```js
import { guardedFetchFromConfig } from "@paystage/x402-guarded-client";
const fetch402 = guardedFetchFromConfig({ schemes: [{ network: "eip155:8453", client: scheme }] }, { policy });
```

## `@x402/axios`

```js
// before
import { wrapAxiosWithPayment } from "@x402/axios";
const api = wrapAxiosWithPayment(axios.create(), client);

// after — one line
import { guardedAxios } from "@paystage/x402-guarded-client";
const api = guardedAxios(axios.create(), { client, policy });
```

Replacing `wrapAxiosWithPaymentFromConfig`:

```js
import { guardedAxiosFromConfig } from "@paystage/x402-guarded-client";
const api = guardedAxiosFromConfig(axios.create(), { schemes: [...] }, { policy });
```

## Options

All functions take the policy and these optional settings:

| option | meaning |
|---|---|
| `policy` | Policy document or pre-parsed policy, same schema as `@paystage/policy`. |
| `onReview` | `"pay"` (default) or `"refuse"` — what a `review` verdict means here. |
| `onVerdict` | Called once per paid call, after the final response. Carries the signed `ceilingAtomic` (atomic units), the `settledAtomic` decoded from `PAYMENT-RESPONSE`, and `deltaAtomic` when both are known. Unknown is the literal `"unknown"` with a reason — never `0`, never the ceiling. A throw from it never changes the verdict. |
| `timeoutMs` | How long the check may take before the payment is refused. Default `10_000`. |

A seller that settles above the signed ceiling is a violation: the record is `do_not_pay` with reason
`paystage_settlement_over_ceiling`, and the call rejects with `SettlementOverCeilingError` (exported by
`@paystage/x402-guard`) rather than returning a response that reads as a clean paid call.

## What this does not do

- It does not sign. `@x402/fetch` / `@x402/axios` still own the payment loop and the signer.
- It cannot gate a client it did not receive. Passing an `x402HTTPClient` (which wraps a client privately) or a
  config object to the upstream `…WithPaymentFromConfig` helper throws instead of wrapping without a hook.
- It does not stop an agent that skips the wrapper and signs directly. The signer-side gate is
  `@paystage/x402-guard/signer`; this package is for the client path.
- `@x402/core` 2.32 also applies its own default `spendControls` during requirement selection, which can reject a
  challenge before any hook runs. That is an additional upstream refusal, not a substitute for this one — call
  `client.setSpendControls(...)` yourself if you want different upstream limits.
