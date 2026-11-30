// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SessionKeyTypes} from "./SessionKeyTypes.sol";

/**
 * The enforcing copy of the session-key refusal rules (#560).
 *
 * `validateSessionKeySpend()` in `packages/session-key/src/validate.ts` is the executable specification;
 * this library is the copy that runs inside `validateUserOp`, where a refusal means the EntryPoint does
 * not execute the call. The three refusals the row names are here, in the same order as TypeScript:
 *
 *   over-cap          amount > per_purchase, or spent + amount > per_24h
 *   payee not listed  the decoded recipient is not in payees[], and an empty list denies everyone
 *   expired key       block.timestamp > expiry
 *
 * plus the two bindings that make a cap real (network, asset) and the fail-closed decode.
 *
 * Order matches `validateSessionKeySpend`: malformed -> network -> expiry -> asset -> payee ->
 * per-purchase -> per-24h. A divergence between this file and the TypeScript is a bug in whichever
 * side is wrong; the tests in `test/SessionKeyRules.t.sol` mirror the TypeScript cases that decide it.
 */
library SessionKeyRules {
    /// ERC-20 `transfer(address,uint256)`.
    bytes4 internal constant ERC20_TRANSFER = 0xa9059cbb;

    /**
     * Decode the call into the (asset, payee, amount) triple the policy can check.
     *
     * Only two shapes are decodable without trusting an unverified contract:
     *
     *   empty calldata        native value transfer: payee = target, asset = native sentinel, amount = value
     *   transfer(...)         ERC-20: asset = target, payee = arg0, amount = arg1
     *
     * Everything else — approve, transferFrom, a swap, a multicall wrapper, an unknown selector — is
     * MALFORMED and therefore refused. A module that cannot see the recipient cannot enforce a payee
     * list; fail-closed is the honest boundary.
     */
    function decodeCall(SessionKeyTypes.Call memory call)
        internal
        pure
        returns (SessionKeyTypes.Rule rule, SessionKeyTypes.Spend memory spend)
    {
        if (call.data.length == 0) {
            spend.payee = call.target;
            spend.asset = SessionKeyTypes.NATIVE_ASSET;
            spend.amount = call.value;
            return (SessionKeyTypes.Rule.NONE, spend);
        }

        // A canonical ABI-encoded `transfer` is 4 + 32 + 32 bytes.
        if (call.data.length != 68) {
            return (SessionKeyTypes.Rule.MALFORMED, spend);
        }

        bytes4 selector;
        address payee;
        uint256 amount;
        bytes memory data = call.data;
        assembly {
            // Memory layout of `bytes`: length at data, payload at data + 32. The selector occupies
            // the first 4 payload bytes, so arg0 starts at data + 36 and arg1 at data + 68.
            selector := mload(add(data, 32))
            payee := and(mload(add(data, 36)), 0xffffffffffffffffffffffffffffffffffffffff)
            amount := mload(add(data, 68))
        }

        if (selector != ERC20_TRANSFER) {
            return (SessionKeyTypes.Rule.MALFORMED, spend);
        }

        spend.payee = payee;
        spend.asset = call.target;
        spend.amount = amount;
        return (SessionKeyTypes.Rule.NONE, spend);
    }

    /**
     * Apply the policy to a decoded spend and the settled history inside the window.
     *
     * `nowTs` and `history` are parameters rather than `block.timestamp` and a storage read so the rule
     * can be tested exactly as the TypeScript function is, with an injected clock. The validator passes
     * the chain's own values. Arithmetic is checked; an overflow reverts and a revert is a refusal.
     */
    function evaluate(
        SessionKeyTypes.Policy memory policy,
        SessionKeyTypes.Spend memory spend,
        SessionKeyTypes.HistoryEntry[] memory history,
        uint64 nowTs
    ) internal pure returns (SessionKeyTypes.Rule) {
        // --- malformed: a policy this module cannot read ---
        if (policy.v != SessionKeyTypes.VERSION) return SessionKeyTypes.Rule.MALFORMED;
        if (policy.account == address(0)) return SessionKeyTypes.Rule.MALFORMED;

        // --- network: the chain binding, before scope ---
        if (spend.chainId != policy.chainId) return SessionKeyTypes.Rule.NETWORK;

        // --- expiry: a dead key is not a spending question ---
        if (nowTs > policy.expiry) return SessionKeyTypes.Rule.EXPIRY;

        // --- asset: a cap with no asset is not a cap ---
        if (spend.asset != policy.asset) return SessionKeyTypes.Rule.ASSET;

        // --- payee: an empty list denies every payee, never "any payee" ---
        bool listed = false;
        uint256 payeeCount = policy.payees.length;
        for (uint256 i = 0; i < payeeCount; ++i) {
            if (policy.payees[i] == spend.payee) {
                listed = true;
                break;
            }
        }
        if (!listed) return SessionKeyTypes.Rule.PAYEE;

        // --- over-cap, part one: this payment ---
        if (spend.amount > policy.perPurchase) return SessionKeyTypes.Rule.PER_PURCHASE;

        // --- over-cap, part two: the rolling window ---
        // Half-open at the boundary exactly as TypeScript does: an entry at `now - 86400s` no longer
        // counts, so the same history produces the same answer on both sides.
        uint256 spent = 0;
        uint256 historyCount = history.length;
        for (uint256 i = 0; i < historyCount; ++i) {
            if (uint256(history[i].at) + SessionKeyTypes.WINDOW_SECONDS <= nowTs) continue;
            spent += history[i].amount;
        }
        if (spent + spend.amount > policy.per24h) return SessionKeyTypes.Rule.PER_24H;

        return SessionKeyTypes.Rule.NONE;
    }

    /// The exact refusal string the TypeScript validator emits, so the two copies diff by grep.
    function ruleName(SessionKeyTypes.Rule rule) internal pure returns (string memory) {
        if (rule == SessionKeyTypes.Rule.MALFORMED) return "malformed";
        if (rule == SessionKeyTypes.Rule.NETWORK) return "network";
        if (rule == SessionKeyTypes.Rule.EXPIRY) return "expiry";
        if (rule == SessionKeyTypes.Rule.ASSET) return "asset";
        if (rule == SessionKeyTypes.Rule.PAYEE) return "payee";
        if (rule == SessionKeyTypes.Rule.PER_PURCHASE) return "per-purchase";
        if (rule == SessionKeyTypes.Rule.PER_24H) return "per-24h";
        return "none";
    }
}
