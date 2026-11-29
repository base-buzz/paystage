# #172 — grok-cli: gate `createX402Fetch` before it signs

**Status:** local patch proven in `lane-172`; no upstream PR (the Master pushes).
**Upstream:** `github.com/superagent-ai/grok-cli` at `fb97af83f06dca873281d60168430f06c8de6324` (v1.1.7, 2026-05-15).
**PayStage side:** `@paystage/x402-guard` 0.5.1, `paystageClientHook` (built on `@paystage/preflight`).

## The seam: present in the SDK, missing in the wrapper

`src/payments/agentkit-loader.ts` at that commit is the whole problem:

```ts
const client = new x402Client();
registerExactEvmScheme(client, { signer: signer as never });

return wrapFetchWithPayment(fetch, client) as typeof globalThis.fetch;
```

No `onBeforePaymentCreation` registration, and `src/payments/service.ts` calls it with only the
key and chain:

```ts
const x402Fetch = await createX402Fetch(stored.privateKey, stored.chain);
const paidResponse = await x402Fetch(args.url, { ... });
```

`@x402/core` 2.9.0 — already reachable through grok-cli's `@coinbase/agentkit` dependency and used
by this function — exposes the hook. From `node_modules/@x402/core/dist/cjs/x402Client-*.d.ts`:

```ts
onBeforePaymentCreation(hook: BeforePaymentCreationHook): x402Client;
type BeforePaymentCreationHook = (context: PaymentCreationContext) =>
  Promise<void | { abort: true; reason: string }>;
```

and the client invokes it before `createPaymentPayload`:

```js
if (hook) {
  const result = await hook(context);
  if (result && "abort" in result && result.abort) {
    throw new Error(`Payment creation aborted: ${result.reason}`);
  }
}
```

So the row's premise is right: there **is** a place to register a policy hook before the signature.
What was absent is the registration (and any test). This is an integration gap, not a missing seam.

## The patch

`integrations/grok-cli/grok-cli-x402-hook.patch` applies to `fb97af8` and adds:

1. `payments.guard` to `UserSettings.payments` (`src/utils/settings.ts`), matching the policy shape
   `@paystage/policy` documents.
2. A third `options` argument to `createX402Fetch`; when `options.guard` is set it runs
   `client.onBeforePaymentCreation(paystageClientHook({ policy, onReview: "refuse" }))`
   **before** `registerExactEvmScheme` and before `wrapFetchWithPayment`.
3. `paidRequest` passes `this.settings.guard`, catches the abort, records
   `status: "blocked_by_guard"` in the payment history, and returns a refusal instead of a payment.
4. `src/payments/agentkit-loader.test.ts`: a loopback 402 server and a throwaway key. One test sends
   an over-cap challenge and expects a rejection plus exactly one request (no signed retry); one
   sends an under-cap challenge and expects the signed retry to succeed.
5. `@paystage/x402-guard` added to `dependencies` (the dynamic import is only reached when a guard
   is configured).
6. `src/ui/app.tsx` uses the exported `NormalizedPaymentSettings` type where it used
   `Required<PaymentSettings>` — without that, `Required` would demand a guard and the wallet UI
   would not compile.

No default is added: with `payments.guard` absent the old behaviour is unchanged. That keeps the
upstream patch opt-in; the PR text asks the maintainers whether it should instead default to
deny-by-default.

## Local proof (this worktree)

```sh
npm run build
node integrations/grok-cli/demo.mjs                 # exit 0
node integrations/grok-cli/demo.mjs --without-gate  # control, exit 0
```

With gate:

```
mode:              with PayStage gate
signature calls:   0
payment retries:   0
outcome:           refused — Failed to create payment payload: Payment creation aborted: amount 1 USDC exceeds max_amount 0.05 USDC
demo: PASS — over-cap 402 refused, nothing signed, no payment retry.
```

Control (identical fixture, hook removed): `signature calls: 1`, `payment retries: 1`. The refusal
is caused by the gate, not by a fixture that never reaches the signer.

## Upstream verification

```sh
cd /tmp/grok-cli-src   # clone of fb97af8
git apply /work/wt-172/integrations/grok-cli/grok-cli-x402-hook.patch
npm install --ignore-scripts
npx vitest run src/payments/agentkit-loader.test.ts
npx tsc --noEmit
```

Recorded 2026-11-29: `2 passed` (`refuses an over-cap 402 before signing or retrying`,
`still pays a challenge inside the cap`), ~3s. `npx tsc --noEmit` on the patched tree reports only
`src/lsp/client.ts(294,5): Type 'string | MarkupContent' is not assignable to type 'string'`; the
same error is present at pristine `fb97af8` with the same `node_modules`, so it is pre-existing and
unrelated to this patch. The test signs with a throwaway, unfunded key and talks only to
`127.0.0.1`; it is not an on-chain payment.

## Exact PR description

**Title:** `feat(payments): evaluate a payment policy before createX402Fetch signs`

**Body:**

> `createX402Fetch` wraps `@x402/fetch` with no `onBeforePaymentCreation` hook, so every 402 the
> agent requests is signed and retried. The existing `payments.approval.autoApprove` setting is not
> consulted on this path, and there is no spend ceiling at all.
>
> This adds an opt-in `payments.guard` policy, evaluated through `@paystage/x402-guard`'s
> `paystageClientHook` before a payment payload is created. A challenge above `max_amount`,
> outside `allowed_pay_to` / `allowed_assets` / `allowed_networks`, or unreadable is refused with
> the rule that fired; nothing is signed. `paidRequest` records the refusal in payment history as
> `blocked_by_guard`. With no `payments.guard`, behaviour is unchanged.
>
> The test drives the real `@x402/fetch` + `@x402/core` path against a loopback 402 on an unfunded
> throwaway key: an over-cap challenge is rejected after one request (no signed retry), and an
> under-cap challenge signs and retries.
>
> Open question for maintainers: should a guard be required whenever payments are enabled, rather
> than opt-in? This PR is deliberately opt-in so it cannot break existing users, but opt-in means
> an agent without the setting still signs every 402.
>
> Commands: `npm install --ignore-scripts && npx vitest run src/payments/agentkit-loader.test.ts &&
> npx tsc --noEmit`.

## What upstream would still need

- A decision on default: opt-in guard (this patch) vs deny-by-default whenever
  `payments.enabled` is true.
- A `grok wallet` / settings surface to write `payments.guard` without hand-editing JSON.
- Real-wallet integration test (the patch's test is local signing only, no facilitator/settlement).
- `bun` lockfile update for the new dependency (`bun install`, then commit `bun.lock`), which this
  worktree did not run.
