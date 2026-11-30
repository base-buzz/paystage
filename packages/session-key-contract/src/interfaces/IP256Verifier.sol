// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * A P-256 verifier contract, for chains where the RIP-7212 `P256VERIFY` precompile is absent.
 *
 * The session-key module prefers the precompile at `0x…0100`, which costs a fixed 3,450 gas and needs
 * no deployment. When `SessionKeyValidator.p256Verifier()` is a non-zero address, the module calls this
 * interface instead. On Base Sepolia the precompile is present (probe dated 2026-11-30 in
 * `p256-probe.json`), so the deployed fallback is not used there; it exists because precompile
 * availability is a property of the chain, not of the policy, and the module must fail closed rather
 * than assume.
 *
 * A deployed verifier is a contract call whose cost is set by that contract. We have not measured one
 * in this container, so it is named as the fallback and no per-payment gas figure is claimed for it.
 */
interface IP256Verifier {
    /// `true` iff `(r,s)` is a valid P-256 signature over `digest` by the key `(x,y)`.
    function verify(bytes32 digest, bytes32 r, bytes32 s, bytes32 x, bytes32 y) external view returns (bool);
}
