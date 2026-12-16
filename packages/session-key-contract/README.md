# @paystage/session-key-contract — the enforcing copy

The on-chain half of the session key (#560). `packages/session-key` holds the policy, the refusal
rules, the digest and the mandate mapping, and applies them to a *described* spend. This package holds
the module an ERC-4337 account calls from `validateUserOp`, where the same rules decide whether the
payment can exist at all. Until this module is deployed and the account trusts it, the policy is
certified off-chain and enforced nowhere.

**Status: source and tests, no deployment.** No account, no bundler, no gas and no audit — the four
blockers in `docs/specs/session-key-account.md` §5 are unchanged. A green suite here proves the rule
and the module's own behaviour; it does not prove enforcement on a chain.

## The three refusals, named the same as the TypeScript

| Row's name | TypeScript rule | What the contract checks |
|---|---|---|
| **over-cap** | `per-purchase` | `amount > per_purchase` (inclusive cap) |
| | `per-24h` | `settled-in-window + amount > per_24h` |
| **payee not on the list** | `payee` | decoded recipient not in `payees[]`; an empty list denies everyone |
| **expired key** | `expiry` | `block.timestamp > expiry` (the expiry instant itself still passes) |
| network binding | `network` | `block.chainid != policy.chainId` |
| asset binding | `asset` | call's token address != `asset` |
| unreadable call | `malformed` | unknown selector, `approve`, `transferFrom`, any non-`transfer` shape |
| unreadable policy | `malformed` | unsupported `v`, zero account, bad key |

The enum cannot spell `per-purchase`; `SessionKeyRules.ruleName()` returns the exact strings the
TypeScript emits, and `test_rule_names_are_the_typescript_strings` pins them, so the two copies are
diffed by grep rather than by prose.

## Fields

The signed policy is the eight-field `SessionKeyPolicy` from `packages/session-key/src/types.ts`:
`v`, `account`, `key`, `per_purchase`, `per_24h`, `payees[]`, `expiry`, `network`, `asset`.

The account converts once at install: decimal-string amounts to atomic `uint256`, ISO expiry to a
`uint64` unix second, CAIP-2 `network` to a `uint256` chain id, P-256 public key to `(x, y)`. The
module stores the policy keyed by `policyHash`, the digest the owner signed. That digest is computed
off-chain (`sessionKeyDigest()`) and is opaque to the module; the account is the only installer and is
responsible for having verified the owner's signature over it — the same trust boundary as any
account module.

The rolling 24h ring is keyed by **asset plus agent signer**, not by `policyHash` (#1180): two
mandates installed for the same account/asset/agent share one `per_24h` ceiling, and revoking or
replacing one does not reset the day.

The seven shared rules do not diverge. What changes is representation: `network` arrives as a chain
id, the 24h window is evaluated in whole seconds, and `eoa`/`p256` are a `keyType` instead of a union.
The account's conversion is the only place rounding could enter; it must convert exactly, and the
tests use exact atomic values.

## Files

- `src/SessionKeyTypes.sol` — the policy, spend, history and call types.
- `src/SessionKeyRules.sol` — pure decode + evaluate: the three refusals and the bindings.
- `src/SessionKeyValidator.sol` — the account-owned module: install, revoke, `check`,
  `validateUserOp`, the bounded rolling ring, P-256/EOA signature checks.
- `src/interfaces/IP256Verifier.sol` — the fallback verifier interface.
- `test/SessionKeyRules.t.sol` — mirrors the TypeScript cases that decide the rule.
- `test/SessionKeyValidator.t.sol` — the module end to end: refusals, signature, recording, ring.
- `test/P256BaseSepolia.t.sol` — the precompile and the module's P-256 path on a live fork.
- `scripts/p256-base-sepolia.mjs` + `p256-probe.json` — the dated verifier probe.
- `P256-VERIFIER.md` — which verifier, and whether it exists on Base Sepolia.

## Run

```
cd packages/session-key-contract
forge test                                                       # deterministic, no network
forge test --fork-url https://sepolia.base.org --match-contract P256BaseSepolia
node scripts/p256-base-sepolia.mjs                               # the verifier probe
```

No npm package: the directory has no `package.json`, so it is outside the npm workspace and cannot
change the root install. Foundry is the only toolchain it needs.

## The P-256 question

The module depends on **RIP-7212 `P256VERIFY`** at `0x…0100`, with a deployed `IP256Verifier` as the
fallback. On Base Sepolia the precompile is **present**: a known-good signature returned `1` and a
corrupted `s` returned empty at block `65621918` on 2026-11-30 (`p256-probe.json`). The only caveat is
a tooling one — Foundry 1.10.1's `vm.createSelectFork` does not expose the OP precompile table, so the
fork test must use `--fork-url`. Details in [P256-VERIFIER.md](P256-VERIFIER.md).
