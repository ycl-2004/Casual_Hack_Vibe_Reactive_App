function blockNumberOf(event) {
  return event?.blockNumber ?? null;
}

function hasCheckpoint(event) {
  return blockNumberOf(event) !== null;
}

function latestEvent(events, names = null) {
  if (!Array.isArray(events) || !events.length) return null;
  const allowed = names ? new Set(Array.isArray(names) ? names : [names]) : null;

  return events.reduce((latest, event) => {
    if (!event || !hasCheckpoint(event)) return latest;
    if (allowed && !allowed.has(event.name)) return latest;
    if (!latest) return event;
    return event.blockNumber >= latest.blockNumber ? event : latest;
  }, null);
}

export function collectDeliveryCheckpointEvents({
  pairEvents = [],
  reactiveEvents = [],
  callbackEvents = []
} = {}) {
  return {
    pairSync: latestEvent(pairEvents, "Sync"),
    reactiveLatestEvent: latestEvent(reactiveEvents),
    triggerAttempt: latestEvent(reactiveEvents, "StopOrderTriggerAttempted"),
    callbackExecution: latestEvent(callbackEvents, [
      "StopOrderExecuted",
      "StopOrderExecutionFailed",
      "StopOrderCancelled"
    ])
  };
}

export function buildDeliveryDiagnostics({
  reactiveBalanceWei = 0n,
  debtWei = 0n,
  thresholdState = "above",
  pairSync = null,
  reactiveLatestEvent = null,
  triggerAttempt = null,
  callbackExecution = null
} = {}) {
  const debtBlocked = debtWei > reactiveBalanceWei;
  const thresholdSatisfied = thresholdState === "below" || thresholdState === "at";
  const qualifyingSync = thresholdSatisfied && hasCheckpoint(pairSync);
  const hasTriggerAttempt = hasCheckpoint(triggerAttempt);
  const hasCallbackExecution = hasCheckpoint(callbackExecution);

  let code = "healthy";
  let headline = "Delivery looks healthy";
  let body = "Recent pair activity is flowing through Reactive and reaching callback execution.";
  let recommendedActions = ["refresh_diagnostics"];

  if (debtBlocked) {
    code = "paused_by_debt";
    headline = "Reactive is paused by debt";
    body = "Reactive owes more native token than it currently holds. Fund the contract, then run coverDebt before trusting subscription delivery.";
    recommendedActions = ["fund_reactive", "cover_debt", "refresh_diagnostics"];
  } else if (qualifyingSync && !hasTriggerAttempt) {
    code = "qualifying_sync_without_trigger";
    headline = "Pair updated, but Reactive did not continue";
    body = "The threshold is already satisfied on the pair, but no Reactive trigger attempt followed the latest qualifying Sync. Check subscription and delivery flow before disturbing the pool again.";
    recommendedActions = ["inspect_subscription_delivery", "avoid_more_manual_trigger_noise", "refresh_diagnostics"];
  } else if (hasCallbackExecution && !hasTriggerAttempt) {
    code = "manual_callback_without_reactive_record";
    headline = "Callback completed through fallback";
    body = "Callback execution is visible on Sepolia, but Reactive still has no trigger or execution record for this order. Treat this as a successful fallback path while delivery remains stalled.";
    recommendedActions = ["manual_execute_fallback", "refresh_diagnostics"];
  } else if (hasTriggerAttempt && !hasCallbackExecution) {
    code = "callback_not_reached";
    headline = "Reactive triggered, but callback was not reached";
    body = "Reactive emitted a trigger attempt, but there is still no callback execution event. Inspect callback delivery before retrying or redeploying.";
    recommendedActions = ["inspect_callback_delivery", "consider_rearm_or_redeploy", "refresh_diagnostics"];
  }

  return {
    health: { code, headline, body },
    checkpoints: {
      latestPairSyncBlock: blockNumberOf(pairSync),
      latestReactiveEventBlock: blockNumberOf(reactiveLatestEvent),
      latestTriggerAttemptBlock: blockNumberOf(triggerAttempt),
      latestCallbackExecutionBlock: blockNumberOf(callbackExecution)
    },
    recommendedActions
  };
}
