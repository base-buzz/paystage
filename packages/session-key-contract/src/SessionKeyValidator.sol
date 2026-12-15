// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SessionKeyTypes} from "./SessionKeyTypes.sol";
import {SessionKeyRules} from "./SessionKeyRules.sol";
import {IP256Verifier} from "./interfaces/IP256Verifier.sol";

/**
 * The account-owned session-key module (#560).
 *
 * A smart account whose owner is a passkey delegates its session path to this contract. The account
 * calls `validateUserOp` from its own `validateUserOp`; a non-zero `validationData` means the
 * EntryPoint will not execute the call. That is the difference between this module and
 * `packages/session-key`: the TypeScript validator is advice, this one is enforcement.
 *
 * The module:
 *  - stores a policy keyed by the digest the account owner signed (`install`);
 *  - decodes the userOp call and checks the three refusals plus the network/asset bindings;
 *  - verifies the agent's signature (P-256 via RIP-7212 or a plugged-in verifier; or EOA via ecrecover);
 *  - records the settled amount in a bounded rolling ring, so a later op sees it.
 *
 * Failure is always closed: an unknown selector, an unknown policy, a full ring, an absent P-256
 * verifier and a bad signature all refuse. Recording happens at validation time, so a later execution
 * revert over-counts the spend — conservative, never permissive.
 */
