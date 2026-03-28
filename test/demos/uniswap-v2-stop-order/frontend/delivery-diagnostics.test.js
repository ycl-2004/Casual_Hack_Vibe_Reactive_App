import test from "node:test";
import assert from "node:assert/strict";

import {
  buildDeliveryDiagnostics,
  collectDeliveryCheckpointEvents
} from "../../../../src/demos/uniswap-v2-stop-order/frontend/delivery-diagnostics.js";

test("collects the latest checkpoints across pair reactive and callback trails", () => {
  const result = collectDeliveryCheckpointEvents({
    pairEvents: [
      { blockNumber: 201, name: "Sync" },
      { blockNumber: 220, name: "Sync" }
    ],
    reactiveEvents: [
      { blockNumber: 210, name: "StopOrderConfigured" },
      { blockNumber: 221, name: "StopOrderTriggerAttempted" },
      { blockNumber: 225, name: "StopOrderExecutionRecorded" }
    ],
    callbackEvents: [
      { blockNumber: 222, name: "StopOrderExecuted" }
    ]
  });

  assert.equal(result.pairSync?.blockNumber, 220);
  assert.equal(result.reactiveLatestEvent?.blockNumber, 225);
  assert.equal(result.triggerAttempt?.blockNumber, 221);
  assert.equal(result.callbackExecution?.blockNumber, 222);
});

test("classifies pair-updated but reactive-stalled delivery", () => {
  const result = buildDeliveryDiagnostics({
    reactiveBalanceWei: 3n,
    debtWei: 0n,
    thresholdState: "below",
    pairSync: { blockNumber: 220 },
    reactiveLatestEvent: { blockNumber: 210, name: "StopOrderConfigured" },
    triggerAttempt: null,
    callbackExecution: null
  });

  assert.equal(result.health.code, "qualifying_sync_without_trigger");
  assert.match(result.health.headline, /reactive did not continue/i);
  assert.equal(result.checkpoints.latestPairSyncBlock, 220);
  assert.equal(result.recommendedActions[0], "inspect_subscription_delivery");
});

test("classifies debt as the primary delivery blocker", () => {
  const result = buildDeliveryDiagnostics({
    reactiveBalanceWei: 2n,
    debtWei: 5n,
    thresholdState: "below",
    pairSync: { blockNumber: 220 },
    reactiveLatestEvent: null,
    triggerAttempt: null,
    callbackExecution: null
  });

  assert.equal(result.health.code, "paused_by_debt");
  assert.match(result.health.body, /coverDebt/i);
  assert.deepEqual(result.recommendedActions.slice(0, 2), ["fund_reactive", "cover_debt"]);
});

test("classifies callback not reached after trigger attempt", () => {
  const result = buildDeliveryDiagnostics({
    reactiveBalanceWei: 6n,
    debtWei: 0n,
    thresholdState: "below",
    pairSync: { blockNumber: 220 },
    reactiveLatestEvent: { blockNumber: 221, name: "StopOrderTriggerAttempted" },
    triggerAttempt: { blockNumber: 221, name: "StopOrderTriggerAttempted" },
    callbackExecution: null
  });

  assert.equal(result.health.code, "callback_not_reached");
  assert.equal(result.checkpoints.latestTriggerAttemptBlock, 221);
  assert.match(result.health.body, /callback/i);
});

test("classifies healthy delivery when callback execution is observed", () => {
  const result = buildDeliveryDiagnostics({
    reactiveBalanceWei: 6n,
    debtWei: 0n,
    thresholdState: "below",
    pairSync: { blockNumber: 220 },
    reactiveLatestEvent: { blockNumber: 221, name: "StopOrderExecutionRecorded" },
    triggerAttempt: { blockNumber: 221, name: "StopOrderTriggerAttempted" },
    callbackExecution: { blockNumber: 222, name: "StopOrderExecuted" }
  });

  assert.equal(result.health.code, "healthy");
  assert.equal(result.checkpoints.latestCallbackExecutionBlock, 222);
  assert.match(result.health.headline, /healthy/i);
});
