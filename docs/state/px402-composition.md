# px402 composition: guard → decide → sign

Row **#399** · 2026-12-09 · branch `lane/399-px402-seam`.

## The seam

`@prxvt/sdk@1.0.2` exposes the signing step publicly as
`makePayment(note, recipient, amount)` in `dist/PrivacySDK.d.ts` (recorded in the row's corrected
premise, 2026-12-07). Signing is therefore a separate call, not something buried inside a fetch
wrapper, so a guard can run first and refuse before that call.

The upstream thread PRXVT/sdk#4 was still `open` with a single comment (ours, 2026-12-07) when the
row was picked up on 2026-12-09. None of this proof depends on a reply: it is the done-when's second
route, a documented composition.

## Composition order

`guardFetch` already has the right shape. Its `wrap` callback is where x402-fetch signs and retries,
so it is also where px402's `makePayment` belongs. `guardFetch` invokes `wrap` **only after** a `pay`
decision; a `do_not_pay` (or a `review` refused by `onReview`) returns the original 402 challenge
without ever entering it.

```ts
const guarded = guardFetch(fetchImpl, {
  policy,
  // wrap is the seam: reached only after the guard decided `pay`.
  wrap: () => async () => {
    const receipt = await makePayment(note, recipient, amount);
    return Response.json(receipt);
  },
});
```

The runnable version in
[`tests/fixtures/px402-composition.ts`](../../packages/x402-guard/tests/fixtures/px402-composition.ts)
adds one check the snippet omits: the challenge the guard approved must name the same `payTo` and
`amount` that `makePayment` would sign. Otherwise a guard could approve payee A while the signing
call pays payee B. On mismatch the composition throws before `makePayment`.

## Proof (stubbed, not live)

`@prxvt/sdk` is **not installed** in this repo. A recording stub
([`tests/stubs/prxvt-sdk.ts`](../../packages/x402-guard/tests/stubs/prxvt-sdk.ts)) is aliased to the
`@prxvt/sdk` specifier in the package's `vitest.config.ts`; `fetchImpl` returns a synthetic 402
challenge. `node scripts/npm-check.mjs @prxvt/sdk` exited `0` (the package exists), but adding the
dependency was unnecessary for an ordering proof and would have pulled px402's runtime into ours.

Command:

```
npm test -w @paystage/x402-guard -- --run tests/px402-composition.test.ts
```

Last lines:

```
 ✓ tests/px402-composition.test.ts (3 tests) 9ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   exit code 0
```

The assertions that make it a proof, not a description:

- **`do_not_pay`:** `expect(makePayment).not.toHaveBeenCalled()` and
  `toHaveBeenCalledTimes(0)`; the response is the real 402 with
  `x-paystage-verdict: do_not_pay`.
- **`pay`:** `toHaveBeenCalledTimes(1)` and
  `toHaveBeenCalledWith("px402-composition-test", RECIPIENT, "2000")` — the same note, recipient and
  amount the caller reviewed; the response is 200 with the stub receipt.
- **mismatch:** both payees allowed so the guard says `pay`, but the challenge pays B while
  `makePayment` would sign A; `guarded(...)` rejects with `refusing px402 payment` and
  `makePayment` is never called.

The full `@paystage/x402-guard` suite also passes (11 files, 62 tests, exit 0), and
`npx tsc -p packages/x402-guard/tsconfig.json --noEmit` exits 0. No TypeScript under `apps/console`
was touched.

## What is not proven

- This is a **composition/ordering proof**, not a live px402 payment. The stub records calls; it
  does not sign, settle, or touch px402's ZK path.
- We do not have their runtime: `makePayment`'s real validation, error shapes, idempotency and
  receipt semantics are unverified here. When the maintainers reply on PRXVT/sdk#4, the same two
  tests should be re-run against the installed package.
- The proof covers refusal before the signing call. It does not claim px402 would honour the guard's
  decision if a caller invoked `makePayment` directly, bypassing the composition.