contract SessionKeyValidator {
    /// ERC-4337's `SIG_VALIDATION_FAILED`, returned by the account to refuse a userOp.
    uint256 public constant SIG_VALIDATION_FAILED = 1;
    /// ERC-4337's success value.
    uint256 public constant SIG_VALIDATION_SUCCESS = 0;

    /// Maximum settled payments kept inside one 24h window before the module refuses (fail closed).
    uint256 public constant MAX_HISTORY = 64;

    /// Compact the ring once this many dead entries have accumulated at its head.
    uint256 internal constant COMPACT_AFTER = 32;

    /// `secp256k1n / 2`, the low-s bound for the EOA signature path.
    uint256 internal constant SECP256K1_HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// The RIP-7212 P256VERIFY precompile address.
    address internal constant P256_PRECOMPILE = address(0x100);

    error NotAccount(address caller);
    error NoPolicy(bytes32 policyHash);
    error AlreadyInstalled(bytes32 policyHash);
    error InvalidPolicy(bytes32 policyHash);
    error RingFull(bytes32 policyHash);

    event Installed(bytes32 indexed policyHash, address indexed account, uint64 expiry);
    event Revoked(bytes32 indexed policyHash);
    event Spent(bytes32 indexed policyHash, address indexed payee, uint256 amount, uint64 at);

    /// The account this module validates for. Only it may install, validate and revoke.
    address public immutable account;

    /**
     * The P-256 verifier to use, or `address(0)` for the RIP-7212 precompile.
     *
     * On Base Sepolia the precompile answered a known-good signature with `1` on 2026-11-30, so the
     * zero address is the correct configuration there. On a chain without it, a deployed verifier must
     * be supplied at construction; otherwise every P-256 signature refuses (the precompile call returns
     * empty data, which is not `1`).
     */
    IP256Verifier public immutable p256Verifier;

    /// Fixed-width policy fields. `payees` is stored separately; see `_payees`.
    struct Core {
        uint8 v;
        address account;
        uint8 keyType;
        bytes32 keyX;
        bytes32 keyY;
        address eoaKey;
        uint256 perPurchase;
        uint256 per24h;
        uint64 expiry;
        uint256 chainId;
        address asset;
    }

    mapping(bytes32 => Core) private _core;
    mapping(bytes32 => address[]) private _payees;
    mapping(bytes32 => bool) private _installed;
    /**
     * The rolling 24h ring is keyed by the **account-wide budget** — asset plus agent signer — not by
     * the policy digest (#1180). A second mandate for the same account, asset and agent therefore
     * shares one 24h ceiling instead of getting a fresh one, and revoking/replacing a mandate cannot
     * reset the day.
     */
    mapping(bytes32 => SessionKeyTypes.HistoryEntry[]) private _history;
    /// Index of the first possibly-live entry in `_history`. Entries before it are dead.
    mapping(bytes32 => uint256) private _head;

    constructor(address account_, IP256Verifier p256Verifier_) {
        if (account_ == address(0)) revert InvalidPolicy(bytes32(0));
        account = account_;
        p256Verifier = p256Verifier_;
    }

    modifier onlyAccount() {
        if (msg.sender != account) revert NotAccount(msg.sender);
        _;
    }

    /**
     * Install a policy the account owner has already signed.
     *
     * `policyHash` is opaque to this module: it is the digest the owner signed, computed off-chain
     * (`sessionKeyDigest()` in TypeScript is SHA-256 over canonical JSON). The account is the only
     * installer and is responsible for having verified the owner's signature over that digest and for
     * storing a `core` that matches it. The same trust boundary as any account module.
     */
    function install(bytes32 policyHash, Core calldata core, address[] calldata payees) external onlyAccount {
        if (policyHash == bytes32(0)) revert InvalidPolicy(policyHash);
        if (_installed[policyHash]) revert AlreadyInstalled(policyHash);
        if (core.v != SessionKeyTypes.VERSION) revert InvalidPolicy(policyHash);
        if (core.account != account) revert InvalidPolicy(policyHash);
        if (core.keyType == SessionKeyTypes.KEY_P256) {
            if (core.keyX == bytes32(0) && core.keyY == bytes32(0)) revert InvalidPolicy(policyHash);
        } else if (core.keyType == SessionKeyTypes.KEY_EOA) {
            if (core.eoaKey == address(0)) revert InvalidPolicy(policyHash);
        } else {
            revert InvalidPolicy(policyHash);
        }

        _core[policyHash] = core;
        _payees[policyHash] = payees;
        _installed[policyHash] = true;

        emit Installed(policyHash, account, core.expiry);
    }

    /// Revoke a session key. Owner path only, exactly as the specification says.
    function revoke(bytes32 policyHash) external onlyAccount {
        delete _core[policyHash];
        delete _payees[policyHash];
        // The shared per-day ring is deliberately kept: revoking one mandate must not reset the day
        // for the account's other mandates or for a replacement one (#1180).
        _installed[policyHash] = false;
        emit Revoked(policyHash);
    }

    /**
     * Apply the policy without verifying a signature or recording spend.
     *
     * `nowTs` and `chainId` are parameters so a test can reproduce any block; `validateUserOp` supplies
     * the chain's own values. Reverts `NoPolicy` for an uninstalled digest, because "no policy" is not a
     * decision the account may read as a pass.
     */
    function check(
        bytes32 policyHash,
        SessionKeyTypes.Call calldata call,
        uint64 nowTs,
        uint256 chainId
    ) external view returns (SessionKeyTypes.Rule rule, SessionKeyTypes.Spend memory spend) {
        return _check(policyHash, call, nowTs, chainId);
    }

    /**
     * The EntryPoint-facing check. Returns 0 when the op is inside policy, 1 (SIG_VALIDATION_FAILED)
     * otherwise. On success the spend is recorded before execution.
     */
    function validateUserOp(
        bytes32 policyHash,
        bytes32 userOpHash,
        SessionKeyTypes.Call calldata call,
        bytes calldata signature
    ) external onlyAccount returns (uint256 validationData) {
        (SessionKeyTypes.Rule rule, SessionKeyTypes.Spend memory spend) =
            _check(policyHash, call, uint64(block.timestamp), block.chainid);
        if (rule != SessionKeyTypes.Rule.NONE) return SIG_VALIDATION_FAILED;
        if (!_verifySigner(policyHash, userOpHash, signature)) return SIG_VALIDATION_FAILED;

        _record(_budgetKey(_core[policyHash]), spend.amount, uint64(block.timestamp));
        emit Spent(policyHash, spend.payee, spend.amount, uint64(block.timestamp));
        return SIG_VALIDATION_SUCCESS;
    }

    /// Live (possibly still in-window) history for a policy's account/asset/agent budget, oldest first.
    function historyOf(bytes32 policyHash) external view returns (SessionKeyTypes.HistoryEntry[] memory) {
        if (!_installed[policyHash]) return new SessionKeyTypes.HistoryEntry[](0);
        return _historyFor(_budgetKey(_core[policyHash]));
    }

    // --------------------------------------------------------------------- internal

    function _check(
        bytes32 policyHash,
        SessionKeyTypes.Call calldata call,
        uint64 nowTs,
        uint256 chainId
    ) internal view returns (SessionKeyTypes.Rule rule, SessionKeyTypes.Spend memory spend) {
        if (!_installed[policyHash]) revert NoPolicy(policyHash);

        Core storage c = _core[policyHash];
        SessionKeyTypes.Policy memory policy;
        policy.v = c.v;
        policy.account = c.account;
        policy.keyType = c.keyType;
        policy.keyX = c.keyX;
        policy.keyY = c.keyY;
        policy.eoaKey = c.eoaKey;
        policy.perPurchase = c.perPurchase;
        policy.per24h = c.per24h;
        policy.payees = _payees[policyHash];
        policy.expiry = c.expiry;
        policy.chainId = c.chainId;
        policy.asset = c.asset;

        (rule, spend) = SessionKeyRules.decodeCall(call);
        if (rule != SessionKeyTypes.Rule.NONE) return (rule, spend);

        spend.chainId = chainId;
        rule = SessionKeyRules.evaluate(policy, spend, _historyFor(_budgetKey(c)), nowTs);
    }

    /**
     * The shared budget key: the asset plus the agent's signer. `account` is the module's immutable
     * account. Two mandates for the same account, asset and agent therefore share one 24h ring.
     */
    function _budgetKey(Core storage c) internal view returns (bytes32) {
        return keccak256(abi.encode(c.asset, c.keyType, c.keyX, c.keyY, c.eoaKey));
    }

    function _verifySigner(bytes32 policyHash, bytes32 digest, bytes calldata signature)
        internal
        view
        returns (bool)
    {
        Core storage c = _core[policyHash];

        if (c.keyType == SessionKeyTypes.KEY_P256) {
            if (signature.length != 64) return false;
            bytes32 r;
            bytes32 s;
            assembly {
                r := calldataload(signature.offset)
                s := calldataload(add(signature.offset, 32))
            }
            return _p256Verify(digest, r, s, c.keyX, c.keyY);
        }

        if (c.keyType == SessionKeyTypes.KEY_EOA) {
            if (signature.length != 65) return false;
            bytes32 r;
            bytes32 s;
            uint8 v;
            assembly {
                r := calldataload(signature.offset)
                s := calldataload(add(signature.offset, 32))
                v := byte(0, calldataload(add(signature.offset, 64)))
            }
            if (v < 27) v += 27;
            if (v != 27 && v != 28) return false;
            if (uint256(s) > SECP256K1_HALF_N) return false;
            return ecrecover(digest, v, r, s) == c.eoaKey;
        }

        return false;
    }

    /**
     * Verify a P-256 signature with the configured verifier, or with RIP-7212.
     *
     * The precompile returns 32 bytes ending in 1 for a valid signature and empty data otherwise. An
     * absent precompile also returns empty data (a call to an address with no code succeeds with no
     * return data), so the length check is what makes "absent" refuse rather than pass.
     */
    function _p256Verify(bytes32 digest, bytes32 r, bytes32 s, bytes32 x, bytes32 y)
        internal
        view
        returns (bool)
    {
        if (address(p256Verifier) != address(0)) {
            return p256Verifier.verify(digest, r, s, x, y);
        }

        bytes memory input = abi.encodePacked(digest, r, s, x, y);
        (bool ok, bytes memory output) = P256_PRECOMPILE.staticcall(input);
        if (!ok || output.length != 32) return false;
        return abi.decode(output, (uint256)) == 1;
    }

    /// Append a settled amount to the bounded rolling ring, evicting anything at or before now - 86400s.
    function _record(bytes32 budgetKey, uint256 amount, uint64 at) internal {
        SessionKeyTypes.HistoryEntry[] storage entries = _history[budgetKey];
        uint256 head = _head[budgetKey];

        // Half-open boundary: an entry at `now - 86400s` no longer counts.
        while (head < entries.length && uint256(entries[head].at) + SessionKeyTypes.WINDOW_SECONDS <= at) {
            ++head;
        }

        uint256 live = entries.length - head;
        if (live >= MAX_HISTORY) {
            // Compact live entries to the front, then drop the dead prefix.
            for (uint256 i = 0; i < live; ++i) {
                entries[i] = entries[head + i];
            }
            while (entries.length > live) {
                entries.pop();
            }
            head = 0;
            live = entries.length;
        }
        if (live >= MAX_HISTORY) revert RingFull(budgetKey);

        _head[budgetKey] = head;
        entries.push(SessionKeyTypes.HistoryEntry({at: at, amount: amount}));
    }

    function _historyFor(bytes32 budgetKey) internal view returns (SessionKeyTypes.HistoryEntry[] memory out) {
        SessionKeyTypes.HistoryEntry[] storage entries = _history[budgetKey];
        uint256 head = _head[budgetKey];
        uint256 live = entries.length - head;
        out = new SessionKeyTypes.HistoryEntry[](live);
        for (uint256 i = 0; i < live; ++i) {
            out[i] = entries[head + i];
        }
    }
}
