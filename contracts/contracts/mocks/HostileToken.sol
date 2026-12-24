// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @dev Tests only: a token that reports failure, or calls back into the escrow while it is being moved.
contract HostileToken {
    bool public succeeds = true;
    bytes public callback;

    function set(bool _succeeds, bytes calldata _callback) external {
        succeeds = _succeeds;
        callback = _callback;
    }

    function transfer(address, uint256) external returns (bool) {
        return _move();
    }

    function transferFrom(address, address, uint256) external returns (bool) {
        return _move();
    }

    function _move() private returns (bool) {
        if (callback.length > 0) {
            (bool ok, bytes memory reason) = msg.sender.call(callback);
            if (!ok) {
                assembly {
                    revert(add(reason, 0x20), mload(reason))
                }
            }
        }
        return succeeds;
    }
}
