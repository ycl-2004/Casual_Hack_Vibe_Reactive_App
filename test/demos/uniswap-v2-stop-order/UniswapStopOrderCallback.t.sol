// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.20;

import "../../../lib/forge-std/src/Test.sol";
import "../../../src/demos/uniswap-v2-stop-order/UniswapDemoStopOrderCallback.sol";
import "./utils/MockStopOrderDeps.sol";

contract UniswapStopOrderCallbackTest is Test {
    uint256 internal constant ORDER_AMOUNT = 1 ether;
    uint256 internal constant COEFFICIENT = 10_000;
    uint256 internal constant THRESHOLD = 8_000;

    address internal owner = makeAddr("owner");
    address internal callbackSender = makeAddr("callbackSender");

    MockERC20 internal token0;
    MockERC20 internal token1;
    MockPair internal pair;
    MockRouter internal router;
    UniswapDemoStopOrderCallback internal callback;

    function setUp() public {
        token0 = new MockERC20("Token0", "TK0");
        token1 = new MockERC20("Token1", "TK1");
        pair = new MockPair(address(token0), address(token1));
        router = new MockRouter();

        vm.prank(owner);
        callback = new UniswapDemoStopOrderCallback(callbackSender, address(router));
    }

    function testCreateStopOrderStoresExplicitOrderState() public {
        pair.setReserves(10 ether, 10 ether);
        token0.mint(owner, ORDER_AMOUNT);

        vm.startPrank(owner);
        token0.approve(address(callback), ORDER_AMOUNT);
        uint256 orderId = callback.createStopOrder(address(pair), true, ORDER_AMOUNT, COEFFICIENT, THRESHOLD);
        vm.stopPrank();

        (
            uint256 storedOrderId,
            address storedPair,
            address client,
            bool sellToken0,
            uint256 amount,
            uint256 coefficient,
            uint256 threshold,
            uint8 state,
            uint8 failureReason
        ) = callback.getOrderView(orderId);

        assertEq(storedOrderId, orderId);
        assertEq(storedPair, address(pair));
        assertEq(client, owner);
        assertTrue(sellToken0);
        assertEq(amount, ORDER_AMOUNT);
        assertEq(coefficient, COEFFICIENT);
        assertEq(threshold, THRESHOLD);
        assertEq(state, uint8(UniswapDemoStopOrderCallback.OrderState.Created));
        assertEq(failureReason, uint8(UniswapDemoStopOrderCallback.FailureReason.None));
    }

    function testStopExecutesConfiguredOrderAndMarksExecuted() public {
        _createOrderAndApprove();
        pair.setReserves(10 ether, 7 ether);
        router.setSwapBehavior(false, 0.7 ether);

        vm.prank(callbackSender);
        callback.stop(address(0), 0);

        (, , , , , , , uint8 state,) = callback.getOrderView(0);

        assertEq(state, uint8(UniswapDemoStopOrderCallback.OrderState.Executed));
        assertEq(token0.balanceOf(owner), 0);
        assertEq(token1.balanceOf(owner), 0.7 ether);
    }

    function testManualExecuteExecutesConfiguredOrderAndMarksExecuted() public {
        _createOrderAndApprove();
        pair.setReserves(10 ether, 7 ether);
        router.setSwapBehavior(false, 0.7 ether);

        vm.prank(owner);
        callback.manualExecuteStopOrder(0);

        (, , , , , , , uint8 state,) = callback.getOrderView(0);

        assertEq(state, uint8(UniswapDemoStopOrderCallback.OrderState.Executed));
        assertEq(token0.balanceOf(owner), 0);
        assertEq(token1.balanceOf(owner), 0.7 ether);
    }

    function testStopRecordsFailureWhenAllowanceMissing() public {
        pair.setReserves(10 ether, 10 ether);
        token0.mint(owner, ORDER_AMOUNT);

        vm.prank(owner);
        callback.createStopOrder(address(pair), true, ORDER_AMOUNT, COEFFICIENT, THRESHOLD);

        pair.setReserves(10 ether, 7 ether);

        vm.prank(callbackSender);
        callback.stop(address(0), 0);

        (, , , , , , , uint8 state, uint8 failureReason) = callback.getOrderView(0);
        assertEq(state, uint8(UniswapDemoStopOrderCallback.OrderState.Failed));
        assertEq(failureReason, uint8(UniswapDemoStopOrderCallback.FailureReason.InsufficientAllowance));
    }

    function testStopRecordsFailureWhenPriceRecoveredBeforeExecution() public {
        _createOrderAndApprove();
        pair.setReserves(10 ether, 9 ether);

        vm.prank(callbackSender);
        callback.stop(address(0), 0);

        (, , , , , , , uint8 state, uint8 failureReason) = callback.getOrderView(0);
        assertEq(state, uint8(UniswapDemoStopOrderCallback.OrderState.Failed));
        assertEq(failureReason, uint8(UniswapDemoStopOrderCallback.FailureReason.PriceNotMet));
    }

    function testUnauthorizedCallerCannotExecuteStopOrder() public {
        _createOrderAndApprove();
        pair.setReserves(10 ether, 7 ether);

        vm.expectRevert("Authorized sender only");
        callback.stop(address(0), 0);
    }

    function testNonOwnerCannotManualExecuteStopOrder() public {
        _createOrderAndApprove();
        pair.setReserves(10 ether, 7 ether);

        vm.expectRevert("Only owner can call this");
        callback.manualExecuteStopOrder(0);
    }

    function _createOrderAndApprove() internal {
        pair.setReserves(10 ether, 10 ether);
        token0.mint(owner, ORDER_AMOUNT);

        vm.startPrank(owner);
        token0.approve(address(callback), ORDER_AMOUNT);
        callback.createStopOrder(address(pair), true, ORDER_AMOUNT, COEFFICIENT, THRESHOLD);
        vm.stopPrank();
    }
}
