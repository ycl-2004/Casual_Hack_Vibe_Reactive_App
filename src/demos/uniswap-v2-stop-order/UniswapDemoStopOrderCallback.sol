// SPDX-License-Identifier: GPL-2.0-or-later

pragma solidity ^0.8.20;

import "../../../lib/reactive-lib/src/abstract-base/AbstractCallback.sol";
import "../../../lib/openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import "../../../lib/openzeppelin-contracts/contracts/token/ERC20/utils/SafeERC20.sol";
import "../../../lib/v2-periphery/contracts/interfaces/IUniswapV2Router02.sol";
import "../../../lib/v2-core/contracts/interfaces/IUniswapV2Pair.sol";

contract UniswapDemoStopOrderCallback is AbstractCallback {
    using SafeERC20 for IERC20;

    enum OrderState {
        Created,
        Armed,
        Triggered,
        Executed,
        Failed,
        Cancelled
    }

    enum FailureReason {
        None,
        PriceNotMet,
        InsufficientAllowance,
        InsufficientBalance,
        SwapFailed,
        InvalidState,
        MissingOrder
    }

    struct ThresholdConfig {
        bool sellToken0;
        uint256 coefficient;
        uint256 threshold;
    }

    struct StopOrder {
        uint256 id;
        address pair;
        address client;
        address tokenSell;
        address tokenBuy;
        uint256 amount;
        ThresholdConfig thresholdConfig;
        OrderState state;
        FailureReason failureReason;
        uint256 createdAt;
        uint256 updatedAt;
    }

    event StopOrderCreated(
        uint256 indexed orderId,
        address indexed pair,
        address indexed client,
        bool sellToken0,
        address tokenSell,
        address tokenBuy,
        uint256 amount,
        uint256 coefficient,
        uint256 threshold
    );

    event StopOrderExecuted(
        uint256 indexed orderId,
        address indexed pair,
        address indexed client,
        address tokenSell,
        address tokenBuy,
        uint256 amountIn,
        uint256 amountOut
    );

    event StopOrderExecutionFailed(
        uint256 indexed orderId,
        address indexed pair,
        address indexed client,
        uint8 reason,
        string message
    );

    event StopOrderCancelled(uint256 indexed orderId, address indexed pair, address indexed client);

    uint256 private constant DEADLINE_OFFSET = 300;

    address public immutable owner;
    IUniswapV2Router02 public immutable router;

    StopOrder private order;
    bool private orderExists;
    uint256 public nextOrderId;

    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner can call this");
        _;
    }

    constructor(address _callbackSender, address _router) AbstractCallback(_callbackSender) payable {
        owner = msg.sender;
        router = IUniswapV2Router02(_router);
    }

    function createStopOrder(
        address pair,
        bool sellToken0,
        uint256 amount,
        uint256 coefficient,
        uint256 threshold
    ) external onlyOwner returns (uint256 orderId) {
        require(pair != address(0), "Invalid pair");
        require(amount > 0, "Invalid amount");
        require(coefficient > 0 && threshold > 0, "Invalid threshold");
        require(!_hasLiveOrder(), "Active order exists");

        address token0 = IUniswapV2Pair(pair).token0();
        address token1 = IUniswapV2Pair(pair).token1();
        (uint112 reserve0, uint112 reserve1,) = IUniswapV2Pair(pair).getReserves();

        require(reserve0 > 0 && reserve1 > 0, "Pair has no liquidity");

        orderId = nextOrderId++;
        order = StopOrder({
            id: orderId,
            pair: pair,
            client: owner,
            tokenSell: sellToken0 ? token0 : token1,
            tokenBuy: sellToken0 ? token1 : token0,
            amount: amount,
            thresholdConfig: ThresholdConfig({sellToken0: sellToken0, coefficient: coefficient, threshold: threshold}),
            state: OrderState.Created,
            failureReason: FailureReason.None,
            createdAt: block.timestamp,
            updatedAt: block.timestamp
        });
        orderExists = true;

        emit StopOrderCreated(
            orderId,
            pair,
            owner,
            sellToken0,
            order.tokenSell,
            order.tokenBuy,
            amount,
            coefficient,
            threshold
        );
    }

    function cancelStopOrder(uint256 orderId) external onlyOwner {
        require(orderExists && order.id == orderId, "Unknown order");
        require(order.state == OrderState.Created || order.state == OrderState.Armed, "Order not cancellable");

        order.state = OrderState.Cancelled;
        order.updatedAt = block.timestamp;

        emit StopOrderCancelled(order.id, order.pair, order.client);
    }

    function stop(address, uint256 orderId) external authorizedSenderOnly {
        _executeStopOrder(orderId);
    }

    function manualExecuteStopOrder(uint256 orderId) external onlyOwner {
        _executeStopOrder(orderId);
    }

    function _executeStopOrder(uint256 orderId) internal {
        if (!orderExists || order.id != orderId) {
            revert("Unknown order");
        }

        if (!_isExecutableState(order.state)) {
            _recordFailure(FailureReason.InvalidState, "Order is not executable");
            return;
        }

        order.state = OrderState.Triggered;
        order.updatedAt = block.timestamp;

        (uint112 reserve0, uint112 reserve1,) = IUniswapV2Pair(order.pair).getReserves();
        if (!_belowThreshold(order.thresholdConfig.sellToken0, reserve0, reserve1, order.thresholdConfig.coefficient, order.thresholdConfig.threshold)) {
            _recordFailure(FailureReason.PriceNotMet, "Price not met");
            return;
        }

        uint256 allowance = IERC20(order.tokenSell).allowance(order.client, address(this));
        if (allowance < order.amount) {
            _recordFailure(FailureReason.InsufficientAllowance, "Allowance too low");
            return;
        }

        uint256 balance = IERC20(order.tokenSell).balanceOf(order.client);
        if (balance < order.amount) {
            _recordFailure(FailureReason.InsufficientBalance, "Balance too low");
            return;
        }

        IERC20(order.tokenSell).safeTransferFrom(order.client, address(this), order.amount);
        IERC20(order.tokenSell).forceApprove(address(router), order.amount);

        address[] memory path = new address[](2);
        path[0] = order.tokenSell;
        path[1] = order.tokenBuy;

        try router.swapExactTokensForTokens(
            order.amount, 0, path, address(this), block.timestamp + DEADLINE_OFFSET
        ) returns (uint256[] memory amounts) {
            IERC20(order.tokenBuy).safeTransfer(order.client, amounts[1]);

            order.state = OrderState.Executed;
            order.failureReason = FailureReason.None;
            order.updatedAt = block.timestamp;

            emit StopOrderExecuted(
                order.id,
                order.pair,
                order.client,
                order.tokenSell,
                order.tokenBuy,
                order.amount,
                amounts[1]
            );
        } catch Error(string memory reason) {
            _refundSellToken();
            _recordFailure(FailureReason.SwapFailed, reason);
        } catch {
            _refundSellToken();
            _recordFailure(FailureReason.SwapFailed, "Swap failed");
        }
    }

    function getOrderView(uint256 orderId)
        external
        view
        returns (
            uint256 storedOrderId,
            address pair,
            address client,
            bool sellToken0,
            uint256 amount,
            uint256 coefficient,
            uint256 threshold,
            uint8 state,
            uint8 failureReason
        )
    {
        require(orderExists && order.id == orderId, "Unknown order");

        return (
            order.id,
            order.pair,
            order.client,
            order.thresholdConfig.sellToken0,
            order.amount,
            order.thresholdConfig.coefficient,
            order.thresholdConfig.threshold,
            uint8(order.state),
            uint8(order.failureReason)
        );
    }

    function hasOrder() external view returns (bool) {
        return orderExists;
    }

    function _hasLiveOrder() internal view returns (bool) {
        if (!orderExists) {
            return false;
        }

        return order.state == OrderState.Created || order.state == OrderState.Armed || order.state == OrderState.Triggered;
    }

    function _isExecutableState(OrderState state) internal pure returns (bool) {
        return state == OrderState.Created || state == OrderState.Armed;
    }

    function _refundSellToken() internal {
        uint256 balance = IERC20(order.tokenSell).balanceOf(address(this));
        if (balance > 0) {
            IERC20(order.tokenSell).safeTransfer(order.client, balance);
        }
    }

    function _recordFailure(FailureReason reason, string memory message) internal {
        order.state = OrderState.Failed;
        order.failureReason = reason;
        order.updatedAt = block.timestamp;

        emit StopOrderExecutionFailed(order.id, order.pair, order.client, uint8(reason), message);
    }

    function _belowThreshold(
        bool sellToken0,
        uint112 reserve0,
        uint112 reserve1,
        uint256 coefficient,
        uint256 threshold
    ) internal pure returns (bool) {
        if (sellToken0) {
            return (uint256(reserve1) * coefficient) / uint256(reserve0) <= threshold;
        }

        return (uint256(reserve0) * coefficient) / uint256(reserve1) <= threshold;
    }
}
