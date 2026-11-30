# @paystage/session-key-contract — design note

The on-chain half of the session key (#560). `packages/session-key` holds the policy, the refusal
rules, the digest and the mandate mapping, and applies them to a *described* spend. This package
holds the module an ERC-4337 account calls from `validateUserOp`, where the same rules decide
whether the payment can exist at all. Until this module is deployed and the account trusts it, the
policy is certified off-chain and enforced nowhere.

## The three refusals

The contract mirrors the three rules the TypeScript validator is tested on, and adds the two binding
checks that make a cap mean anything:

| Rule | Contract check | TypeScript rule |
|---|---|---|
| **over-cap** | `amount > per_purchase`, and `spent + amount > per_24h` (settled spend plus this call) | `per-purchase`, `per-24h` |
| **payee not on the list** | decoded recipient is not in `payees[]`; an empty list refuses every payee | `payee` |
| **expired key** | `block.timestamp > expiry` | `expiry` |
| network mismatch | `block.chainid` against the policy's CAIP-2 id | `network` |
| asset mismatch | the call's token address against `asset` | `asset` |

Anything the module cannot decode — `approve`, `transferFrom`, swaps, multicall, an unknown
selector — is refused. A validator that cannot see the recipient cannot enforce a payee list, so
the honest boundary is fail-closed.

## Fields

The signed policy (`SessionKeyPolicy` in `packages/session-key/src/types.ts`) has eight fields:
`v`, `account`, `key`, `per_purchase`, `per_24h`, `payees[]`, `expiry`, `network`, `asset`.
The contract stores the ones it enforces (`account`, `key`, `per_purchase`, `per_24h`, `payees`,
`expiry`, `network`, `asset`) keyed by the policy digest, so a policy edited after issuance no
longer verifies.

## The P-256 question

The agent's signer is a P-256 key (a passkey is P-256 plus a credential id). Verifying P-256
on-chain needs either **RIP-7212** (the `P256VERIFY` precompile) or a deployed Solidity/Rust
verifier. Whether the precompile exists on Base Sepolia is the open question this package must
answer before the signature check can be called real; the rest of the validator does not depend on
it. See `docs/session-key-validator.md` for the finding.
