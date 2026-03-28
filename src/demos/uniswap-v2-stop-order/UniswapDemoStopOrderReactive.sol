// SPDX-License-Identifier: GPL-2.0-or-later

pragma solidity ^0.8.20;

import "../../../lib/reactive-lib/src/interfaces/IReactive.sol";
import "../../../lib/reactive-lib/src/abstract-base/AbstractReactive.sol";

contract UniswapDemoStopOrderReactive is IReactive, AbstractReactive {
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

    struct Reserves {
        uint112 reserve0;
        uint112 reserve1;
    }

    struct ThresholdConfig {
        bool sellToken0;
        uint256 coefficient;
        uint256 threshold;
    }

    struct TrackedOrder {
        uint256 id;
        address pair;
        address client;
        ThresholdConfig thresholdConfig;
        OrderState state;
        FailureReason failureReason;
    }

    event StopOrderConfigured(
        uint256 indexed orderId,
        address indexed pair,
        address indexed client,
        bool sellToken0,
        uint256 coefficient,
        uint256 threshold
    );

    event StopOrderTriggerAttempted(
        uint256 indexed orderId,
        address indexed pair,
        address indexed client,
        uint256 observedPrice,
        uint256 threshold
    );

    event StopOrderExecutionRecorded(
        uint256 indexed orderId,
        address indexed pair,
        address indexed client,
        uint8 state,
        uint8 failureReason
    );

    event SubscriptionRepairAttempted(address indexed operator, address indexed pair, address indexed callback);

    event SubscriptionRegistered(address indexed operator, address indexed target, uint256 indexed topic0);

    uint256 private constant SEPOLIA_CHAIN_ID = 11155111;
    uint256 private constant UNISWAP_V2_SYNC_TOPIC_0 =
        0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1;
    uint256 private constant STOP_ORDER_EXECUTED_TOPIC_0 =
        uint256(keccak256("StopOrderExecuted(uint256,address,address,address,address,uint256,uint256)"));
    uint256 private constant STOP_ORDER_FAILED_TOPIC_0 =
        uint256(keccak256("StopOrderExecutionFailed(uint256,address,address,uint8,string)"));
    uint256 private constant STOP_ORDER_CANCELLED_TOPIC_0 =
        uint256(keccak256("StopOrderCancelled(uint256,address,address)"));
    uint64 private constant CALLBACK_GAS_LIMIT = 1000000;

    address public immutable owner;
    address public immutable watchedPair;
    address public immutable stopOrderCallback;

    TrackedOrder private trackedOrder;
    bool private trackedOrderExists;

    constructor(
        address _pair,
        address _stopOrderCallback,
        uint256 _orderId,
        address _client,
        bool _sellToken0,
        uint256 _coefficient,
        uint256 _threshold
    ) payable {
        require(_pair != address(0), "Invalid pair");
        require(_stopOrderCallback != address(0), "Invalid callback");
        require(_client != address(0), "Invalid client");
        require(_coefficient > 0 && _threshold > 0, "Invalid threshold");

        owner = msg.sender;
        watchedPair = _pair;
        stopOrderCallback = _stopOrderCallback;
        trackedOrder = TrackedOrder({
            id: _orderId,
            pair: _pair,
            client: _client,
            thresholdConfig: ThresholdConfig({
                sellToken0: _sellToken0,
                coefficient: _coefficient,
                threshold: _threshold
            }),
            state: OrderState.Armed,
            failureReason: FailureReason.None
        });
        trackedOrderExists = true;

        _registerSubscriptions();

        emit StopOrderConfigured(_orderId, _pair, _client, _sellToken0, _coefficient, _threshold);
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner can call this");
        _;
    }

    function react(LogRecord calldata log) external vmOnly {
        if (log._contract == stopOrderCallback) {
            _handleCallbackEvent(log);
            return;
        }

        if (log._contract == watchedPair && log.topic_0 == UNISWAP_V2_SYNC_TOPIC_0) {
            _handleSync(log);
        }
    }

    function getTrackedOrder()
        external
        view
        returns (
            uint256 orderId,
            address pair,
            address client,
            bool sellToken0,
            uint256 coefficient,
            uint256 threshold,
            uint8 state,
            uint8 failureReason
        )
    {
        require(trackedOrderExists, "No tracked order");

        return (
            trackedOrder.id,
            trackedOrder.pair,
            trackedOrder.client,
            trackedOrder.thresholdConfig.sellToken0,
            trackedOrder.thresholdConfig.coefficient,
            trackedOrder.thresholdConfig.threshold,
            uint8(trackedOrder.state),
            uint8(trackedOrder.failureReason)
        );
    }

    function repairSubscriptions() external onlyOwner {
        emit SubscriptionRepairAttempted(msg.sender, watchedPair, stopOrderCallback);
        _registerSubscriptions();
    }

    function _handleCallbackEvent(LogRecord calldata log) internal {
        if (!trackedOrderExists || trackedOrder.id != log.topic_1) {
            return;
        }

        if (log.topic_0 == STOP_ORDER_EXECUTED_TOPIC_0) {
            trackedOrder.state = OrderState.Executed;
            trackedOrder.failureReason = FailureReason.None;
            emit StopOrderExecutionRecorded(trackedOrder.id, trackedOrder.pair, trackedOrder.client, uint8(OrderState.Executed), uint8(FailureReason.None));
        } else if (log.topic_0 == STOP_ORDER_FAILED_TOPIC_0) {
            (uint8 reason,) = abi.decode(log.data, (uint8, string));
            trackedOrder.state = OrderState.Failed;
            trackedOrder.failureReason = FailureReason(reason);
            emit StopOrderExecutionRecorded(trackedOrder.id, trackedOrder.pair, trackedOrder.client, uint8(OrderState.Failed), reason);
        } else if (log.topic_0 == STOP_ORDER_CANCELLED_TOPIC_0) {
            trackedOrder.state = OrderState.Cancelled;
            trackedOrder.failureReason = FailureReason.None;
            emit StopOrderExecutionRecorded(trackedOrder.id, trackedOrder.pair, trackedOrder.client, uint8(OrderState.Cancelled), uint8(FailureReason.None));
        }
    }

    function _registerSubscriptions() internal {
        _subscribeTo(watchedPair, UNISWAP_V2_SYNC_TOPIC_0);
        _subscribeTo(stopOrderCallback, STOP_ORDER_EXECUTED_TOPIC_0);
        _subscribeTo(stopOrderCallback, STOP_ORDER_FAILED_TOPIC_0);
        _subscribeTo(stopOrderCallback, STOP_ORDER_CANCELLED_TOPIC_0);
    }

    function _subscribeTo(address target, uint256 topic0) internal {
        if (vm) {
            return;
        }

        service.subscribe(SEPOLIA_CHAIN_ID, target, topic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        emit SubscriptionRegistered(msg.sender, target, topic0);
    }

    function _handleSync(LogRecord calldata log) internal {
        if (!trackedOrderExists || trackedOrder.state != OrderState.Armed) {
            return;
        }

        Reserves memory reserves = abi.decode(log.data, (Reserves));
        uint256 observedPrice = _calculateObservedPrice(
            trackedOrder.thresholdConfig.sellToken0,
            reserves.reserve0,
            reserves.reserve1,
            trackedOrder.thresholdConfig.coefficient
        );

        if (!_belowThreshold(reserves, trackedOrder.thresholdConfig)) {
            return;
        }

        trackedOrder.state = OrderState.Triggered;

        emit StopOrderTriggerAttempted(
            trackedOrder.id,
            trackedOrder.pair,
            trackedOrder.client,
            observedPrice,
            trackedOrder.thresholdConfig.threshold
        );

        bytes memory payload = abi.encodeWithSignature("stop(address,uint256)", address(0), trackedOrder.id);
        emit Callback(SEPOLIA_CHAIN_ID, stopOrderCallback, CALLBACK_GAS_LIMIT, payload);
    }

    function _belowThreshold(Reserves memory sync, ThresholdConfig memory config) internal pure returns (bool) {
        return _calculateObservedPrice(config.sellToken0, sync.reserve0, sync.reserve1, config.coefficient) <= config.threshold;
    }

    function _calculateObservedPrice(
        bool sellToken0,
        uint112 reserve0,
        uint112 reserve1,
        uint256 coefficient
    ) internal pure returns (uint256) {
        if (sellToken0) {
            return (uint256(reserve1) * coefficient) / uint256(reserve0);
        }

        return (uint256(reserve0) * coefficient) / uint256(reserve1);
    }
}
