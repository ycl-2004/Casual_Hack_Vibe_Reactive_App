import test from "node:test";
import assert from "node:assert/strict";

import {
  computeLiquidityProfile,
  computeDerivedMetrics,
  formatTokenAmount,
  predictTriggerImpact
} from "../../../../src/demos/uniswap-v2-stop-order/frontend/derived-metrics.js";

test("computeDerivedMetrics explains threshold distance and liquidity imbalance", () => {
  const result = computeDerivedMetrics({
    sellToken0: true,
    coefficient: "10000",
    threshold: "9500",
    reserve0: 15.1,
    reserve1: 6.925150764484249
  });

  assert.equal(result.observedPrice, "4586.19");
  assert.equal(result.distanceToThreshold, "-4913.81");
  assert.equal(result.thresholdState, "below");
  assert.equal(result.triggerReadiness, "ready");
  assert.equal(result.imbalanceLeader, "token0");
});

test("predictTriggerImpact highlights reserve direction and explicit threshold semantics", () => {
  const result = predictTriggerImpact({
    sellToken0: true,
    coefficient: "10000",
    threshold: "8000",
    reserve0: 10,
    reserve1: 10,
    transferAmount: "0.02",
    amount0Out: "0",
    amount1Out: "0.005"
  });

  assert.equal(result.projectedReserve0, "10.02");
  assert.equal(result.projectedReserve1, "9.995");
  assert.equal(result.direction, "pushes price down");
  assert.equal(result.triggerCondition, "not_yet_satisfied");
  assert.equal(result.thresholdDirection, "moving_toward_threshold");
  assert.equal(result.balanceTendency, "away from balance");
});

test("predictTriggerImpact can simulate reverse liquidity experiments independently of order direction", () => {
  const result = predictTriggerImpact({
    sellToken0: true,
    inputTokenSide: "token1",
    coefficient: "10000",
    threshold: "9500",
    reserve0: 15.2,
    reserve1: 6.91,
    transferAmount: "0.02",
    amount0Out: "0.005",
    amount1Out: "0"
  });

  assert.equal(result.projectedReserve0, "15.195");
  assert.equal(result.projectedReserve1, "6.93");
  assert.equal(result.balanceTendency, "toward balance");
});

test("predictTriggerImpact distinguishes already-satisfied thresholds from deeper moves", () => {
  const result = predictTriggerImpact({
    sellToken0: true,
    coefficient: "10000",
    threshold: "9500",
    reserve0: 10,
    reserve1: 8,
    transferAmount: "0.02",
    amount0Out: "0",
    amount1Out: "0.02"
  });

  assert.equal(result.triggerCondition, "already_satisfied");
  assert.equal(result.thresholdDirection, "moving_deeper_below");
});

test("formatTokenAmount trims noisy decimals for dashboard display", () => {
  assert.equal(formatTokenAmount(93.07484923551576), "93.0748");
  assert.equal(formatTokenAmount(84.9), "84.9");
});

test("computeLiquidityProfile flags when the pool has drifted far from the baseline", () => {
  const result = computeLiquidityProfile({
    reserve0: 15.201,
    reserve1: 6.9102,
    token0Symbol: "TK2",
    token1Symbol: "TK1",
    baselineReserve0: 10,
    baselineReserve1: 10
  });

  assert.equal(result.health, "dirty");
  assert.equal(result.dominantToken, "TK2");
  assert.match(result.recommendation, /fresh pair|reverse swap/i);
});
