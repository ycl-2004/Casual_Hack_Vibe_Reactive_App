// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.20;

import "../../../../lib/openzeppelin-contracts/contracts/token/ERC20/ERC20.sol";

contract MockERC20 is ERC20 {
    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract MockPair {
    address public immutable token0;
    address public immutable token1;

    uint112 private reserve0;
    uint112 private reserve1;

    constructor(address token0_, address token1_) {
        token0 = token0_;
        token1 = token1_;
    }

    function setReserves(uint112 reserve0_, uint112 reserve1_) external {
        reserve0 = reserve0_;
        reserve1 = reserve1_;
    }

    function getReserves() external view returns (uint112, uint112, uint32) {
        return (reserve0, reserve1, 0);
    }
}

contract MockRouter {
    bool public shouldRevert;
    uint256 public quotedAmountOut;

    function setSwapBehavior(bool shouldRevert_, uint256 quotedAmountOut_) external {
        shouldRevert = shouldRevert_;
        quotedAmountOut = quotedAmountOut_;
    }

    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256,
        address[] calldata path,
        address to,
        uint256
    ) external returns (uint256[] memory amounts) {
        if (shouldRevert) {
            revert("MOCK_SWAP_FAILED");
        }

        MockERC20(path[1]).mint(to, quotedAmountOut);

        amounts = new uint256[](2);
        amounts[0] = amountIn;
        amounts[1] = quotedAmountOut;
    }
}
