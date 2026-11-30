// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * The policy a session key carries, as the validator module sees it (#437, #560).
 *
 * The TypeScript policy (`packages/session-key/src/types.ts`) is the signed wire object: decimal-string
 * amounts in whole units of `asset`, EVM addresses as hex strings, an ISO expiry, a CAIP-2 `network`.
 * On-chain there are no decimal strings, no ISO dates and no CAIP-2 parser: every amount is an atomic
 * `uint256`, the expiry is a `uint64` unix second, and the chain is a `uint256` chain id. The account
 * converts once at install; `SessionKeyValidator` refuses anything it cannot key by digest.
 */
library SessionKeyTypes {
    /// The only policy version this implementation understands (`SESSION_KEY_VERSION` in TypeScript).
    uint8 internal constant VERSION = 1;

    /// The window `per_24h` is defined over (`SESSION_KEY_WINDOW_SECONDS` in TypeScript).
    uint64 internal constant WINDOW_SECONDS = 86_400;

    /// The sentinel asset for a native-value transfer, mirroring "native sentinel" in the spec.
    address internal constant NATIVE_ASSET = address(0);

    /// `keyType` values. Mirrors `SessionKeySigner`'s `p256` | `eoa` union.
    uint8 internal constant KEY_P256 = 1;
    uint8 internal constant KEY_EOA = 2;

    /**
     * The stable refusal names.
     *
     * The enum cannot spell `per-purchase`; `SessionKeyRules.ruleName()` returns the exact string the
     * TypeScript validator emits (`malformed`, `network`, `expiry`, `asset`, `payee`, `per-purchase`,
     * `per-24h`), so the two copies can be diffed by grep rather than by reading prose.
     */
    enum Rule {
        NONE,
        MALFORMED,
        NETWORK,
        EXPIRY,
        ASSET,
        PAYEE,
        PER_PURCHASE,
        PER_24H
    }

    /**
     * The on-chain form of `SessionKeyPolicy`. Caps are atomic units of `asset`.
     *
     * `payees` lives beside this struct in `SessionKeyValidator` storage, because a struct holding a
     * dynamic array cannot be copied from memory to storage in one assignment. The fields are otherwise
     * exactly the eight the specification names.
     */
    struct Policy {
        uint8 v;
        address account;
        uint8 keyType;
        bytes32 keyX;
        bytes32 keyY;
        address eoaKey;
        uint256 perPurchase;
        uint256 per24h;
        address[] payees;
        uint64 expiry;
        uint256 chainId;
        address asset;
    }

    /// A payment decoded out of a userOp's call: what the module can actually see and check.
    struct Spend {
        uint256 amount;
        address payee;
        address asset;
        uint256 chainId;
    }

    /// One settled payment inside the 24h window. Mirrors `SessionKeySpendRecord`.
    struct HistoryEntry {
        uint64 at;
        uint256 amount;
    }

    /// The userOp call the module is asked to authorise. `target` is the call's `to`.
    struct Call {
        address target;
        uint256 value;
        bytes data;
    }
}
