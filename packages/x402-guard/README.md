# @paystage/x402-guard

The ten lines between *"the agent decided to pay"* and *"the money moved."*

`x402-fetch` runs the payment loop well: request, read the 402, sign, retry. What it does
not do is ask **whether that payment should happen**. This wraps it, evaluates your policy
against the actual challenge, and refuses before the wallet signs.

## The whole change

```diff
-const res = await fetch("https://api.example.com/paid");
+const res = await guarded("https://api.example.com/paid");
```

Two lines, one call site. The `policy` below is configuration you write once; the guard only
changes how the request is made.

```sh
npm install @paystage/x402-guard x402-fetch   # v1, unscoped: takes a signer (see "two packages" below)
```

> **Published with provenance.** Every version from `0.1.1` onward is built and signed by this
> repository's CI (`npm view @paystage/x402-guard dist.attestations` shows it). The one exception is
> `0.1.0`, which was published by hand on 2026-11-12 before the Trusted Publisher existed and carries
> no attestation — pin `>=0.1.1` if that matters to your policy.

```ts
import { guardFetch } from "@paystage/x402-guard";
import { privateKeyToAccount } from "viem/accounts";

const guarded = guardFetch(fetch, {
  walletClient: account,
  policy: {
    version: 1,
    max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
    allowed_pay_to: ["0x…"],
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: "0x…", network: "eip155:8453" }],
    allowed_networks: ["eip155:8453"],
    max_timeout_seconds: 300,
    unknown_payee: "deny",
  },
});

const res = await guarded("https://api.example.com/paid");
res.headers.get("x-paystage-verdict"); // "pay" | "review" | "do_not_pay"
```

## What it decides

| Situation | Result |
|---|---|
| Not a 402 | respond normally, verdict `pay`, reason `no_payment_required` |
| Policy allows | delegate to `x402-fetch`, sign and pay, verdict `pay` |
| Policy denies | return the **original 402** with verdict `do_not_pay` — nothing is signed |
| Challenge unreadable | verdict `review` — refuse rather than guess |
| Policy itself invalid | throws at construction, not at payment time |

A refusal returns the server's real challenge, not a manufactured error, so the caller can
log what was actually asked for.

## Over-cap warning (#1854)

A documented request cap is a seller's documentation, not enforcement in the price: R822 measured
`x402.orthogonal.com` quoting past documented caps on 2026-12-21 — scrapegraphai `numResults=200`
→ **$2.00** against a cap of **20**, tavily `limit=200` → **$0.20** against **100**. Crustdata's
documented cap is `limit` **1000**; R822's `limit=200` → $1.875 is below it, and a live re-read
on 2026-12-26 (limit 1000/1001/2000) all quote **$9.375**, so the cap is where that seller's
price stops while the body field can still exceed it.

`guardFetch` reads the request body it was given and, before signing, calls
`onOverCap(warnings)` if a capped field is above its cap. The same warnings ride on the verdict
record (`overCapWarnings`) and, on a paid response, on the `x-paystage-over-cap` header. They
**never change the verdict and never block** an allowed payment. `overCapWarnings` from
`@paystage/preflight` is the pure helper (and `DOCUMENTED_CAPS` the dated table with source and
date) for callers that evaluate the 402 themselves.

**The cap does not clamp the 402.** The 402 amount is the price signed: under the x402 `exact`
scheme the transfer settles at `maxAmountRequired`, so **settlement equals the quote, with no
refund in the exact scheme** (a refund would be a separate transfer the scheme does not make).
Read the warning as a buyer caution — "you are about to sign $2.00 for a request documented as
1-20 results" — not as a corrected price.

```ts
const guarded = guardFetch(fetch, {
  walletClient: account,
  policy,
  onOverCap: (warnings) => console.warn(warnings[0]?.message),
});
```

## Seller-declared categories (#1325)

The 402 challenge carries no category, and no third-party attester exists. A policy can still
name the categories it permits, using a category the **seller declares** in its manifest or
directory record:

```json
{
  "resource": "https://seller.example/api/dataset",
  "category": "data",
  "attested_by": "seller",
  "attested_at": "2026-12-15"
}
```

```ts
const guarded = guardFetch(fetch, {
  policy: {
    /* … */
    allowed_categories: ["data"],
    category_action: "deny", // or "review"
  },
  categorySource: sellerManifest, // or a directory record/array, resolved by resource.url
});
```

