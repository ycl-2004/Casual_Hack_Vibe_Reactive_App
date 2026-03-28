function ceilMulDiv(value, numerator, denominator) {
  return (value * numerator + denominator - 1n) / denominator;
}

export function computeObservedPriceRaw({ sellToken0, coefficient, reserve0, reserve1 }) {
  const reserve0Big = BigInt(reserve0);
  const reserve1Big = BigInt(reserve1);
  const coefficientBig = BigInt(coefficient);

  if (sellToken0) {
    return (reserve1Big * coefficientBig) / reserve0Big;
  }

  return (reserve0Big * coefficientBig) / reserve1Big;
}

export function computeAmountOutRaw({ amountIn, reserveIn, reserveOut }) {
  const amountInBig = BigInt(amountIn);
  const reserveInBig = BigInt(reserveIn);
  const reserveOutBig = BigInt(reserveOut);

  if (amountInBig <= 0n) return 0n;

  const amountInWithFee = amountInBig * 997n;
  return (amountInWithFee * reserveOutBig) / (reserveInBig * 1000n + amountInWithFee);
}

export function simulateTriggerPlan({
  sellToken0,
  coefficient,
  threshold,
  reserve0,
  reserve1,
  inputAmount
}) {
  const reserve0Big = BigInt(reserve0);
  const reserve1Big = BigInt(reserve1);
  const inputAmountBig = BigInt(inputAmount);

  let nextReserve0 = reserve0Big;
  let nextReserve1 = reserve1Big;
  let amount0Out = 0n;
  let amount1Out = 0n;

  if (sellToken0) {
    amount1Out = computeAmountOutRaw({
      amountIn: inputAmountBig,
      reserveIn: reserve0Big,
      reserveOut: reserve1Big
    });
    nextReserve0 = reserve0Big + inputAmountBig;
    nextReserve1 = reserve1Big - amount1Out;
  } else {
    amount0Out = computeAmountOutRaw({
      amountIn: inputAmountBig,
      reserveIn: reserve1Big,
      reserveOut: reserve0Big
    });
    nextReserve0 = reserve0Big - amount0Out;
    nextReserve1 = reserve1Big + inputAmountBig;
  }

  return {
    inputSide: sellToken0 ? "token0" : "token1",
    outputSide: sellToken0 ? "token1" : "token0",
    inputAmount: inputAmountBig,
    amount0Out,
    amount1Out,
    reserve0After: nextReserve0,
    reserve1After: nextReserve1,
    observedPriceBefore: computeObservedPriceRaw({
      sellToken0,
      coefficient,
      reserve0: reserve0Big,
      reserve1: reserve1Big
    }),
    observedPriceAfter: computeObservedPriceRaw({
      sellToken0,
      coefficient,
      reserve0: nextReserve0,
      reserve1: nextReserve1
    }),
    threshold: BigInt(threshold)
  };
}

function findMinimumInputForPositiveOutput({
  sellToken0,
  coefficient,
  threshold,
  reserve0,
  reserve1,
  maxDoublings
}) {
  let high = 1n;
  let highPlan = simulateTriggerPlan({
    sellToken0,
    coefficient,
    threshold,
    reserve0,
    reserve1,
    inputAmount: high
  });

  let doublings = 0;
  while (highPlan.amount0Out === 0n && highPlan.amount1Out === 0n) {
    high *= 2n;
    highPlan = simulateTriggerPlan({
      sellToken0,
      coefficient,
      threshold,
      reserve0,
      reserve1,
      inputAmount: high
    });
    doublings += 1;

    if (doublings > maxDoublings) {
      throw new Error("Could not find a minimal input that produces a fresh Sync");
    }
  }

  let low = 0n;
  while (low + 1n < high) {
    const mid = (low + high) / 2n;
    const midPlan = simulateTriggerPlan({
      sellToken0,
      coefficient,
      threshold,
      reserve0,
      reserve1,
      inputAmount: mid
    });

    if (midPlan.amount0Out > 0n || midPlan.amount1Out > 0n) {
      high = mid;
      highPlan = midPlan;
    } else {
      low = mid;
    }
  }

  return { minimumInputAmount: high, plan: highPlan };
}

export function findTriggerPlan({
  sellToken0,
  coefficient,
  threshold,
  reserve0,
  reserve1,
  bufferBps = 50n,
  maxDoublings = 256
}) {
  const thresholdBig = BigInt(threshold);
  const reserve0Big = BigInt(reserve0);
  const reserve1Big = BigInt(reserve1);
  const currentObserved = computeObservedPriceRaw({
    sellToken0,
    coefficient,
    reserve0: reserve0Big,
    reserve1: reserve1Big
  });

  if (currentObserved <= thresholdBig) {
    const { minimumInputAmount, plan } = findMinimumInputForPositiveOutput({
      sellToken0,
      coefficient,
      threshold,
      reserve0: reserve0Big,
      reserve1: reserve1Big,
      maxDoublings
    });
    const recommendedInputAmount = ceilMulDiv(
      minimumInputAmount === 0n ? 1n : minimumInputAmount,
      10_000n + BigInt(bufferBps),
      10_000n
    );
    const recommendedPlan = simulateTriggerPlan({
      sellToken0,
      coefficient,
      threshold,
      reserve0: reserve0Big,
      reserve1: reserve1Big,
      inputAmount: recommendedInputAmount
    });

    return {
      status: "already_satisfied",
      plan: recommendedPlan,
      minimumInputAmount,
      recommendedInputAmount
    };
  }

  let high = 1n;
  let highPlan = simulateTriggerPlan({
    sellToken0,
    coefficient,
    threshold,
    reserve0: reserve0Big,
    reserve1: reserve1Big,
    inputAmount: high
  });

  let doublings = 0;
  while (highPlan.observedPriceAfter > thresholdBig) {
    high *= 2n;
    highPlan = simulateTriggerPlan({
      sellToken0,
      coefficient,
      threshold,
      reserve0: reserve0Big,
      reserve1: reserve1Big,
      inputAmount: high
    });
    doublings += 1;

    if (doublings > maxDoublings) {
      throw new Error("Could not find a trigger input that satisfies the threshold");
    }
  }

  let low = 0n;
  while (low + 1n < high) {
    const mid = (low + high) / 2n;
    const midPlan = simulateTriggerPlan({
      sellToken0,
      coefficient,
      threshold,
      reserve0: reserve0Big,
      reserve1: reserve1Big,
      inputAmount: mid
    });

    if (midPlan.observedPriceAfter <= thresholdBig) {
      high = mid;
      highPlan = midPlan;
    } else {
      low = mid;
    }
  }

  const minimumInputAmount = high;
  const recommendedInputAmount = ceilMulDiv(
    minimumInputAmount === 0n ? 1n : minimumInputAmount,
    10_000n + BigInt(bufferBps),
    10_000n
  );
  const recommendedPlan = simulateTriggerPlan({
    sellToken0,
    coefficient,
    threshold,
    reserve0: reserve0Big,
    reserve1: reserve1Big,
    inputAmount: recommendedInputAmount
  });

  return {
    status: "computed",
    minimumInputAmount,
    recommendedInputAmount,
    plan: recommendedPlan
  };
}
