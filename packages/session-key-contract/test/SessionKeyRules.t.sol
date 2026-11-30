// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SessionKeyTypes} from "../src/SessionKeyTypes.sol";
import {SessionKeyRules} from "../src/SessionKeyRules.sol";
import {Asrt} from "./utils/Vm.sol";

/**
 * Mirror of the TypeScript cases that decide the rule (#560).
 *
 * Every case below has a named counterpart in `packages/session-key/tests/session-key.test.ts`; the
 * values are the same ones that suite uses, so a divergence shows up as a failing pair rather than as
 * prose claiming parity.
 */
contract SessionKeyRulesTest {
    using Asrt for *;

    address internal constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    address internal constant PAYEE = 0x209693Bc6afc0C5328bA36FaF03C514EF312287C;
    address internal constant OTHER = 0x0000000000000000000000000000000000000001;
    address internal constant ACCOUNT = 0xAFF8896610309d78AFcfbC94530A1Bd9225Ff2ff;

    uint64 internal constant NOW = 1_764_500_000; // 2025-11-30T...Z, inside the policy
    uint64 internal constant EXPIRY = 1_800_000_000; // 2027-01-15T...Z
    uint256 internal constant CHAIN = 84532;
    uint256 internal constant PER_PURCHASE = 2_000_000; // 2.00 USDC, 6 decimals
    uint256 internal constant PER_24H = 20_000_000; // 20.00 USDC

    function _policy() internal pure returns (SessionKeyTypes.Policy memory p) {
        p.v = SessionKeyTypes.VERSION;
        p.account = ACCOUNT;
        p.keyType = SessionKeyTypes.KEY_P256;
        p.keyX = bytes32(uint256(0x11));
        p.keyY = bytes32(uint256(0x22));
        p.perPurchase = PER_PURCHASE;
        p.per24h = PER_24H;
        p.payees = new address[](1);
        p.payees[0] = PAYEE;
        p.expiry = EXPIRY;
        p.chainId = CHAIN;
        p.asset = USDC;
    }

    function _spend() internal pure returns (SessionKeyTypes.Spend memory s) {
        s.amount = 1_500_000; // 1.50 USDC
        s.payee = PAYEE;
        s.asset = USDC;
        s.chainId = CHAIN;
    }

    function _history(uint64 at, uint256 amount) internal pure returns (SessionKeyTypes.HistoryEntry[] memory h) {
        h = new SessionKeyTypes.HistoryEntry[](1);
        h[0] = SessionKeyTypes.HistoryEntry({at: at, amount: amount});
    }

    function _none() internal pure returns (SessionKeyTypes.HistoryEntry[] memory h) {
        h = new SessionKeyTypes.HistoryEntry[](0);
    }

    // ---------------------------------------------------------------- the three refusals

    /// TypeScript: "passes a payment inside the policy"
    function test_passes_a_payment_inside_the_policy() external pure {
        SessionKeyTypes.Rule rule = SessionKeyRules.evaluate(_policy(), _spend(), _none(), NOW);
        rule.eq(SessionKeyTypes.Rule.NONE, "a compliant spend must pass");
    }

    /// TypeScript: "refuses a spend above per_purchase" — 3.00 against a 2.00 cap.
    function test_over_cap_refuses_a_spend_above_per_purchase() external pure {
        SessionKeyTypes.Spend memory s = _spend();
        s.amount = 3_000_000;
        SessionKeyTypes.Rule rule = SessionKeyRules.evaluate(_policy(), s, _none(), NOW);
        rule.eq(SessionKeyTypes.Rule.PER_PURCHASE, "3.00 must exceed a 2.00 per_purchase");
        Asrt.eqStr(SessionKeyRules.ruleName(rule), "per-purchase", "rule name must match TypeScript");
    }

    /// TypeScript: "allows a spend exactly at the per_purchase cap (inclusive)"
    function test_over_cap_allows_exactly_at_the_cap() external pure {
        SessionKeyTypes.Spend memory s = _spend();
        s.amount = PER_PURCHASE;
        SessionKeyTypes.Rule rule = SessionKeyRules.evaluate(_policy(), s, _none(), NOW);
        rule.eq(SessionKeyTypes.Rule.NONE, "the cap is inclusive, as in TypeScript");
    }

    /// TypeScript: "refuses a payee not on the list and names session-key.payee"
    function test_payee_not_on_the_list_is_refused() external pure {
        SessionKeyTypes.Spend memory s = _spend();
        s.payee = OTHER;
        SessionKeyTypes.Rule rule = SessionKeyRules.evaluate(_policy(), s, _none(), NOW);
        rule.eq(SessionKeyTypes.Rule.PAYEE, "an unlisted payee must be refused");
        Asrt.eqStr(SessionKeyRules.ruleName(rule), "payee", "rule name must match TypeScript");
    }

    /// TypeScript: "denies every payee when the policy lists none, rather than reading 'any payee'"
    function test_payee_empty_list_denies_every_payee() external pure {
        SessionKeyTypes.Policy memory p = _policy();
        p.payees = new address[](0);
        SessionKeyTypes.Rule rule = SessionKeyRules.evaluate(p, _spend(), _none(), NOW);
        rule.eq(SessionKeyTypes.Rule.PAYEE, "an empty payee list denies every payee");
    }

    /// TypeScript: "refuses an expired key and names session-key.expiry"
    function test_expired_key_is_refused() external pure {
        uint64 oneSecondLater = EXPIRY + 1;
        SessionKeyTypes.Rule rule = SessionKeyRules.evaluate(_policy(), _spend(), _none(), oneSecondLater);
        rule.eq(SessionKeyTypes.Rule.EXPIRY, "one second past expiry must be refused");
        Asrt.eqStr(SessionKeyRules.ruleName(rule), "expiry", "rule name must match TypeScript");
    }

    /// TypeScript's `now > expiresAt` means the expiry instant itself is still usable.
    function test_expiry_is_inclusive_at_the_instant() external pure {
        SessionKeyTypes.Rule rule = SessionKeyRules.evaluate(_policy(), _spend(), _none(), EXPIRY);
        rule.eq(SessionKeyTypes.Rule.NONE, "the expiry instant itself is still inside the policy");
    }

    // ---------------------------------------------------------------- the bindings

    /// TypeScript: "refuses a payment on another network and names session-key.network"
    function test_network_mismatch_is_refused() external pure {
        SessionKeyTypes.Spend memory s = _spend();
        s.chainId = 8453; // Base mainnet, not Base Sepolia
        SessionKeyTypes.Rule rule = SessionKeyRules.evaluate(_policy(), s, _none(), NOW);
        rule.eq(SessionKeyTypes.Rule.NETWORK, "another chain must be refused");
        Asrt.eqStr(SessionKeyRules.ruleName(rule), "network", "rule name must match TypeScript");
    }

    /// TypeScript: "refuses a payment in another asset and names session-key.asset"
    function test_asset_mismatch_is_refused() external pure {
        SessionKeyTypes.Spend memory s = _spend();
        s.asset = OTHER;
        SessionKeyTypes.Rule rule = SessionKeyRules.evaluate(_policy(), s, _none(), NOW);
        rule.eq(SessionKeyTypes.Rule.ASSET, "another asset must be refused");
        Asrt.eqStr(SessionKeyRules.ruleName(rule), "asset", "rule name must match TypeScript");
    }

    function test_unsupported_policy_version_is_malformed() external pure {
        SessionKeyTypes.Policy memory p = _policy();
        p.v = 2;
        ruleIs(SessionKeyRules.evaluate(p, _spend(), _none(), NOW), SessionKeyTypes.Rule.MALFORMED, "v2 is not understood");
    }

    // ---------------------------------------------------------------- the rolling window

    /// TypeScript: "refuses a payment that would breach the rolling 24h window"
    function test_over_cap_refuses_a_breach_of_the_rolling_window() external pure {
        SessionKeyTypes.Rule rule =
            SessionKeyRules.evaluate(_policy(), _spend(), _history(NOW - 7200, 19_000_000), NOW);
        rule.eq(SessionKeyTypes.Rule.PER_24H, "19.00 + 1.50 exceeds a 20.00 per_24h");
        Asrt.eqStr(SessionKeyRules.ruleName(rule), "per-24h", "rule name must match TypeScript");
    }

    /// TypeScript: "does not count spend outside the window or at its boundary" (half-open).
    function test_window_boundary_entry_no_longer_counts() external pure {
        SessionKeyTypes.Rule rule =
            SessionKeyRules.evaluate(_policy(), _spend(), _history(NOW - 86_400, 19_000_000), NOW);
        rule.eq(SessionKeyTypes.Rule.NONE, "an entry exactly 86,400s old is outside the window");
    }

    function test_window_entry_one_second_inside_still_counts() external pure {
        SessionKeyTypes.Rule rule =
            SessionKeyRules.evaluate(_policy(), _spend(), _history(NOW - 86_399, 19_000_000), NOW);
        rule.eq(SessionKeyTypes.Rule.PER_24H, "an entry 86,399s old is inside the window");
    }

    // ---------------------------------------------------------------- the call decode

    function test_decodes_an_erc20_transfer() external pure {
        SessionKeyTypes.Call memory c;
        c.target = USDC;
        c.data = abi.encodeWithSelector(SessionKeyRules.ERC20_TRANSFER, PAYEE, uint256(1_500_000));
        (SessionKeyTypes.Rule rule, SessionKeyTypes.Spend memory spend) = SessionKeyRules.decodeCall(c);
        rule.eq(SessionKeyTypes.Rule.NONE, "a canonical transfer is decodable");
        Asrt.eq(spend.payee, PAYEE, "payee is arg0");
        Asrt.eq(spend.asset, USDC, "asset is the token contract");
        Asrt.eq(spend.amount, 1_500_000, "amount is arg1");
    }

    function test_decodes_a_native_value_transfer() external pure {
        SessionKeyTypes.Call memory c;
        c.target = PAYEE;
        c.value = 1_500_000;
        (SessionKeyTypes.Rule rule, SessionKeyTypes.Spend memory spend) = SessionKeyRules.decodeCall(c);
        rule.eq(SessionKeyTypes.Rule.NONE, "empty calldata is a native transfer");
        Asrt.eq(spend.payee, PAYEE, "payee is the call target");
        Asrt.eq(spend.asset, SessionKeyTypes.NATIVE_ASSET, "asset is the native sentinel");
        Asrt.eq(spend.amount, 1_500_000, "amount is the call value");
    }

    /// The spec's fail-closed row: approve/transferFrom/swaps/multicall are refused because the
    /// recipient is hidden. `approve(spender, amount)` names a spender, not a payee.
    function test_refuses_approve() external pure {
        SessionKeyTypes.Call memory c;
        c.target = USDC;
        c.data = abi.encodeWithSelector(0x095ea7b3, PAYEE, uint256(1_500_000));
        (SessionKeyTypes.Rule rule,) = SessionKeyRules.decodeCall(c);
        rule.eq(SessionKeyTypes.Rule.MALFORMED, "approve must be refused");
    }

    function test_refuses_transfer_from() external pure {
        SessionKeyTypes.Call memory c;
        c.target = USDC;
        c.data = abi.encodeWithSelector(0x23b872dd, ACCOUNT, PAYEE, uint256(1_500_000));
        (SessionKeyTypes.Rule rule,) = SessionKeyRules.decodeCall(c);
        rule.eq(SessionKeyTypes.Rule.MALFORMED, "transferFrom must be refused");
    }

    function test_refuses_an_unknown_selector() external pure {
        SessionKeyTypes.Call memory c;
        c.target = USDC;
        c.data = abi.encodeWithSelector(0xdeadbeef, uint256(1));
        (SessionKeyTypes.Rule rule,) = SessionKeyRules.decodeCall(c);
        rule.eq(SessionKeyTypes.Rule.MALFORMED, "an unknown selector must be refused");
    }

    function test_refuses_a_malformed_erc20_length() external pure {
        SessionKeyTypes.Call memory c;
        c.target = USDC;
        c.data = abi.encodePacked(SessionKeyRules.ERC20_TRANSFER, PAYEE);
        (SessionKeyTypes.Rule rule,) = SessionKeyRules.decodeCall(c);
        rule.eq(SessionKeyTypes.Rule.MALFORMED, "a transfer with the wrong length must be refused");
    }

    // ---------------------------------------------------------------- name parity

    /// The two copies are diffed by grep; this test pins the strings.
    function test_rule_names_are_the_typescript_strings() external pure {
        Asrt.eqStr(SessionKeyRules.ruleName(SessionKeyTypes.Rule.MALFORMED), "malformed", "malformed");
        Asrt.eqStr(SessionKeyRules.ruleName(SessionKeyTypes.Rule.NETWORK), "network", "network");
        Asrt.eqStr(SessionKeyRules.ruleName(SessionKeyTypes.Rule.EXPIRY), "expiry", "expiry");
        Asrt.eqStr(SessionKeyRules.ruleName(SessionKeyTypes.Rule.ASSET), "asset", "asset");
        Asrt.eqStr(SessionKeyRules.ruleName(SessionKeyTypes.Rule.PAYEE), "payee", "payee");
        Asrt.eqStr(SessionKeyRules.ruleName(SessionKeyTypes.Rule.PER_PURCHASE), "per-purchase", "per-purchase");
        Asrt.eqStr(SessionKeyRules.ruleName(SessionKeyTypes.Rule.PER_24H), "per-24h", "per-24h");
    }

    // ---------------------------------------------------------------- helper

    function ruleIs(SessionKeyTypes.Rule got, SessionKeyTypes.Rule want, string memory message) internal pure {
        require(got == want, message);
    }
}