The guard records the category with its provenance — `x-paystage-category` and
`x-paystage-category-provenance: seller-declared; attested_by=seller; at=2026-12-15` — and the
verdict's `category` object carries the same fields. **It is a declaration, never a
verification:** the guard never labels it verified, and a payee's observed wallet facts are a
separate signal that is never used as the category of the purchase. An undeclared, unattested
or disallowed category becomes `do_not_pay` or `review` according to `category_action`
(default `deny`). `paystageClientHook` and `paystageVerifierHook` accept the same
`category`/`categorySource` options.

## VouchGuard passes are enforced here (#1319)

A `vouchguard_passes` row used to be display-only. `@paystage/x402-guard` is the enforcement
point: pass `pass` (a row/object, a resolver, or `{ get() }`) and the guard reads it **before**
anything is signed, beside the policy.

```ts
import { guardFetch, createFilePassLedger } from "@paystage/x402-guard";

const guarded = guardFetch(fetch, {
  policy,
  pass: () => loadPass(passId),               // read at payment time, not at construction
  ledger: createFilePassLedger("/var/lib/paystage/pass-ledger.jsonl"),
  walletClient: account,
});
```

What the pass adds:

- `c_tx` — `max_per_call_usdc`, compared in exact atomic units (BigInt).
- `c_cum` — `max_per_day_usdc` over the fixed UTC day and optional `max_total_usdc` for a
  never-renewing lifetime cap. The ledger appends one line per attempt; a fresh process over the
  same file still sees the spend, so a restart cannot manufacture a new budget (`c_cum-03`).
- `M` — `payees[]`.
- `W` — `expires_at`, and **W-03**: a 402 whose `maxTimeoutSeconds` would let a kept authorization
  settle after `expires_at` is refused before it is signed.
- A revoked pass, an unreadable pass, an unreadable ledger or a failed ledger write all fail
  closed (`pass.revoked`, `pass.malformed`, `pass.ledger_unavailable`).

A pass is an additional restriction, not a replacement for the policy: a payment is allowed only
when both agree. The full spec and DDL are in `docs/specs/vouchguard-passes.md`.

## Requirement-relative, not policy-relative

A policy answers a **weaker** question than the one that matters at signing time. "Is this payee
on my allow-list, and is this amount under my cap?" can be true of a signature that does not agree
with the requirement being asked for at all: a different allow-listed payee, a settlement proxy the
challenge never named, an amount under the cap but not the quoted price. Agreeing with a weaker
requirement is not agreeing with the requirement.

So `evaluateBeforeCreation` compares the facts a signature commits to — `witness.to`, `spender`,
`permitted.amount` on the Permit2 path; `to`/`value` on EIP-3009 — against the requirement the
challenge names, and refuses with the field in the reason (`paystage_requirement_mismatch:
witness.to …`) rather than a bare "invalid signature". The cryptography may be perfect; the
authority is still wrong. Three fixtures pin this in `tests/requirement-relative.test.ts`: each
signature is valid per `viem`'s `verifyTypedData` and agrees with a weaker requirement, and each is
refused.

## Payout-proof identity check (opt-in, free mode)

