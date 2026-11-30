# Builder codes — the one-line opt-in, and what it does and does not claim

2026-11-30. Source: `packages/x402-guard/src/index.ts` (the `builderCode` option) and Base's builder-code specification
(<https://docs.base.org/specifications/builder-codes/for-app-developers>, read 2026-11-30).

## The claim, stated narrowly

**An integrator who passes our builder code has the payments their client sends attributed to PayStage.** That is what the program is for:
credit to the software the payer used, not to a wallet we control.

We never sign, never submit and never touch a user's transaction. So the honest sentence is *not* "we have volume" — it is **"integrators who
pass our code attribute their volume to us"**, and only once a real integrator does.

## The opt-in (one line)

```ts
import { guardFetch } from "@paystage/x402-guard";

const pay = guardFetch(fetch, {
  policy,
  builderCode: "paystage", // 1–32 chars, lowercase alphanumeric and underscores
});
```

Validation is deliberate: an invalid code throws at construction rather than producing a payment with a malformed suffix, and the extension
is registered **synchronously** so the first payment cannot be built before the registration lands. If no `walletClient` is supplied the
option is inert — it never attaches to a payment we merely observed.

## Status of the two halves

| Half | State |
|---|---|
| the client-side opt-in | **shipped** — validated, tested, in the guard |
| the code registered with Base | **not done — identity gate**: a builder code is minted through an account (Base / CDP), which is the operator's to create |
| attributed volume from a client that is not our loadgen | **unknown** — needs the registration above and a real integrator |

## What would make this row closeable

1. Register the code (operator, once).
2. Publish the string and the opt-in snippet where an integrator reads it — this page, quoted in the guard's README.
3. Watch the builder dashboard for a client that is not ours. If none appears after a real integration, **that is the finding** and the row
   closes on it rather than on a badge.
