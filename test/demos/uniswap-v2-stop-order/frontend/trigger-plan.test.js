import test from "node:test";
import assert from "node:assert/strict";

import {
  computeAmountOutRaw,
  computeObservedPriceRaw,
  findTriggerPlan,
  simulateTriggerPlan
} from "../../../../src/demos/uniswap-v2-stop-order/trigger-plan.js";

test("computeAmountOutRaw applies the Uniswap V2 fee formula", () => {
  const amountOut = computeAmountOutRaw({
    amountIn: 1_000_000_000_000_000_000n,
    reserveIn: 10_000_000_000_000_000_000n,
    reserveOut: 10_000_000_000_000_000_000n
  });

  assert.equal(amountOut, 906610893880149131n);
});

test("findTriggerPlan computes a token0 input that pushes sellToken0 orders below threshold", () => {
  const result = findTriggerPlan({
    sellToken0: true,
    coefficient: 10_000n,
    threshold: 8_000n,
    reserve0: 10_000_000_000_000_000_000n,
    reserve1: 10_000_000_000_000_000_000n
  });

  assert.equal(result.status, "computed");
  assert.ok(result.minimumInputAmount > 0n);
  assert.ok(result.recommendedInputAmount >= result.minimumInputAmount);
  assert.ok(result.plan.amount1Out > 0n);
  assert.equal(result.plan.amount0Out, 0n);
  assert.ok(result.plan.observedPriceAfter <= 8_000n);
  assert.ok(result.plan.observedPriceBefore > 8_000n);
});

test("findTriggerPlan computes a token1 input that pushes sellToken1 orders below threshold", () => {
  const result = findTriggerPlan({
    sellToken0: false,
    coefficient: 10_000n,
    threshold: 8_000n,
    reserve0: 10_000_000_000_000_000_000n,
    reserve1: 10_000_000_000_000_000_000n
  });

  assert.equal(result.status, "computed");
  assert.ok(result.plan.amount0Out > 0n);
  assert.equal(result.plan.amount1Out, 0n);
  assert.ok(result.plan.observedPriceAfter <= 8_000n);
});

test("findTriggerPlan recognizes when the pair is already below threshold", () => {
  const result = findTriggerPlan({
    sellToken0: true,
    coefficient: 10_000n,
    threshold: 9_500n,
    reserve0: 10_000_000_000_000_000_000n,
    reserve1: 8_000_000_000_000_000_000n
  });

  assert.equal(result.status, "already_satisfied");
  assert.ok(result.minimumInputAmount > 0n);
  assert.ok(result.recommendedInputAmount >= result.minimumInputAmount);
  assert.ok(result.plan.amount1Out > 0n);
  assert.ok(result.plan.observedPriceAfter <= 9_500n);
});

test("simulateTriggerPlan returns projected reserves consistent with observed price math", () => {
  const plan = simulateTriggerPlan({
    sellToken0: true,
    coefficient: 10_000n,
    threshold: 8_000n,
    reserve0: 10_000_000_000_000_000_000n,
    reserve1: 10_000_000_000_000_000_000n,
    inputAmount: 3_000_000_000_000_000_000n
  });

  const observedFromProjection = computeObservedPriceRaw({
    sellToken0: true,
    coefficient: 10_000n,
    reserve0: plan.reserve0After,
    reserve1: plan.reserve1After
  });

  assert.equal(plan.observedPriceAfter, observedFromProjection);
});