A 402 names a `payTo` address; the policy can allow that address, but nothing in the challenge says the address belongs to the seller. Set `trustGuard` to add that check through [`x402-trust-guard`](https://www.npmjs.com/package/x402-trust-guard) in **free mode** — its `trustGuardHook`, which reads the seller's signed `_x402-payto` DNS proof and public seller file without an API key or a paid check:

```ts
const guarded = guardFetch(fetch, {
  policy,
  trustGuard: true, // or an options object, e.g. { board, doh, fetch, cacheSeconds }
});

const res = await guarded("https://api.example.com/paid");
```

**The refusal.** If the seller has an `_x402-payto` proof in the quote's chain family and that proof does not list `payTo`, the 402 is refused before policy evaluation and before anything is signed:

```
status: 402
x-paystage-verdict: do_not_pay
x-paystage-reason-codes: payout proof mismatch: _x402-payto DNS proof for api.example.com does not cover payTo 0x… (dns_outcome=mismatch, dns_signature=valid, dns_issued=2026-12-01)
```

A proof that lists `payTo` passes (`dns_outcome=verified`). Nothing in the upstream DNS check blocks on a missing record or an unreachable resolver by itself: only `mismatch` is treated as a payout-proof mismatch. The rest of the upstream free-mode guard still applies (the board's public seller file can return `avoid`, and `onCaution` / `onUnknown` / `onError` are passed through as documented by that package).

**Off by default, and no network on the default path.** `guardFetch(fetch, { policy })` performs no DNS lookup and no board request; only the local policy is evaluated. The check runs only when `trustGuard` is set. The option object accepts the upstream free-mode options (`board`, `doh`, `fetch`, `cacheSeconds`, `onCaution`, `onUnknown`, `onError`, `onNewPayout`, `onResult`, `manifests`, …). `mode`, `dnsProofs` and `onProofMismatch` are fixed to `"free"`, `true` and `"block"`, because those are what the guarantee rests on.

The same option is available on the `@x402/core` client hook; its context must carry `paymentRequired.resource.url`, and it refuses when it cannot name the resource rather than skipping the check:

```ts
client.onBeforePaymentCreation(paystageClientHook({ policy, trustGuard: true }));
```

## Why not just `maxValue`

`maxValue` in `x402-fetch` is one number. A spend policy is not one number: it is who may
be paid, in which asset, on which network, for how long, and what to do when the payee is
unknown. The interesting failures are the ones a single ceiling cannot express —
the right amount sent to the wrong address is still a drained wallet.

## Honest limits

- It evaluates **before** signing, using the 402 challenge. It cannot see what the server
  does after settlement.
- The receipt is a verdict header (`x-paystage-verdict`, `x-paystage-reason-codes`). It is
  not yet a signed, independently verifiable receipt — that is what
  [`@paystage/mcp`](https://www.npmjs.com/package/@paystage/mcp?channel=npm) `paystage-verify` and the
  hosted API produce.
- No evaluation has been run against a live adversary. See `docs/why-preflight.md` in the
  repository.

## Related

- [`@paystage/preflight`](https://www.npmjs.com/package/@paystage/preflight?channel=npm) — the evaluator
- [`@paystage/policy`](https://www.npmjs.com/package/@paystage/policy?channel=npm) — the policy schema
- [`@paystage/mcp`](https://www.npmjs.com/package/@paystage/mcp?channel=npm) — the same gate as an MCP server

## The seller's side: refuse before verification

`guardFetch` protects an agent that pays. `paystageVerifierHook` protects a seller that is about to be
paid — it plugs into the hooks `@x402/core` runs before verification, so a payment that violates your
policy is aborted before the facilitator is asked to verify or settle it.

```ts
import { x402ResourceServer } from "@x402/core/server";
import { paystageVerifierHook } from "@paystage/x402-guard";

const server = new x402ResourceServer(facilitator)
  .registerExtension(paystageVerifierHook({ policy }));
```

It cannot be bypassed by a caller who forgot to use our client, which is the failure mode a
client-side guard always has.

**It fails closed.** If policy evaluation throws, the payment is aborted with
`paystage_evaluation_failed`. A hook that failed open would look like protection and behave like
consent — there is a test for exactly that.

## On the SDK directly: one hook

## Two packages, similar names

`x402-fetch` (unscoped, 1.x) takes a **signer** and is what `guardFetch` wraps. `@x402/fetch` (scoped, 2.x) takes an
**`x402Client`** and is the line this project itself uses elsewhere. They are not interchangeable: passing a v2 client
to `walletClient` raises a named error rather than failing inside the peer with `createPaymentPayload is not a
function`. On v2, register the hook below instead — the policy, verdicts and reason codes are identical.

`guardFetch` covers anyone paying through `x402-fetch`. If you drive `@x402/core` yourself, core exposes
`onBeforePaymentCreation` — which runs before a payment payload exists and can abort with a reason:

```ts
import { x402Client } from "@x402/core/client";
import { paystageClientHook } from "@paystage/x402-guard";

const client = x402Client.fromConfig({ schemes: [/* … */] });
client.onBeforePaymentCreation(paystageClientHook({ policy }));
```

Same policy, same verdicts, same reason codes as every other surface. A refusal aborts payload creation, so
nothing is signed and the reason travels with it.

## The signer boundary: `@paystage/x402-guard/signer`

The hooks above decide whether a payment **should** be built. They cannot stop an agent that skips
the call and signs. This subpath wraps the account's `signTypedData` — the last step every EIP-3009
x402 payment passes through — and produces no signature unless a **verified PayStage receipt** covers
the exact payment terms being signed.

```ts
import { createSignerGuard } from "@paystage/x402-guard/signer";

const signer = createSignerGuard(account, {
  gate: async ({ payment, digest }) => {
    // Your gate: return the signed PayStage receipt bound to `digest`.
    return { receipt: await fetchVerdict(payment, digest) };
  },
});
// Pass `signer` to @x402/evm, never the raw account.
```

The gate returns a signed receipt whose **`payment_digest`** (inside the signed payload) equals the
`digest` it was given; `request_sha256` keeps its usual meaning. The adapter verifies the receipt's
ES256 signature, that digest, its `payment` block and its expiry before it calls the account.

It refuses for three reasons, as a thrown `SignerRefusedError` with a stable `code`:

| `code` | When | What the message carries |
|---|---|---|
| `do_not_pay` | the verified receipt says `do_not_pay` | the gate's rule (`rule`), not just "refused" |
| `gate_unreachable` | timeout, 5xx, malformed body | why; and that an unreachable gate is not an approval |
| `digest_mismatch` | the receipt's signed `payment_digest` differs from the digest of the terms about to be signed | both digests |

The digest is the **payment-terms digest**, not `hashTypedData(...)`: over EIP-3009, the typed data's
`nonce`, `from`, `validAfter` and `validBefore` do not exist in a 402 challenge, so a gate cannot know
them before the client signs. Both the receipt builder and this adapter call
`paymentTermsDigest` from `@paystage/preflight`, which hashes `{scheme, network, asset, amount,
payee}` with a domain separator. A verdict issued for a 0.05 USDC authorization therefore cannot be
replayed against a 5.00 one — the amount changes the digest and the adapter refuses before calling
the signer. A `review` verdict is refused by default (`onReview: "pay"` opts into a pre-arranged
step-up).

`paymentDigest()` (the exact EIP-712 digest) is still exported as a diagnostic, but it is not the
value the receipt carries. The terms digest binds price, payee, asset, network and scheme; it does
**not** bind the nonce, payer or validity window, and it does not prove a payment settled.

**Fail-closed is deliberate here, and it is the opposite of the telemetry rule.** A missing telemetry
*label* is not a missing *verdict*, so a failed POST is swallowed. Here the gate supplies the verdict
itself; with no receipt there is no approval, and "unknown" must never be read as "pay".

**What it does not prove.** It binds **one account object** through **this wrapper**. An agent that
holds the same key and calls the unwrapped `signTypedData` is unaffected — that is the adoption
number the backlog row is about, not something a library can enforce for a signer it was not given.
`viem` is an optional peer for this subpath only; the base guard does not import it.

## Any facilitator, unchanged

The verifier hook attaches to the **resource server**, not to the facilitator — so it composes with
whatever facilitator you already run: CDP, PayAI (`@payai/facilitator`), a self-hosted one, or none.
Those packages are configuration (a URL and auth headers); there is nothing in them to wrap, which is
why this is a hook rather than a per-facilitator package.

```ts
const server = new x402ResourceServer(createFacilitatorConfig(PAYAI_URL))
  .registerExtension(paystageVerifierHook({ policy }));
```

A refused payment aborts in `beforeVerify`, so the facilitator is never asked to verify or settle it.
That ordering is the point, and there is a test asserting the facilitator's methods are never called.

## Keep the verdict

A refusal that leaves no trace is a refusal nobody can debug. Two opt-in seams:

```ts
guardFetch(fetch, {
  policy,
  onVerdict: (v) => log.info(v),                       // your logger
  telemetryUrl: "https://api.paystage.xyz/v1/guard-verdict", // or the hosted collector
})
```

The record is `{ verdict, reasonCodes, payTo, at, ceilingAtomic, settledAtomic, deltaAtomic }` —
**no wallet address, no signature, no request body.** `ceilingAtomic` is the signed maximum in atomic
units. `settledAtomic` is decoded from the final response's `PAYMENT-RESPONSE`; if the header is absent,
unreadable or carries no amount it is `null`, never `0` and never the ceiling. `deltaAtomic` is
`ceilingAtomic - settledAtomic` only when both are known; otherwise it is `null`. `formatSettlementLine`
renders one line with both numbers, e.g. `ceiling 10,000 atomic, settled 1,000 atomic — respected,
9,000 under` (unknown settlement prints `settled: unknown`).

Telemetry is fire-and-forget and never on the payment path: a failed POST cannot fail the call,
and a throwing logger cannot change whether a payment is allowed.

## Circle's batched client

`@circle-fin/x402-batching` exposes the same `onBeforePaymentCreation` hook `@x402/core` does, so this is a registration and
not an adapter — its context (`{ paymentRequired, selectedRequirements }` with `{ scheme, network, asset, amount, payTo,
maxTimeoutSeconds }`) is the shape this package already reads:

```ts
import { GatewayClient } from "@circle-fin/x402-batching/client";
import { paystageClientHook } from "@paystage/x402-guard";

const client = new GatewayClient({ /* … */ });
client.onBeforePaymentCreation(paystageClientHook({ policy }));
```

The hook runs before the payment payload exists, so a refusal aborts the batch before anything is signed. Verified against
`@circle-fin/x402-batching@4.0.0` type definitions in `tests/circle-batching.test.ts` — if their context shape changes, that
test fails here instead of in someone's signing loop.

## `onReview` no longer authorises a review — a step-up does (#1032)

A `review` is a question, not a mild yes. `onReview` is retained for source compatibility, but **a blanket `onReview: "pay"` does not let a review through**:
a caller who omitted a real decision has not chosen to pay, and a review with no `stepUp` has no answer a headless caller can give without a human. That path
refuses with `stepup_absent`.

When the review came from a policy `step_up` threshold, the evaluator returns `stepUp` (trigger, threshold, the non-interactive `answers`, human fallback) and
`packet` (amount, payee, rule). The guard carries both into `GuardVerdict` and matches them against pre-authorised instruments:

```ts
const guarded = guardFetch(fetch, {
  policy,
  stepUpInstruments: [{
    id: "mandate-1",
    answer: "pre_signed_allowance",
    payee: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
    amountAtomic: "600000",
    asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    expiresAt: "2026-12-31T00:00:00.000Z",
  }],
});
```

A valid instrument **proceeds** and the verdict records `stepUpAnswer: { answer, instrumentId }`, plus the `x-paystage-step-up-answer` header. No instrument,
an expired one, or one scoped to a different payee, amount or asset is a **refusal** with a named reason (`stepup_not_authorised`, `stepup_instrument_expired`,
`stepup_instrument_payee_mismatch`, `stepup_instrument_amount_mismatch`, …). The refusal text prints the packet and the exact `stepUpInstruments` shape that
would authorise the payment — an unknown instrument is never an allow. The same fields flow through `paystageClientHook` and `@paystage/x402-guarded-client`.

### A `pre_signed_allowance` carried as a signed mandate (#1041)

A plain instrument is data the caller asserts. For `pre_signed_allowance` the guard also accepts a **signed mandate** (`@paystage/mandate`) and verifies it itself: the ES256 signature against the published key(s) for its `kid`, the revocation statements you supply, and `expires_at`. Only a verified mandate is scoped, and the payee allow-list and `per_payment` cap are read from the signed object, never from a field beside it.

```ts
stepUpInstruments: [{
  id: "mandate-1",
  answer: "pre_signed_allowance",
  mandate,                       // the signed envelope
  keys: [publishedJwk],           // or jwk: one pinned key
  revocations: [revocation],     // optional; omit and the verdict says revocation: "unverified"
}]
```

The verdict's `stepUpAnswer` records `mandateSerial`, `unchecked: ["scope.window_amount"]` (the window is defined over settled history the client guard does not hold) and `revocation: "checked" | "unverified"`. An expired, revoked, unsigned, tampered or out-of-scope mandate refuses with the failing field named (`stepup_mandate_expired`, `stepup_mandate_revoked`, `stepup_mandate_unsigned`, `stepup_mandate_invalid`, `stepup_mandate_payee_mismatch`, `stepup_mandate_per_payment_exceeded`, …). Revocation statements come from the issuer (or any channel it published them on); v1 does not fetch a list.

`tests/onreview-default.test.ts` still pins the legacy option value so it changes deliberately rather than by drift; the behaviour that matters is now pinned by
`tests/step-up.test.ts`.
