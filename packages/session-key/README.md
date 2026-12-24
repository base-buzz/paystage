# `@paystage/session-key`

The policy an ERC-4337 session key carries, the refusal rules an on-chain validator must enforce,
and the mapping from a PayStage mandate.

A session key is the second key on an ERC-4337 smart account: the account is owned by a passkey,
and the session key is a narrower credential the agent may use. This package is the specification
made executable — it does **not** deploy an account, hold a passkey or sign a user operation. A
pass here proves the rule; only the deployed validator module can make an out-of-policy payment
impossible.

## Install

```bash
npm install @paystage/session-key
```

## Usage

```ts
import { sessionKeyFromMandate, sessionKeyDigest, validateSessionKeySpend } from "@paystage/session-key";

const policy = sessionKeyFromMandate(mandate, {
  account: "0xAFF8896610309d78AFcfbC94530A1Bd9225Ff2ff",
  key: { type: "p256", public_key: "0x…" },
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  network: "eip155:8453",
});

// The digest the account owner's passkey signs at issuance.
const digest = sessionKeyDigest(policy);

const result = validateSessionKeySpend({
  policy,
  spend: {
    amount: "1500000", // atomic units, 1.50 USDC at 6 decimals
    payee: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    network: "eip155:8453",
    decimals: 6,
    symbol: "USDC",
  },
  history: [],
});

if (!result.ok) {
  // result.rule: malformed | network | expiry | asset | payee | per-purchase | per-24h
}
```

Amounts in the policy are decimal strings in whole units of `asset`; amounts in `spend` and
`history` are atomic units. The checks run malformed → network → expiry → asset → payee → caps.

## Fail-closed rules

- An empty `payees` list denies every payee — it never means "any payee".
- A mandate window other than 86,400 seconds is refused by `sessionKeyFromMandate()` rather than
  rescaled; an omitted mandate allow-list maps to `[]`.
- Unreadable amounts or history fail closed as `malformed`.
- No chain, network, or key material is touched: the validator is synchronous and pure.

Full design and the account deployment blockers:
[`docs/specs/session-key-account.md`](../../docs/specs/session-key-account.md).

## Links

- Website: <https://paystage.xyz?channel=npm>
- Source: <https://github.com/base-buzz/paystage?channel=github>
- License: MIT
