# The seller replay rule

**EIP-3009 makes double settlement impossible, not double execution.** A given signed authorisation
cannot transfer twice, but your handler can still run twice. An x402 seller that accepts a replayed
`PAYMENT-SIGNATURE` must therefore:

1. **require settlement before the side effect**;
2. **bind the resource** to the payment; and
3. **use durable signature idempotency**.

Those three requirements are the rule. The rest of this page says what each one means and why the
protocol does not give them to you.

## Why the nonce is not enough

EIP-3009's `transferWithAuthorization` records `(from, nonce)` on the token contract and refuses a
second transfer with the same nonce. The reference implementation is explicit:

> `require(!_authorizationStates[from][nonce], "EIP3009: authorization is used");`
> — EIP-3009 reference implementation, read 2026-12-17

That guarantee lives at settlement. It says nothing about how many times your HTTP handler ran, or
whether the first request had already executed a side effect before the second settlement was refused.

x402 v2's default `authorization` flow is **verify → resource → settle → respond**:

> This cycle describes the default `authorization` payment flow, in which the payment is verified
> before the resource executes and settled afterward.
> — x402 specification v2, §2, re-read 2026-12-26

`/verify` is read-only and must not commit payment state. So two requests carrying the same signature
can both pass verify, both execute the handler, and only then does the second settle fail. On one
process an in-memory replay map hides that; after a restart, on another instance, or under a
concurrent retry, it does not. The buyer paid once, and your side effect happened twice.

## 1 · Require settlement before the side effect

A side-effectful paid route should use x402 v2's `upfront` flow: `accepts[].extra.paymentFlow =
"upfront"`, whose ordering is **settle → resource → respond**. Settlement then becomes the
cross-instance gate: a replay presented to another instance is refused by the token's used-nonce check
before the handler can run.

- **Offer only the flow the route needs.** When a resource offers both `authorization` and
  `upfront` for the same request, clients SHOULD prefer `authorization`, which puts settlement back
  after the side effect.
- **Validate before settling.** A signed request that would be rejected (malformed JSON, wrong
  method, unknown resource, bad field) must be refused before the facilitator is asked to settle,
  so a rejected request is not charged. Unpaid requests still get the 402 challenge first.
- **Do not let anything execute before settlement succeeds.** A quota check, a receipt write or an
  external call that happens before settlement is an execution path a replay can reach.

## 2 · Bind the resource

A signature proves who authorised the payment terms. It does not say which request the payment was
for. The idempotency record must bind the payment to the resource:

- store the **canonical request fingerprint** beside the signature record: method, path, query, and
  a hash of the canonical body (plus any application-level order or operation id);
- **same signature + same fingerprint** returns the recorded response byte-for-byte, with no second
  execution and no second settlement;
- **same signature + different fingerprint** returns **409 Conflict** — never the first response and
  never a second execution;
- a client-supplied `payment-identifier` is optional (the extension's `required` default is `false`)
  and must be bound to a request fingerprint as well. Use it if you offer it, but do not use it
  *instead of* the signature and resource binding: a client can omit it, rotate it, or reuse the same
  signature under a new id.

## 3 · Use durable signature idempotency

Memory is not a durability boundary. An isolate restarts, a second instance has its own map, and two
concurrent requests can both see "not seen yet".

- **Key the record on `sha256(PAYMENT-SIGNATURE)`** (or the EIP-3009 authorization digest). Never log
  the raw header; log a short hash prefix if you log at all.
- **Store it in a shared, durable place** — a database row with a unique constraint, or a KV/queue
  with an atomic conditional put — so every instance sees the same record and a restart does not
  forget.
- **Reserve atomically before execution.** One request wins the reservation; a concurrent duplicate
  waits for or reads the recorded outcome instead of executing alongside it.
- **Record the states across settlement, not only the finished outcome.** Settlement succeeds, then
  the process can crash before the handler result is stored. The nonce is now consumed, so a retry
  cannot settle again — and without a recorded state it may either strand the paid request or re-run
  the side effect. Keep explicit `reserved` → `settled` → `completed`/`failed` states with the
  settlement transaction; a duplicate while in flight waits or gets a retryable response, and a
  recovery path reads the recorded settlement and replays the outcome instead of settling or
  executing again. Make the side effect itself idempotent under the same signature and resource.
- **Keep the TTL at least as long as the signature can settle.** An entry that expires while the
  authorisation is still valid reopens the replay window. PayStage's hosted gate uses a 24-hour TTL
  for this reason (`SECURITY.md`).
- **Fail closed.** If the store cannot be read before settlement, or cannot be written after
  settlement, refuse the signed request rather than falling through to a possible second execution.

## What the rule does not claim

- It does not make EIP-3009 stop a signature being *resent*; it only stops a second *settlement*.
- It does not stop two different valid authorisations paying twice — that is a second payment, and
  the buyer's retry policy is where it belongs.
- It does not replace normal request validation, authentication, or idempotent downstream writes. If
  a side effect can be retried after a settlement, make the side effect idempotent under the same
  signature and resource too.
- It does not make a crashed post-settlement request disappear. The durable states and a recovery
  path are part of the rule: the buyer paid, so the seller still owes one outcome for that
  signature.
- It does not promise that a seller who breaks the rule is unsafe to pay; it says their replay
  protection is incomplete. A buyer should not rely on a seller's replay handling for anything except
  not being charged twice for one signature.

## Sources

- EIP-3009, "Transfer With Authorization" — <https://eips.ethereum.org/EIPS/eip-3009> (read
  2026-12-17).
- x402 Foundation, "X402 Protocol Specification", version 2, §6.1 "Asset Transfer Methods and Payment
  Flow Models" and §7.1 `/verify` —
  <https://raw.githubusercontent.com/x402-foundation/x402/main/specs/x402-specification-v2.md> (read
  2026-12-17).
- x402 `payment-identifier` extension —
  <https://raw.githubusercontent.com/x402-foundation/x402/main/specs/extensions/payment_identifier.md>
  (read 2026-12-17).
