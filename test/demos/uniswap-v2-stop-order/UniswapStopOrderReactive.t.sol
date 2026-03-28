// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.20;

import "../../../lib/forge-std/src/Test.sol";
import "../../../src/demos/uniswap-v2-stop-order/UniswapDemoStopOrderReactive.sol";
import "../../../lib/reactive-lib/src/interfaces/IReactive.sol";

contract UniswapStopOrderReactiveTest is Test {
    uint256 internal constant SEPOLIA_CHAIN_ID = 11155111;
    uint256 internal constant SYNC_TOPIC =
        0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1;
    bytes32 internal constant SUBSCRIPTION_REPAIR_ATTEMPTED_TOPIC =
        keccak256("SubscriptionRepairAttempted(address,address,address)");

    address internal pair = makeAddr("pair");
    address internal callback = makeAddr("callback");
    address internal client = makeAddr("client");
    address internal token0 = address(0x1000);
    address internal token1 = address(0x2000);

    UniswapDemoStopOrderReactive internal reactive;

    function setUp() public {
        reactive = new UniswapDemoStopOrderReactive(pair, callback, 0, client, true, 10_000, 8_000);
    }

    function testConstructorArmsOrderAndStoresTrackedState() public {
        (
            uint256 orderId,
            address trackedPair,
            address trackedClient,
            bool sellToken0,
            uint256 coefficient,
            uint256 threshold,
            uint8 state,
            uint8 failureReason
        ) = reactive.getTrackedOrder();

        assertEq(orderId, 0);
        assertEq(trackedPair, pair);
        assertEq(trackedClient, client);
        assertTrue(sellToken0);
        assertEq(coefficient, 10_000);
        assertEq(threshold, 8_000);
        assertEq(state, uint8(UniswapDemoStopOrderReactive.OrderState.Armed));
        assertEq(failureReason, uint8(UniswapDemoStopOrderReactive.FailureReason.None));
    }

    function testOwnerCanRepairSubscriptionsExplicitly() public {
        (
            uint256 orderIdBefore,
            address trackedPairBefore,
            address trackedClientBefore,
            bool sellToken0Before,
            uint256 coefficientBefore,
            uint256 thresholdBefore,
            uint8 stateBefore,
            uint8 failureReasonBefore
        ) = reactive.getTrackedOrder();

        vm.recordLogs();
        reactive.repairSubscriptions();
        Vm.Log[] memory entries = vm.getRecordedLogs();

        bool foundRepairAttempt;
        for (uint256 i = 0; i < entries.length; i++) {
            if (entries[i].topics[0] == SUBSCRIPTION_REPAIR_ATTEMPTED_TOPIC) {
                foundRepairAttempt = true;
            }
        }
        assertTrue(foundRepairAttempt);

        (
            uint256 orderIdAfter,
            address trackedPairAfter,
            address trackedClientAfter,
            bool sellToken0After,
            uint256 coefficientAfter,
            uint256 thresholdAfter,
            uint8 stateAfter,
            uint8 failureReasonAfter
        ) = reactive.getTrackedOrder();

        assertEq(orderIdAfter, orderIdBefore);
        assertEq(trackedPairAfter, trackedPairBefore);
        assertEq(trackedClientAfter, trackedClientBefore);
        assertEq(sellToken0After, sellToken0Before);
        assertEq(coefficientAfter, coefficientBefore);
        assertEq(thresholdAfter, thresholdBefore);
        assertEq(stateAfter, stateBefore);
        assertEq(failureReasonAfter, failureReasonBefore);
    }

    function testNonOwnerCannotRepairSubscriptions() public {
        vm.prank(makeAddr("attacker"));
        vm.expectRevert("Only owner can call this");
        reactive.repairSubscriptions();
    }

    function testSyncBelowThresholdEmitsCallbackAndMarksTriggered() public {
        vm.recordLogs();
        reactive.react(_syncLog(10 ether, 7 ether));
        Vm.Log[] memory entries = vm.getRecordedLogs();

        bool foundCallback;
        for (uint256 i = 0; i < entries.length; i++) {
            if (entries[i].topics[0] == keccak256("Callback(uint256,address,uint64,bytes)")) {
                foundCallback = true;
            }
        }
        assertTrue(foundCallback);

        (, , , , , , uint8 state,) = reactive.getTrackedOrder();
        assertEq(state, uint8(UniswapDemoStopOrderReactive.OrderState.Triggered));
    }

    function testSyncAboveThresholdDoesNotTriggerCallback() public {
        vm.recordLogs();
        reactive.react(_syncLog(10 ether, 9 ether));
        Vm.Log[] memory entries = vm.getRecordedLogs();

        assertEq(entries.length, 0);
        (, , , , , , uint8 state,) = reactive.getTrackedOrder();
        assertEq(state, uint8(UniswapDemoStopOrderReactive.OrderState.Armed));
    }

    function testRepeatedQualifyingSyncDoesNotDoubleTrigger() public {
        reactive.react(_syncLog(10 ether, 7 ether));

        vm.recordLogs();
        reactive.react(_syncLog(10 ether, 6 ether));
        Vm.Log[] memory entries = vm.getRecordedLogs();

        assertEq(entries.length, 0);
    }

    function testExecutionFailureEventMarksTrackedOrderFailed() public {
        reactive.react(_syncLog(10 ether, 7 ether));
        reactive.react(_failedLog(uint8(UniswapDemoStopOrderReactive.FailureReason.PriceNotMet)));

        (, , , , , , uint8 state, uint8 failureReason) = reactive.getTrackedOrder();
        assertEq(state, uint8(UniswapDemoStopOrderReactive.OrderState.Failed));
        assertEq(failureReason, uint8(UniswapDemoStopOrderReactive.FailureReason.PriceNotMet));
    }

    function testExecutionSuccessEventMarksTrackedOrderExecuted() public {
        reactive.react(_syncLog(10 ether, 7 ether));
        reactive.react(_executedLog());

        (, , , , , , uint8 state,) = reactive.getTrackedOrder();
        assertEq(state, uint8(UniswapDemoStopOrderReactive.OrderState.Executed));
    }

    function _executedLog() internal view returns (IReactive.LogRecord memory log) {
        log.chain_id = SEPOLIA_CHAIN_ID;
        log._contract = callback;
        log.topic_0 =
            uint256(keccak256("StopOrderExecuted(uint256,address,address,address,address,uint256,uint256)"));
        log.topic_1 = 0;
        log.topic_2 = uint256(uint160(pair));
        log.topic_3 = uint256(uint160(client));
        log.data = abi.encode(token0, token1, 1 ether, 0.7 ether);
    }

    function _failedLog(uint8 failureReason) internal view returns (IReactive.LogRecord memory log) {
        log.chain_id = SEPOLIA_CHAIN_ID;
        log._contract = callback;
        log.topic_0 =
            uint256(keccak256("StopOrderExecutionFailed(uint256,address,address,uint8,string)"));
        log.topic_1 = 0;
        log.topic_2 = uint256(uint160(pair));
        log.topic_3 = uint256(uint160(client));
        log.data = abi.encode(failureReason, "Price not met");
    }

    function _syncLog(uint112 reserve0, uint112 reserve1) internal view returns (IReactive.LogRecord memory log) {
        log.chain_id = SEPOLIA_CHAIN_ID;
        log._contract = pair;
        log.topic_0 = SYNC_TOPIC;
        log.data = abi.encode(UniswapDemoStopOrderReactive.Reserves({reserve0: reserve0, reserve1: reserve1}));
    }
}
