// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SessionKeyTypes} from "../src/SessionKeyTypes.sol";
import {SessionKeyValidator} from "../src/SessionKeyValidator.sol";
import {IP256Verifier} from "../src/interfaces/IP256Verifier.sol";
import {Asrt, vm} from "./utils/Vm.sol";

/**
 * The P-256 question, answered against the chain rather than a local EVM.
 *
 * The vector is the one captured by `scripts/p256-base-sepolia.mjs` on 2026-11-30 (see
 * `p256-probe.json`): a P-256 signature over `sha256("paystage session-key-contract #560 P-256 probe")`.
 * The test is skipped unless the EVM is already forked to Base Sepolia, because a fork test needs a
 * node and CI does not carry one. The fork must be the global one (`--fork-url`): a fork created by the
 * `vm.createSelectFork` cheatcode in Foundry 1.10.1 does not pick up the OP-stack precompile table, so
 * the same call answered by the live chain returns empty locally. That is a tooling limitation, not a
 * chain finding; `scripts/p256-base-sepolia.mjs` is the check that does not depend on it.
 *
 *   forge test --fork-url https://sepolia.base.org --match-contract P256BaseSepolia -vv
 */
contract P256BaseSepoliaTest {
    using Asrt for *;

    address internal constant PRECOMPILE = address(0x100);

    bytes32 internal constant DIGEST = 0x85b0786a64ca7bfd3d990b1ce1d587e7c3cb88ccedbf33fa9a7e07e360c02f4d;
    bytes32 internal constant R = 0x6ee7646b690a29c4c7dfe7abf9edee539aad0dbf932b7901ee68c61db8e531b0;
    bytes32 internal constant S = 0xb0695ed567310b91ad4e0ccdb6e4b0ad0ec89ddab51f1e58d3bbc19926e4feef;
    bytes32 internal constant X = 0xc4ffb675afad6aa9b2e055ba73ce46fdec11d6267706d04316f4c3baad5b964e;
    bytes32 internal constant Y = 0x46afeb651d056f9c69202dc7068753a8bd2ba1f28b5280059506ebdc79f6810e;

    address internal constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    address internal constant PAYEE = 0x209693Bc6afc0C5328bA36FaF03C514EF312287C;

    function _onBaseSepoliaFork() internal returns (bool) {
        if (block.chainid == 84532) return true;
        vm.skip(true);
        return false;
    }

    function _input(bytes32 s) internal pure returns (bytes memory) {
        return abi.encodePacked(DIGEST, R, s, X, Y);
    }

    /// A known-good P-256 signature must make the precompile return 1; a corrupted `s` must not.
    function test_precompile_answers_a_known_good_vector() external {
        if (!_onBaseSepoliaFork()) return;
        (bool ok, bytes memory output) = PRECOMPILE.staticcall(_input(S));
        require(ok, "precompile call reverted");
        Asrt.eq(output.length, 32, "a present precompile returns 32 bytes");
        Asrt.eq(abi.decode(output, (uint256)), uint256(1), "the known-good signature must verify");

        bytes32 corrupt = bytes32(uint256(S) ^ 1);
        (bool badOk, bytes memory badOutput) = PRECOMPILE.staticcall(_input(corrupt));
        require(badOk, "an invalid signature is not a revert");
        Asrt.eq(badOutput.length, 0, "an invalid signature returns empty data");
    }

    /// The module's own P-256 path against the live chain: RIP-7212, no deployed verifier.
    function test_validator_accepts_the_vector_on_the_fork() external {
        if (!_onBaseSepoliaFork()) return;

        SessionKeyValidator validator = new SessionKeyValidator(address(this), IP256Verifier(address(0)));
        bytes32 policyHash = keccak256("paystage.session-key.p256-base-sepolia");

        SessionKeyValidator.Core memory core;
        core.v = SessionKeyTypes.VERSION;
        core.account = address(this);
        core.keyType = SessionKeyTypes.KEY_P256;
        core.keyX = X;
        core.keyY = Y;
        core.perPurchase = 2_000_000;
        core.per24h = 20_000_000;
        core.expiry = type(uint64).max - 1;
        core.chainId = block.chainid;
        core.asset = USDC;

        address[] memory payees = new address[](1);
        payees[0] = PAYEE;
        validator.install(policyHash, core, payees);

        SessionKeyTypes.Call memory call;
        call.target = USDC;
        call.data = abi.encodeWithSelector(0xa9059cbb, PAYEE, uint256(1_500_000));

        Asrt.eq(validator.validateUserOp(policyHash, DIGEST, call, abi.encodePacked(R, S)), 0, "precompile path accepts");
    }
}
