# The P-256 verifier this module depends on

`SessionKeyValidator` verifies the agent's signature over the userOp hash before it records spend. The
agent's signer is a P-256 key (a WebAuthn passkey is P-256 plus a credential id). Two ways to do that
on-chain:

1. **RIP-7212 `P256VERIFY`**, a precompile at `0x0000000000000000000000000000000000000100`. Input is
   160 bytes — `hash ‖ r ‖ s ‖ x ‖ y` — it returns a 32-byte word `1` when the signature is valid, and
   empty data when it is not. Cost is fixed at 3,450 gas.
2. **A deployed verifier contract** plugged into `SessionKeyValidator` at construction
   (`IP256Verifier`). It exists for chains without the precompile. Its gas is set by that contract;
   we have not measured one in this container, so no per-payment floor is claimed for it here. It is
   not used on Base Sepolia.

## Does it exist on Base Sepolia? Yes — verified, not assumed

`scripts/p256-base-sepolia.mjs` generates a P-256 key in-process, signs a fixed message with it, and
asks the live chain. The committed result is `p256-probe.json`:

| | |
|---|---|
| read at | `2026-11-30T13:44:12Z` |
| RPC / chain | `https://sepolia.base.org`, chain id `84532` |
| block | `65621918` |
| known-good signature | returned `0x…01` |
| corrupted `s` | returned `0x` (empty, i.e. invalid) |
| `eth_getCode(0x100)` | `0x` |

The code check is deliberately in the table to show why it cannot answer the question: every
precompile is codeless, so `0x` is what an absent verifier would show too. The answer comes from the
positive/negative signature pair, not from code presence. The same vector was re-confirmed by
`eth_call` at a later block while writing this note.

The test in `test/P256BaseSepolia.t.sol` asserts both halves on a Base Sepolia fork:

```
forge test --fork-url https://sepolia.base.org --match-contract P256BaseSepolia -vv
```

It passes (2 tests). It is skipped in the default local run because CI has no node, and skipped
unless the EVM is already forked, because **Foundry 1.10.1's `vm.createSelectFork` does not load the
OP-stack precompile table** — a fork created by the cheatcode answered this same call with empty data
while the live chain answered `1`. That is a tooling limitation, not a chain finding; use
`--fork-url`, and treat the RPC probe script as the check that does not depend on the toolchain.

## What the module does when the verifier is absent

`p256Verifier == address(0)` selects the precompile. An absent precompile is a call to an address with
no code: it succeeds with empty returndata. The module requires `output.length == 32` and the word to
be `1`, so absent means **every P-256 op refuses** (`SIG_VALIDATION_FAILED`), never passes. This is
pinned by `test_p256_with_no_verifier_fails_closed` on the local EVM, which has no OP precompile.

Re-run the probe whenever Base Sepolia upgrades; do not carry this finding forward as an assumption:

```
node packages/session-key-contract/scripts/p256-base-sepolia.mjs
```
