// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SessionKeyTypes} from "../src/SessionKeyTypes.sol";
import {SessionKeyValidator} from "../src/SessionKeyValidator.sol";
import {IP256Verifier} from "../src/interfaces/IP256Verifier.sol";
import {Asrt, vm} from "./utils/Vm.sol";

/// A verifier whose answer is fixed, so the module's use of the pluggable path can be tested without
/// claiming anything about P-256 itself. The real precompile path is tested on a Base Sepolia fork in
/// `P256BaseSepolia.t.sol`.
contract MockP256Verifier is IP256Verifier {
    bool public immutable result;

    constructor(bool result_) {
        result = result_;
    }

    function verify(bytes32, bytes32, bytes32, bytes32, bytes32) external view returns (bool) {
        return result;
    }
}

/**
 * The module, end to end: install, three refusals, signature, recording and the ring.
 *
 * This contract is the account (the module's `account` is `address(this)`), so no prank is needed for
 * the owner path. A caller that is not the account is refused explicitly.
 */
contract SessionKeyValidatorTest {
    using Asrt for *;

    address internal constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    address internal constant PAYEE = 0x209693Bc6afc0C5328bA36FaF03C514EF312287C;
    address internal constant OTHER = 0x0000000000000000000000000000000000000001;

    uint64 internal constant EXPIRY = 1_800_000_000;
    uint256 internal constant CHAIN = 84532;
    uint256 internal constant PER_PURCHASE = 2_000_000;
    uint256 internal constant PER_24H = 20_000_000;
    uint256 internal constant PRIV = 0xA11CE;

    bytes32 internal constant POLICY = keccak256("paystage.session-key.policy-1");
    bytes32 internal constant NATIVE_POLICY = keccak256("paystage.session-key.native");
    bytes32 internal constant BIG_POLICY = keccak256("paystage.session-key.big");
    bytes32 internal constant SECOND_POLICY = keccak256("paystage.session-key.policy-2");

    SessionKeyValidator internal validator;
    address internal signer;

    function setUp() public {
        vm.chainId(CHAIN);
        validator = new SessionKeyValidator(address(this), IP256Verifier(address(0)));
        signer = vm.addr(PRIV);
        validator.install(POLICY, _core(SessionKeyTypes.KEY_EOA, PER_24H), _payees());
        validator.install(NATIVE_POLICY, _core(SessionKeyTypes.KEY_EOA, PER_24H), _payees());
        validator.install(BIG_POLICY, _core(SessionKeyTypes.KEY_EOA, 1_000_000_000), _payees());
        // A second mandate for the same account, asset and agent signer.
        validator.install(SECOND_POLICY, _core(SessionKeyTypes.KEY_EOA, PER_24H), _payees());
    }

    // ---------------------------------------------------------------- the three refusals

    function test_accepts_an_op_inside_policy_and_records_it() external {
        bytes32 digest = keccak256("userop-1");
        Asrt.eq(validator.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), _sig(PRIV, digest)), 0, "compliant op");
        Asrt.eq(validator.historyOf(POLICY).length, 1, "the spend is recorded");
        Asrt.eq(validator.historyOf(POLICY)[0].amount, 1_500_000, "recorded amount");
    }

    /// over-cap (per-purchase): 3.00 against a 2.00 cap.
    function test_refuses_an_over_cap_op() external {
        bytes32 digest = keccak256("userop-over");
        SessionKeyTypes.Call memory c = _transfer(PAYEE, 3_000_000);
        Asrt.eq(validator.validateUserOp(POLICY, digest, c, _sig(PRIV, digest)), 1, "over-cap op refused");
        Asrt.eq(validator.historyOf(POLICY).length, 0, "a refused op is not recorded");
    }

    /// The refusal the row names, reachable without a signature: `check()` reports the same rule.
    function test_check_reports_over_cap_before_any_signature() external view {
        (SessionKeyTypes.Rule rule,) = validator.check(POLICY, _transfer(PAYEE, 3_000_000), uint64(block.timestamp), CHAIN);
        rule.eq(SessionKeyTypes.Rule.PER_PURCHASE, "per-purchase");
    }

    /// payee not on the list.
    function test_refuses_an_unlisted_payee() external {
        bytes32 digest = keccak256("userop-payee");
        Asrt.eq(validator.validateUserOp(POLICY, digest, _transfer(OTHER, 1_500_000), _sig(PRIV, digest)), 1, "unlisted payee refused");
    }

    /// expired key: one second past expiry.
    function test_refuses_an_expired_key() external {
        vm.warp(uint256(EXPIRY) + 1);
        bytes32 digest = keccak256("userop-expiry");
        Asrt.eq(validator.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), _sig(PRIV, digest)), 1, "expired key refused");
    }

    /// The expiry instant itself is still inside the policy, matching TypeScript.
    function test_accepts_at_the_expiry_instant() external {
        vm.warp(EXPIRY);
        bytes32 digest = keccak256("userop-expiry-edge");
        Asrt.eq(validator.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), _sig(PRIV, digest)), 0, "expiry is inclusive");
    }

    // ---------------------------------------------------------------- bindings and decode

    function test_refuses_a_native_transfer_when_the_policy_is_denominated_in_usdc() external {
        SessionKeyTypes.Call memory c;
        c.target = PAYEE;
        c.value = 1_500_000;
        bytes32 digest = keccak256("userop-native");
        Asrt.eq(validator.validateUserOp(POLICY, digest, c, _sig(PRIV, digest)), 1, "native value must not pass a USDC policy");
    }

    function test_refuses_an_unknown_selector() external {
        SessionKeyTypes.Call memory c;
        c.target = USDC;
        c.data = abi.encodeWithSelector(0x095ea7b3, PAYEE, uint256(1_500_000));
        bytes32 digest = keccak256("userop-approve");
        Asrt.eq(validator.validateUserOp(POLICY, digest, c, _sig(PRIV, digest)), 1, "approve is not decodable and must be refused");
    }

    // ---------------------------------------------------------------- signature

    function test_refuses_a_signature_from_another_key() external {
        bytes32 digest = keccak256("userop-forged");
        Asrt.eq(validator.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), _sig(0xB0B, digest)), 1, "wrong signer refused");
    }

    function test_refuses_a_signature_over_another_digest() external {
        bytes32 signedDigest = keccak256("userop-other");
        Asrt.eq(
            validator.validateUserOp(POLICY, keccak256("userop-wanted"), _transfer(PAYEE, 1_500_000), _sig(PRIV, signedDigest)),
            1,
            "signature must be over the userOp hash"
        );
    }

    /// A P-256 policy on a chain without RIP-7212 or a configured verifier must refuse, not pass.
    function test_p256_with_no_verifier_fails_closed() external {
        bytes32 policyHash = keccak256("paystage.session-key.p256-unconfigured");
        validator.install(policyHash, _p256Core(), _payees());
        bytes32 digest = keccak256("userop-p256");
        bytes memory signature = new bytes(64);
        Asrt.eq(validator.validateUserOp(policyHash, digest, _transfer(PAYEE, 1_500_000), signature), 1, "absent verifier refuses");
    }

    function test_p256_uses_the_pluggable_verifier() external {
        SessionKeyValidator good = new SessionKeyValidator(address(this), new MockP256Verifier(true));
        SessionKeyValidator bad = new SessionKeyValidator(address(this), new MockP256Verifier(false));
        good.install(POLICY, _p256Core(), _payees());
        bad.install(POLICY, _p256Core(), _payees());
        bytes32 digest = keccak256("userop-p256-mock");
        bytes memory signature = new bytes(64);
        Asrt.eq(good.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), signature), 0, "verifier said yes");
        Asrt.eq(bad.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), signature), 1, "verifier said no");
    }

    function test_p256_rejects_a_wrong_signature_length() external {
        SessionKeyValidator good = new SessionKeyValidator(address(this), new MockP256Verifier(true));
        good.install(POLICY, _p256Core(), _payees());
        bytes32 digest = keccak256("userop-p256-len");
        Asrt.eq(good.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), new bytes(63)), 1, "63 bytes is not a P-256 sig");
    }

    // ---------------------------------------------------------------- the rolling window

    function test_refuses_the_op_that_breaches_per_24h() external {
        for (uint256 i = 0; i < 13; ++i) {
            bytes32 digest = keccak256(abi.encode("userop-window", i));
            Asrt.eq(validator.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), _sig(PRIV, digest)), 0, "inside window");
        }
        bytes32 last = keccak256("userop-window-breach");
        Asrt.eq(validator.validateUserOp(POLICY, last, _transfer(PAYEE, 1_500_000), _sig(PRIV, last)), 1, "19.50 + 1.50 breaches 20.00");
    }

    function test_evicts_a_spend_at_the_window_boundary() external {
        bytes32 first = keccak256("userop-evict-1");
        Asrt.eq(validator.validateUserOp(POLICY, first, _transfer(PAYEE, 1_500_000), _sig(PRIV, first)), 0, "first op");
        vm.warp(uint256(block.timestamp) + 86_400);
        bytes32 second = keccak256("userop-evict-2");
        Asrt.eq(validator.validateUserOp(POLICY, second, _transfer(PAYEE, 1_500_000), _sig(PRIV, second)), 0, "second op");
        Asrt.eq(validator.historyOf(POLICY).length, 1, "the boundary entry is evicted");
    }

    /// #1180: two mandates for the same account, asset and agent share one 24h ceiling.
    function test_the_per_day_cap_holds_across_mandates() external {
        // 18.00 on the first mandate (12 × 1.50), then 1.50 on the second = 19.50 total.
        for (uint256 i = 0; i < 12; ++i) {
            bytes32 digest = keccak256(abi.encode("userop-cross-a", i));
            Asrt.eq(validator.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), _sig(PRIV, digest)), 0, "policy A inside shared day");
        }
        bytes32 crossB = keccak256("userop-cross-b");
        Asrt.eq(validator.validateUserOp(SECOND_POLICY, crossB, _transfer(PAYEE, 1_500_000), _sig(PRIV, crossB)), 0, "policy B allowed at 19.50 total");
        Asrt.eq(validator.historyOf(POLICY).length, 13, "the shared ring has all 13 entries");
        Asrt.eq(validator.historyOf(SECOND_POLICY).length, 13, "the sibling policy sees the same ring");

        // The next 1.50 on either mandate would be 21.00, above the 20.00 per-24h cap.
        bytes32 breachA = keccak256("userop-cross-breach-a");
        Asrt.eq(validator.validateUserOp(POLICY, breachA, _transfer(PAYEE, 1_500_000), _sig(PRIV, breachA)), 1, "21.00 on A refused");
        bytes32 breachB = keccak256("userop-cross-breach-b");
        Asrt.eq(validator.validateUserOp(SECOND_POLICY, breachB, _transfer(PAYEE, 1_500_000), _sig(PRIV, breachB)), 1, "21.00 on B refused");
    }

    /// #1180: revoking one mandate must not reset the shared day for its sibling or replacement.
    function test_revoking_one_mandate_does_not_reset_the_shared_day() external {
        for (uint256 i = 0; i < 13; ++i) {
            bytes32 digest = keccak256(abi.encode("userop-revoke-shared", i));
            Asrt.eq(validator.validateUserOp(POLICY, digest, _transfer(PAYEE, 1_500_000), _sig(PRIV, digest)), 0, "19.50 on A");
        }
        validator.revoke(POLICY);
        bytes32 afterRevoke = keccak256("userop-revoke-shared-after");
        Asrt.eq(validator.validateUserOp(SECOND_POLICY, afterRevoke, _transfer(PAYEE, 1_500_000), _sig(PRIV, afterRevoke)), 1, "the sibling still sees 19.50 spent");
    }

    // ---------------------------------------------------------------- account / policy guards

    function test_refuses_a_caller_that_is_not_the_account() external {
        vm.prank(OTHER);
        vm.expectRevert(abi.encodeWithSelector(SessionKeyValidator.NotAccount.selector, OTHER));
        validator.validateUserOp(POLICY, keccak256("x"), _transfer(PAYEE, 1_000_000), _sig(PRIV, keccak256("x")));
    }

    function test_refuses_an_unknown_policy() external {
        vm.expectRevert(abi.encodeWithSelector(SessionKeyValidator.NoPolicy.selector, keccak256("unknown")));
        validator.check(keccak256("unknown"), _transfer(PAYEE, 1_000_000), uint64(block.timestamp), CHAIN);
    }

    function test_refuses_a_second_install_of_the_same_digest() external {
        vm.expectRevert(abi.encodeWithSelector(SessionKeyValidator.AlreadyInstalled.selector, POLICY));
        validator.install(POLICY, _core(SessionKeyTypes.KEY_EOA, PER_24H), _payees());
    }

    function test_revoke_removes_the_policy() external {
        validator.revoke(POLICY);
        vm.expectRevert(abi.encodeWithSelector(SessionKeyValidator.NoPolicy.selector, POLICY));
        validator.check(POLICY, _transfer(PAYEE, 1_000_000), uint64(block.timestamp), CHAIN);
    }

    /// The ring is bounded; a 65th settled payment in one window is refused rather than silently
    /// dropping history. Fail closed, as the specification says.
    function test_refuses_when_the_ring_is_full() external {
        for (uint256 i = 0; i < validator.MAX_HISTORY(); ++i) {
            bytes32 digest = keccak256(abi.encode("userop-ring", i));
            Asrt.eq(validator.validateUserOp(BIG_POLICY, digest, _transfer(PAYEE, 1_000_000), _sig(PRIV, digest)), 0, "fill the ring");
        }
        bytes32 overflowDigest = keccak256("userop-ring-overflow");
        bytes32 budgetKey = keccak256(abi.encode(USDC, SessionKeyTypes.KEY_EOA, bytes32(0), bytes32(0), signer));
        vm.expectRevert(abi.encodeWithSelector(SessionKeyValidator.RingFull.selector, budgetKey));
        validator.validateUserOp(BIG_POLICY, overflowDigest, _transfer(PAYEE, 1_000_000), _sig(PRIV, overflowDigest));
    }

    // ---------------------------------------------------------------- helpers

    function _payees() internal pure returns (address[] memory payees) {
        payees = new address[](1);
        payees[0] = PAYEE;
    }

    function _core(uint8 keyType, uint256 per24h) internal view returns (SessionKeyValidator.Core memory c) {
        c.v = SessionKeyTypes.VERSION;
        c.account = address(this);
        c.keyType = keyType;
        c.eoaKey = signer;
        c.perPurchase = PER_PURCHASE;
        c.per24h = per24h;
        c.expiry = EXPIRY;
        c.chainId = CHAIN;
        c.asset = USDC;
    }

    function _p256Core() internal view returns (SessionKeyValidator.Core memory c) {
        c = _core(SessionKeyTypes.KEY_P256, PER_24H);
        c.keyX = bytes32(uint256(0x11));
        c.keyY = bytes32(uint256(0x22));
    }

    function _transfer(address payee, uint256 amount) internal pure returns (SessionKeyTypes.Call memory c) {
        c.target = USDC;
        c.data = abi.encodeWithSelector(0xa9059cbb, payee, amount);
    }

    function _sig(uint256 privateKey, bytes32 digest) internal returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(privateKey, digest);
        return abi.encodePacked(r, s, v);
    }
}
