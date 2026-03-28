const DISPLAY_DECIMALS = 4;

function toNumber(value) {
  if (value === null || value === undefined || value === "") return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function fixed(value, decimals = 2) {
  return toNumber(value).toFixed(decimals);
}

function safeDivide(numerator, denominator) {
  const bottom = toNumber(denominator);
  if (!bottom) return 0;
  return toNumber(numerator) / bottom;
}

export function formatTokenAmount(value) {
  const numeric = toNumber(value);
  return numeric.toFixed(DISPLAY_DECIMALS).replace(/\.?0+$/, "");
}

export function computeObservedPrice({ sellToken0, coefficient, reserve0, reserve1 }) {
  const base0 = toNumber(reserve0);
  const base1 = toNumber(reserve1);
  const factor = toNumber(coefficient);

  if (!base0 || !base1 || !factor) return 0;
  return sellToken0
    ? (base1 * factor) / base0
    : (base0 * factor) / base1;
}

export function computeDerivedMetrics({ sellToken0, coefficient, threshold, reserve0, reserve1 }) {
  const observed = computeObservedPrice({ sellToken0, coefficient, reserve0, reserve1 });
  const target = toNumber(threshold);
  const distance = observed - target;
  const total = toNumber(reserve0) + toNumber(reserve1);
  const imbalanceRatio = total ? Math.abs(toNumber(reserve0) - toNumber(reserve1)) / total : 0;

  return {
    observedPrice: fixed(observed),
    thresholdValue: fixed(target),
    distanceToThreshold: fixed(distance),
    thresholdState: distance < 0 ? "below" : distance > 0 ? "above" : "at",
    triggerReadiness: distance <= 0 ? "ready" : "waiting",
    imbalanceLeader: toNumber(reserve0) >= toNumber(reserve1) ? "token0" : "token1",
    imbalanceRatio: fixed(imbalanceRatio * 100),
    narrative: distance <= 0
      ? "The pair is already below the configured threshold."
      : "The pair still needs more price pressure to reach the threshold."
  };
}

export function predictTriggerImpact({
  sellToken0,
  coefficient,
  threshold,
  reserve0,
  reserve1,
  inputTokenSide,
  transferAmount,
  amount0Out,
  amount1Out
}) {
  const startReserve0 = toNumber(reserve0);
  const startReserve1 = toNumber(reserve1);
  const transfer = toNumber(transferAmount);
  const out0 = toNumber(amount0Out);
  const out1 = toNumber(amount1Out);
  const inputSide = inputTokenSide || (sellToken0 ? "token0" : "token1");
  const balanceBefore = Math.abs(startReserve0 - startReserve1);

  const projectedReserve0 = inputSide === "token0"
    ? startReserve0 + transfer - out0
    : startReserve0 - out0;
  const projectedReserve1 = inputSide === "token0"
    ? startReserve1 - out1
    : startReserve1 + transfer - out1;

  const currentObserved = computeObservedPrice({
    sellToken0,
    coefficient,
    reserve0: startReserve0,
    reserve1: startReserve1
  });
  const nextObserved = computeObservedPrice({
    sellToken0,
    coefficient,
    reserve0: projectedReserve0,
    reserve1: projectedReserve1
  });
  const thresholdValue = toNumber(threshold);
  const currentDistance = Math.abs(currentObserved - thresholdValue);
  const nextDistance = Math.abs(nextObserved - thresholdValue);
  const thresholdAlreadySatisfied = currentObserved <= thresholdValue;
  const nextThresholdSatisfied = nextObserved <= thresholdValue;
  const balanceAfter = Math.abs(projectedReserve0 - projectedReserve1);
  const balanceTendency = balanceAfter < balanceBefore ? "toward balance" : balanceAfter > balanceBefore ? "away from balance" : "holding balance";

  let triggerCondition = "not_yet_satisfied";
  if (thresholdAlreadySatisfied) {
    triggerCondition = "already_satisfied";
  } else if (nextThresholdSatisfied) {
    triggerCondition = "crosses_threshold";
  }

  let thresholdDirection = "holding";
  if (nextObserved < currentObserved && nextObserved <= thresholdValue) {
    thresholdDirection = "moving_deeper_below";
  } else if (nextDistance < currentDistance) {
    thresholdDirection = "moving_toward_threshold";
  } else if (nextDistance > currentDistance) {
    thresholdDirection = "moving_away_from_threshold";
  }

  let narrative = "These trigger settings keep the pair at roughly the same threshold distance.";
  if (thresholdDirection === "moving_deeper_below") {
    narrative = "The threshold is already satisfied, and this experiment would push the pair deeper below it.";
  } else if (thresholdDirection === "moving_toward_threshold") {
    narrative = "These trigger settings move the pair closer to the configured threshold.";
  } else if (thresholdDirection === "moving_away_from_threshold") {
    narrative = "These trigger settings move the pair away from the configured threshold.";
  }

  return {
    projectedReserve0: formatTokenAmount(projectedReserve0),
    projectedReserve1: formatTokenAmount(projectedReserve1),
    nextObservedPrice: fixed(nextObserved),
    direction: nextObserved < currentObserved ? "pushes price down" : "pushes price up",
    triggerCondition,
    thresholdDirection,
    balanceTendency,
    narrative
  };
}

export function computeLiquidityProfile({
  reserve0,
  reserve1,
  token0Symbol = "token0",
  token1Symbol = "token1",
  baselineReserve0 = 10,
  baselineReserve1 = 10
}) {
  const baseReserve0 = toNumber(reserve0);
  const baseReserve1 = toNumber(reserve1);
  const baseline0 = toNumber(baselineReserve0);
  const baseline1 = toNumber(baselineReserve1);
  const total = baseReserve0 + baseReserve1;
  const reserveRatio = safeDivide(baseReserve0, baseReserve1);
  const baselineRatio = safeDivide(baseline0 || 1, baseline1 || 1) || 1;
  const driftFromBaseline = Math.abs(reserveRatio - baselineRatio) / baselineRatio;
  const reserveShare0 = total ? (baseReserve0 / total) * 100 : 0;
  const reserveShare1 = total ? (baseReserve1 / total) * 100 : 0;
  const dominantToken = baseReserve0 >= baseReserve1 ? token0Symbol : token1Symbol;

  let health = "balanced";
  let headline = "Pool is close to baseline";
  let narrative = `Reserves are still fairly close to the original ${formatTokenAmount(baseline0)} / ${formatTokenAmount(baseline1)} balance.`;
  let recommendation = "Safe to keep iterating in the current pair.";

  if (driftFromBaseline >= 0.45) {
    health = "dirty";
    headline = "Environment is drifting hard";
    narrative = `${dominantToken} now dominates the pair enough that trigger experiments will be harder to compare to the original baseline.`;
    recommendation = "Consider a reverse swap or a fresh pair before trusting threshold demos.";
  } else if (driftFromBaseline >= 0.15) {
    health = "shifted";
    headline = "Pool is no longer near the starting mix";
    narrative = `${dominantToken} holds noticeably more reserve than the other side, so price movements will look skewed compared to the clean 10 / 10 starting point.`;
    recommendation = "You can keep testing, but a rebalance pass will make demos easier to read.";
  }

  return {
    reserveRatio: fixed(reserveRatio, 3),
    baselineRatio: fixed(baselineRatio, 3),
    reserveShare0: fixed(reserveShare0),
    reserveShare1: fixed(reserveShare1),
    driftFromBaselinePct: fixed(driftFromBaseline * 100),
    dominantToken,
    health,
    headline,
    narrative,
    recommendation
  };
}
