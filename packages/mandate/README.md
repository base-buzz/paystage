# `@paystage/mandate`

A signed, scoped, revocable authority a seller can verify **before serving**.

A mandate is one identity (the *principal*) granting another (the *agent*) permission to pay a
seller under stated limits. It is not a receipt: a receipt records what was decided, while a
mandate records what the agent is allowed to do next. Both use the same ES256 signing scheme and
the same published key set as receipts, so a seller needs one key set, not two.

## Install

```bash
npm install @paystage/mandate
```

## Usage

```ts
import { issue, revoke, verify, evaluateMandate } from "@paystage/mandate";

const mandate = await issue(
  {
    principal: "Northwind Ltd",
    agent: "shopping-agent-7",
    scope: {
      per_payment: "2.00",
      window_amount: "20.00",
      window_seconds: 86400,
      allowed_payees: ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],
      allowed_networks: ["eip155:8453"],
    },
    expires_at: "2026-12-01T00:00:00.000Z",
  },
  { signingKeyPkcs8B64: process.env.RECEIPT_SIGNING_KEY_PKCS8 },
);

// Offline: the mandate plus the published receipt JWKS. Never throws.
const result = await verify(mandate, { keys: publishedJwks.keys, revocations });
if (!result.ok) {
  // result.status: unsigned | malformed | unknown-kid | tampered | revoked | expired
}

// Scope evaluation, after verify() has passed.
const verdict = evaluateMandate({
  mandate,
  payment: { amount: "1500000", payee: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", decimals: 6, symbol: "USDC" },
  history: [],
});
if (!verdict.ok) {
  // verdict.rule: per-payment | window | payee | expiry | revoked | malformed
}

// Revocation is a separate signed statement naming the serial; the mandate itself is immutable.
const statement = await revoke(mandate.serial, {
  signingKeyPkcs8B64: process.env.RECEIPT_SIGNING_KEY_PKCS8,
  reason: "lost device",
});
```

Amounts in `scope` are decimal strings in whole units of the payment asset (`"2.00"` = 2.00 USDC),
not atomic units. `scope.allowed_payees` is optional; omitted means any payee.
`scope.allowed_networks` is an optional list of CAIP-2 ids; when it is absent or empty a surface
prints no network line, and a non-empty list prints only the labels in `networkLine()`
(`networkLabel()` / `NETWORK_LABELS` are exported from the same package).

## What it does and does not prove

- `verify()` checks the signature against the key set, the expiry against your clock, and any
  revocation statements you supply. An unverifiable mandate is never reported as valid.
- `evaluateMandate()` is synchronous and pure scope evaluation; it does not verify the signature.
  Call `verify()` first.
- `principal` and `agent` are self-asserted labels, and v1 has no asset field: the seller supplies
  the asset decimals and must separately confirm the asset it expects. `scope.allowed_networks` can
  narrow the chains the authority covers, but it is not a settlement record.
- No filesystem, network, shell, or telemetry access. Offline verification only.

Full specification: [`docs/specs/mandate.md`](../../docs/specs/mandate.md).

## Links

- Website: <https://paystage.xyz?channel=npm>
- Source: <https://github.com/base-buzz/paystage?channel=github>
- License: MIT
