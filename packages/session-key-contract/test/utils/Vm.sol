// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SessionKeyTypes} from "../../src/SessionKeyTypes.sol";

/// The subset of the Foundry cheatcode interface these tests use, so the package needs no forge-std
/// submodule: a fresh checkout must compile with `forge test` and nothing else.
interface Vm {
    function warp(uint256) external;
    function prank(address) external;
    function expectRevert(bytes4) external;
    function expectRevert(bytes calldata) external;
    function chainId(uint256) external;
    function sign(uint256, bytes32) external returns (uint8, bytes32, bytes32);
    function addr(uint256) external returns (address);
    function skip(bool) external;
    function envOr(string calldata, string calldata) external returns (string memory);
    function createSelectFork(string calldata) external returns (uint256);
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

/// Assertions without forge-std. A failing `require` fails the test with the message.
library Asrt {
    function eq(SessionKeyTypes.Rule a, SessionKeyTypes.Rule b, string memory message) internal pure {
        require(a == b, message);
    }

    function eq(uint256 a, uint256 b, string memory message) internal pure {
        require(a == b, message);
    }

    function eq(address a, address b, string memory message) internal pure {
        require(a == b, message);
    }

    function eqStr(string memory a, string memory b, string memory message) internal pure {
        require(keccak256(bytes(a)) == keccak256(bytes(b)), message);
    }
}
