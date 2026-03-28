import { STOP_ORDER_CONFIG } from "./demo-config.js";
import {
  computeDerivedMetrics,
  computeLiquidityProfile,
  formatTokenAmount,
  predictTriggerImpact
} from "./derived-metrics.js";
import {
  buildDeliveryDiagnostics,
  collectDeliveryCheckpointEvents
} from "./delivery-diagnostics.js";
import {
  createWalletActionPlan,
  describeWalletActionError
} from "./wallet-flow.js";

const { ethers } = window;

const callbackAbi = [
  "function getOrderView(uint256 orderId) view returns (uint256,address,address,bool,uint256,uint256,uint256,uint8,uint8)",
  "function hasOrder() view returns (bool)",
  "function nextOrderId() view returns (uint256)",
  "function cancelStopOrder(uint256 orderId)",
  "function manualExecuteStopOrder(uint256 orderId)"
];

const reactiveAbi = [
  "function getTrackedOrder() view returns (uint256,address,address,bool,uint256,uint256,uint8,uint8)",
  "function coverDebt()"
];

const pairEventAbi = [
  "event Sync(uint112 reserve0,uint112 reserve1)"
];

const pairAbi = [
  "function getReserves() view returns (uint112 reserve0,uint112 reserve1,uint32 blockTimestampLast)",
  "function token0() view returns (address)",
  "function token1() view returns (address)"
];

const erc20Abi = [
  "function approve(address spender,uint256 amount) returns (bool)",
  "function allowance(address owner,address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)"
];

const payableAbi = [
  "function debt(address) view returns (uint256)"
];

const callbackEventAbi = [
  "event StopOrderCreated(uint256 indexed orderId,address indexed pair,address indexed client,bool sellToken0,address tokenSell,address tokenBuy,uint256 amount,uint256 coefficient,uint256 threshold)",
  "event StopOrderExecuted(uint256 indexed orderId,address indexed pair,address indexed client,address tokenSell,address tokenBuy,uint256 amountIn,uint256 amountOut)",
  "event StopOrderExecutionFailed(uint256 indexed orderId,address indexed pair,address indexed client,uint8 reason,string message)",
  "event StopOrderCancelled(uint256 indexed orderId,address indexed pair,address indexed client)"
];

const reactiveEventAbi = [
  "event StopOrderConfigured(uint256 indexed orderId,address indexed pair,address indexed client,bool sellToken0,uint256 coefficient,uint256 threshold)",
  "event StopOrderTriggerAttempted(uint256 indexed orderId,address indexed pair,address indexed client,uint256 observedPrice,uint256 threshold)",
  "event StopOrderExecutionRecorded(uint256 indexed orderId,address indexed pair,address indexed client,uint8 state,uint8 failureReason)"
];

const callbackEventInterface = new ethers.Interface(callbackEventAbi);
const reactiveEventInterface = new ethers.Interface(reactiveEventAbi);
const pairEventInterface = new ethers.Interface(pairEventAbi);

const stateLabels = ["Created", "Monitoring", "Triggered", "Executed", "Failed", "Cancelled"];
const failureLabels = ["None", "PriceNotMet", "InsufficientAllowance", "InsufficientBalance", "SwapFailed", "InvalidState", "MissingOrder"];
const storageKey = "stop-order-superpower-lab";
const modeStorageKey = "stop-order-superpower-mode";
const defaultTokenDecimals = 18;
const pollMs = 8000;
const eventLookbackBlocks = 5000;
const minFundingBufferWei = 2_000_000_000_000_000n;

let provider;
let signer;
let callbackReadProvider;
let reactiveReadProvider;
let modalAction = null;
let pollHandle = null;
let autoRefreshEnabled = true;

const appState = {
  mode: localStorage.getItem(modeStorageKey) || "demo",
  config: structuredClone(STOP_ORDER_CONFIG),
  env: {},
  serviceHealth: { envLoaded: false, actionCount: 0 },
  uiSessionPhase: "live",
  sessionOrderId: null,
  chain: {
    walletAddress: null,
    pair: null,
    balances: null,
    callbackOrder: null,
    reactiveOrder: null,
    derived: null,
    liquidityProfile: null,
    prediction: null,
    recovery: null,
    delivery: null,
    events: { pair: [], callback: [], reactive: [] }
  },
  actions: [],
  busy: false
};

function emptyChainState() {
  return {
    walletAddress: appState.chain?.walletAddress || null,
    pair: null,
    balances: null,
    callbackOrder: null,
    reactiveOrder: null,
    derived: null,
    liquidityProfile: null,
    prediction: null,
    recovery: null,
    delivery: null,
    events: { pair: [], callback: [], reactive: [] }
  };
}

const els = {
  demoModeButton: document.getElementById("demoModeButton"),
  operatorModeButton: document.getElementById("operatorModeButton"),
  demoMode: document.getElementById("demoMode"),
  operatorMode: document.getElementById("operatorMode"),
  walletSummary: document.getElementById("walletSummary"),
  networkSummary: document.getElementById("networkSummary"),
  serviceSummary: document.getElementById("serviceSummary"),
  statusHeadline: document.getElementById("statusHeadline"),
  statusDetail: document.getElementById("statusDetail"),
  connectButton: document.getElementById("connectButton"),
  refreshButton: document.getElementById("refreshButton"),
  renewSessionButton: document.getElementById("renewSessionButton"),
  callbackAddress: document.getElementById("callbackAddress"),
  reactiveAddress: document.getElementById("reactiveAddress"),
  pairAddress: document.getElementById("pairAddress"),
  systemContractAddress: document.getElementById("systemContractAddress"),
  orderSellTokenAddress: document.getElementById("orderSellTokenAddress"),
  amountTokens: document.getElementById("amountTokens"),
  coefficient: document.getElementById("coefficient"),
  threshold: document.getElementById("threshold"),
  sellToken0: document.getElementById("sellToken0"),
  approveButton: document.getElementById("approveButton"),
  cancelOrderButton: document.getElementById("cancelOrderButton"),
  fundReactiveButton: document.getElementById("fundReactiveButton"),
  manualExecuteButton: document.getElementById("manualExecuteButton"),
  manualExecuteHint: document.getElementById("manualExecuteHint"),
  coverDebtButton: document.getElementById("coverDebtButton"),
  createPreviewButton: document.getElementById("createPreviewButton"),
  experimentInputToken: document.getElementById("experimentInputToken"),
  experimentTokenAddress: document.getElementById("experimentTokenAddress"),
  transferAmountTokens: document.getElementById("transferAmountTokens"),
  amount0OutTokens: document.getElementById("amount0OutTokens"),
  amount1OutTokens: document.getElementById("amount1OutTokens"),
  triggerPreviewButton: document.getElementById("triggerPreviewButton"),
  poolCompositionChart: document.getElementById("poolCompositionChart"),
  poolTotalReserve: document.getElementById("poolTotalReserve"),
  token0Label: document.getElementById("token0Label"),
  token1Label: document.getElementById("token1Label"),
  token0ReserveShare: document.getElementById("token0ReserveShare"),
  token1ReserveShare: document.getElementById("token1ReserveShare"),
  token0BalanceLabel: document.getElementById("token0BalanceLabel"),
  token1BalanceLabel: document.getElementById("token1BalanceLabel"),
  token0ReserveDisplay: document.getElementById("token0ReserveDisplay"),
  token1ReserveDisplay: document.getElementById("token1ReserveDisplay"),
  observedPrice: document.getElementById("observedPrice"),
  thresholdDistance: document.getElementById("thresholdDistance"),
  thresholdStoryHeadline: document.getElementById("thresholdStoryHeadline"),
  thresholdStoryBody: document.getElementById("thresholdStoryBody"),
  triggerReadiness: document.getElementById("triggerReadiness"),
  imbalanceSummary: document.getElementById("imbalanceSummary"),
  walletToken0Balance: document.getElementById("walletToken0Balance"),
  walletToken1Balance: document.getElementById("walletToken1Balance"),
  callbackStateText: document.getElementById("callbackStateText"),
  reactiveStateText: document.getElementById("reactiveStateText"),
  demoCallbackState: document.getElementById("demoCallbackState"),
  demoReactiveState: document.getElementById("demoReactiveState"),
  demoCallbackMeta: document.getElementById("demoCallbackMeta"),
  demoReactiveMeta: document.getElementById("demoReactiveMeta"),
  lastActionSummary: document.getElementById("lastActionSummary"),
  demoStateDump: document.getElementById("demoStateDump"),
  recoveryHeadline: document.getElementById("recoveryHeadline"),
  recoveryBody: document.getElementById("recoveryBody"),
  reactiveBalanceDisplay: document.getElementById("reactiveBalanceDisplay"),
  reactiveDebtDisplay: document.getElementById("reactiveDebtDisplay"),
  reactiveShortfallDisplay: document.getElementById("reactiveShortfallDisplay"),
  allowanceDisplay: document.getElementById("allowanceDisplay"),
  allowanceHint: document.getElementById("allowanceHint"),
  observedDiagnostic: document.getElementById("observedDiagnostic"),
  thresholdDiagnostic: document.getElementById("thresholdDiagnostic"),
  thresholdGapDiagnostic: document.getElementById("thresholdGapDiagnostic"),
  orderFlowHint: document.getElementById("orderFlowHint"),
  envHealthHeadline: document.getElementById("envHealthHeadline"),
  envHealthBody: document.getElementById("envHealthBody"),
  envHealthRecommendation: document.getElementById("envHealthRecommendation"),
  reserveRatioDisplay: document.getElementById("reserveRatioDisplay"),
  baselineRatioDisplay: document.getElementById("baselineRatioDisplay"),
  poolDriftDisplay: document.getElementById("poolDriftDisplay"),
  predictionHeadline: document.getElementById("predictionHeadline"),
  predictionBody: document.getElementById("predictionBody"),
  projectedReserve0: document.getElementById("projectedReserve0"),
  projectedReserve1: document.getElementById("projectedReserve1"),
  triggerCondition: document.getElementById("triggerCondition"),
  thresholdDirection: document.getElementById("thresholdDirection"),
  balanceTendency: document.getElementById("balanceTendency"),
  latestPairSyncBlock: document.getElementById("latestPairSyncBlock"),
  latestReactiveEventBlock: document.getElementById("latestReactiveEventBlock"),
  latestTriggerAttemptBlock: document.getElementById("latestTriggerAttemptBlock"),
  latestCallbackExecutionBlock: document.getElementById("latestCallbackExecutionBlock"),
  deliveryHealthChip: document.getElementById("deliveryHealthChip"),
  deliveryHealthHeadline: document.getElementById("deliveryHealthHeadline"),
  deliveryHealthBody: document.getElementById("deliveryHealthBody"),
  clearEvidenceButton: document.getElementById("clearEvidenceButton"),
  pairEventList: document.getElementById("pairEventList"),
  reactiveEventList: document.getElementById("reactiveEventList"),
  callbackEventList: document.getElementById("callbackEventList"),
  actionLog: document.getElementById("actionLog"),
  executionHint: document.getElementById("executionHint"),
  errorMessage: document.getElementById("errorMessage"),
  callbackStateDump: document.getElementById("callbackStateDump"),
  reactiveStateDump: document.getElementById("reactiveStateDump"),
  previewModal: document.getElementById("previewModal"),
  modalTitle: document.getElementById("modalTitle"),
  modalSummary: document.getElementById("modalSummary"),
  modalChecklist: document.getElementById("modalChecklist"),
  closePreviewButton: document.getElementById("closePreviewButton"),
  cancelPreviewButton: document.getElementById("cancelPreviewButton"),
  confirmPreviewButton: document.getElementById("confirmPreviewButton")
};

function shortAddress(value) {
  if (!value) return "Not set";
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}

function normalizedAddress(value) {
  if (!value) return "";
  return ethers.getAddress(value.trim());
}

function hasAddress(value) {
  try {
    return Boolean(normalizedAddress(value));
  } catch {
    return false;
  }
}

function stateLabel(value) {
  return stateLabels[Number(value)] ?? String(value);
}

function failureLabel(value) {
  return failureLabels[Number(value)] ?? String(value);
}

function titleize(value) {
  return String(value || "unknown").replace(/_/g, " ");
}

function deliveryHealthClass(code) {
  if (code === "healthy") return "is-healthy";
  if (code === "paused_by_debt") return "is-blocked";
  return "is-warning";
}

function recommendedActionLabel(action) {
  const labels = {
    refresh_diagnostics: "Refresh diagnostics after the latest chain updates land.",
    fund_reactive: "Fund Reactive on Lasna before trusting new delivery attempts.",
    cover_debt: "Run Cover Debt so the subscription can pay down what it owes.",
    inspect_subscription_delivery: "Inspect subscription and delivery flow instead of perturbing the pool again.",
    avoid_more_manual_trigger_noise: "Do not keep pushing manual Sync noise until delivery is explained.",
    inspect_callback_delivery: "Inspect callback delivery before retrying or redeploying.",
    consider_rearm_or_redeploy: "If delivery remains stalled, consider redeploying a fresh Reactive instance.",
    manual_execute_fallback: "Use the manual execution fallback to demonstrate callback completion while Reactive delivery is stalled."
  };
  return labels[action] || titleize(action);
}

function canManualExecuteFallback() {
  const callbackState = appState.chain.callbackOrder?.stateLabel;
  const deliveryCode = appState.chain.delivery?.health?.code;
  const thresholdState = appState.chain.derived?.thresholdState;
  const recovery = appState.chain.recovery;
  const orderId = appState.chain.callbackOrder?.orderId;

  return Boolean(
    orderId !== undefined &&
    (callbackState === "Created" || callbackState === "Monitoring") &&
    (thresholdState === "below" || thresholdState === "at") &&
    deliveryCode === "qualifying_sync_without_trigger" &&
    recovery?.allowanceReady
  );
}

function setError(message = "") {
  els.errorMessage.hidden = !message;
  els.errorMessage.textContent = message;
}

function setMode(mode) {
  appState.mode = mode;
  localStorage.setItem(modeStorageKey, mode);
  els.demoModeButton.classList.toggle("active", mode === "demo");
  els.operatorModeButton.classList.toggle("active", mode === "operator");
  els.demoMode.classList.toggle("hidden", mode !== "demo");
  els.operatorMode.classList.toggle("hidden", mode !== "operator");
}

function setButtonBusy(button, busy, idleLabel, busyLabel) {
  button.disabled = busy;
  button.textContent = busy ? busyLabel : idleLabel;
}

function configureReadProviders() {
  callbackReadProvider = new ethers.JsonRpcProvider(appState.config.destinationRpc);
  reactiveReadProvider = new ethers.JsonRpcProvider(appState.config.reactiveRpc);
}

function readFormState() {
  return {
    callbackAddress: els.callbackAddress.value.trim(),
    reactiveAddress: els.reactiveAddress.value.trim(),
    pairAddress: els.pairAddress.value.trim(),
    systemContractAddress: els.systemContractAddress.value.trim(),
    amountTokens: els.amountTokens.value.trim(),
    coefficient: els.coefficient.value.trim(),
    threshold: els.threshold.value.trim(),
    sellToken0: els.sellToken0.checked,
    experimentInputToken: els.experimentInputToken?.value || "token0",
    transferAmountTokens: els.transferAmountTokens.value.trim(),
    amount0OutTokens: els.amount0OutTokens.value.trim(),
    amount1OutTokens: els.amount1OutTokens.value.trim()
  };
}

function persistFormState() {
  localStorage.setItem(storageKey, JSON.stringify(readFormState()));
}

function hydrateForm(config, triggerDefaults = {}) {
  const stored = localStorage.getItem(storageKey);
  const seed = stored ? { ...config, ...JSON.parse(stored) } : config;

  els.callbackAddress.value = seed.callbackAddress || "";
  els.reactiveAddress.value = seed.reactiveAddress || "";
  els.pairAddress.value = seed.pairAddress || "";
  els.systemContractAddress.value = seed.systemContractAddress || config.systemContractAddress || "";
  els.amountTokens.value = seed.amountTokens || config.amountTokens || "1";
  els.coefficient.value = seed.coefficient || config.coefficient || "10000";
  els.threshold.value = seed.threshold || config.threshold || "9500";
  els.sellToken0.checked = seed.sellToken0 ?? config.sellToken0 ?? true;
  if (els.experimentInputToken) {
    els.experimentInputToken.value = seed.experimentInputToken || (config.sellToken0 ? "token0" : "token1");
  }
  els.transferAmountTokens.value = seed.transferAmountTokens || triggerDefaults.transferAmountTokens || "0.02";
  els.amount0OutTokens.value = seed.amount0OutTokens || triggerDefaults.amount0OutTokens || "0";
  els.amount1OutTokens.value = seed.amount1OutTokens || triggerDefaults.amount1OutTokens || "0.005";
}

function currentOrderSellTokenAddress() {
  const pair = appState.chain.pair;
  if (!pair) return "";
  return els.sellToken0.checked ? pair.token0Address : pair.token1Address;
}

function currentExperimentTokenAddress() {
  const pair = appState.chain.pair;
  if (!pair) return "";
  return (els.experimentInputToken?.value || "token0") === "token0"
    ? pair.token0Address
    : pair.token1Address;
}

function syncDerivedAddresses() {
  if (els.orderSellTokenAddress) {
    els.orderSellTokenAddress.value = currentOrderSellTokenAddress();
  }
  if (els.experimentTokenAddress) {
    els.experimentTokenAddress.value = currentExperimentTokenAddress();
  }
}

async function loadServiceConfig() {
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error("Local control service is unavailable.");
    const payload = await response.json();
    appState.config = { ...appState.config, ...payload.defaultConfig };
    appState.env = payload.env;
    appState.actions = payload.actions || [];
    appState.serviceHealth = payload.serviceHealth || appState.serviceHealth;
    hydrateForm(appState.config, payload.defaultConfig.triggerDefaults);
    configureReadProviders();
    renderActionLog();
    renderHeader();
  } catch (error) {
    hydrateForm(appState.config, {});
    configureReadProviders();
    els.serviceSummary.textContent = "Offline";
    setError(error.message);
  }
}

async function connectWallet() {
  if (!window.ethereum) {
    throw new Error("MetaMask is required for wallet-driven recovery actions.");
  }

  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  appState.chain.walletAddress = await signer.getAddress();
  renderHeader();
}

function serviceStateLabel() {
  if (!appState.serviceHealth.envLoaded) return "Env missing";
  return `Ready · ${appState.serviceHealth.actionCount} actions`;
}

function renderHeader() {
  els.walletSummary.textContent = appState.chain.walletAddress
    ? shortAddress(appState.chain.walletAddress)
    : "Disconnected";
  els.networkSummary.textContent = "Sepolia / Lasna";
  els.serviceSummary.textContent = serviceStateLabel();
}

function displaySessionState() {
  const phase = appState.uiSessionPhase;
  const callbackOrder = appState.chain.callbackOrder;
  const reactiveOrder = appState.chain.reactiveOrder;
  const reactiveMatchesCurrentOrder = Boolean(
    callbackOrder &&
    reactiveOrder &&
    String(callbackOrder.orderId) === String(reactiveOrder.orderId)
  );
  const callbackTerminalState = callbackOrder?.stateLabel;
  const callbackReachedTerminal =
    callbackTerminalState === "Executed" ||
    callbackTerminalState === "Failed" ||
    callbackTerminalState === "Cancelled";

  if (phase === "fresh") {
    return {
      callbackState: "Ready for a new order",
      reactiveState: "Ready for a new order",
      callbackMeta: "Deployment connected · approve and create when ready",
      reactiveMeta: "Deployment connected · waiting for the next order"
    };
  }

  if (phase === "created") {
    return {
      callbackState: callbackOrder?.stateLabel || "Created",
      reactiveState: reactiveMatchesCurrentOrder ? "Monitoring live" : "Reactive auto-deploys on create",
      callbackMeta: callbackOrder
        ? `Order ${callbackOrder.orderId} · ${callbackOrder.failureReason === "None" ? "No failure" : callbackOrder.failureReason}`
        : "Order created · callback is ready",
      reactiveMeta: reactiveMatchesCurrentOrder
        ? `Order ${reactiveOrder.orderId} · current Reactive snapshot matches the created callback order`
        : "Create is done · the order-specific Reactive contract is deployed as part of Create Order"
    };
  }

  if (callbackReachedTerminal) {
    return {
      callbackState: callbackTerminalState,
      reactiveState: `${callbackTerminalState} (effective)`,
      callbackMeta: callbackOrder
        ? `Order ${callbackOrder.orderId} · ${callbackOrder.failureReason === "None" ? "No failure" : callbackOrder.failureReason}`
        : "Callback reached a terminal state",
      reactiveMeta: reactiveOrder
        ? `Callback reached ${callbackTerminalState}. RN-side tracked storage can remain ${reactiveOrder.stateLabel} because ReactVM state is separate.`
        : `Callback reached ${callbackTerminalState}. Use callback state and delivery evidence as the source of truth.`
    };
  }

  if (callbackOrder && !reactiveMatchesCurrentOrder) {
    return {
      callbackState: callbackOrder.stateLabel,
      reactiveState: "Monitoring pending refresh",
      callbackMeta: `Order ${callbackOrder.orderId} · ${callbackOrder.failureReason === "None" ? "No failure" : callbackOrder.failureReason}`,
      reactiveMeta: reactiveOrder
        ? `Loaded Reactive snapshot is still tied to order ${reactiveOrder.orderId}. Hide stale state and refresh after Create Order updates the active Reactive address.`
        : "Waiting for the current Reactive deployment snapshot."
    };
  }

  return {
    callbackState: callbackOrder?.stateLabel || "No callback order",
    reactiveState: reactiveOrder?.stateLabel || "No reactive tracking",
    callbackMeta: callbackOrder
      ? `Order ${callbackOrder.orderId} · ${callbackOrder.failureReason === "None" ? "No failure" : callbackOrder.failureReason}`
      : "Waiting for deployment",
    reactiveMeta: reactiveOrder
      ? `Order ${reactiveOrder.orderId} · ${reactiveOrder.failureReason === "None" ? "No failure" : reactiveOrder.failureReason}`
      : "Waiting for deployment"
  };
}

function renderStatus() {
  const phase = appState.uiSessionPhase;
  const recovery = appState.chain.recovery;
  const sessionState = displaySessionState();

  els.statusHeadline.textContent = `${sessionState.callbackState} / ${sessionState.reactiveState}`;
  els.statusDetail.textContent = phase === "fresh"
    ? "Previous order state is hidden. Deployment addresses stay connected so you can approve, fund, and create the next order."
    : phase === "created"
      ? "Order created. Reactive deployment already happened as part of create-order, so the next step is Trigger Demo."
      : recovery?.headline || appState.chain.derived?.narrative || "Add or refresh a deployment to start a new monitoring session.";
  els.callbackStateText.textContent = sessionState.callbackState;
  els.reactiveStateText.textContent = sessionState.reactiveState;
  if (els.demoCallbackState) {
    els.demoCallbackState.textContent = sessionState.callbackState;
  }
  if (els.demoReactiveState) {
    els.demoReactiveState.textContent = sessionState.reactiveState;
  }
  if (els.demoCallbackMeta) {
    els.demoCallbackMeta.textContent = sessionState.callbackMeta;
  }
  if (els.demoReactiveMeta) {
    els.demoReactiveMeta.textContent = sessionState.reactiveMeta;
  }
  els.lastActionSummary.textContent = appState.actions[0]
    ? `${appState.actions[0].actionType} · ${appState.actions[0].status}`
    : "No action yet";
}

function renderLiquidity() {
  const pair = appState.chain.pair;
  const balances = appState.chain.balances;
  const derived = appState.chain.derived;
  const callbackOrder = appState.chain.callbackOrder;
  const reactiveOrder = appState.chain.reactiveOrder;
  const sessionState = displaySessionState();
  if (!pair || !balances || !derived) {
    els.demoStateDump.textContent = "Waiting for chain state...";
    return;
  }

  const totalReserveRaw = pair.reserve0 + pair.reserve1;
  const totalReserve = totalReserveRaw || 1;
  const ratio0 = totalReserveRaw > 0 ? pair.reserve0 / totalReserve : 0.5;
  const ratio1 = totalReserveRaw > 0 ? pair.reserve1 / totalReserve : 0.5;
  const ratio0Pct = `${(ratio0 * 100).toFixed(1)}%`;
  const ratio1Pct = `${(ratio1 * 100).toFixed(1)}%`;

  els.token0Label.textContent = pair.token0Symbol;
  els.token1Label.textContent = pair.token1Symbol;
  els.token0BalanceLabel.textContent = `${pair.token0Symbol} wallet`;
  els.token1BalanceLabel.textContent = `${pair.token1Symbol} wallet`;
  els.poolTotalReserve.textContent = formatTokenAmount(totalReserveRaw);
  els.token0ReserveDisplay.textContent = formatTokenAmount(pair.reserve0);
  els.token1ReserveDisplay.textContent = formatTokenAmount(pair.reserve1);
  els.token0ReserveShare.textContent = ratio0Pct;
  els.token1ReserveShare.textContent = ratio1Pct;
  els.walletToken0Balance.textContent = formatTokenAmount(balances.token0);
  els.walletToken1Balance.textContent = formatTokenAmount(balances.token1);
  els.observedPrice.textContent = derived.observedPrice;
  els.thresholdDistance.textContent = `Threshold distance ${derived.distanceToThreshold}`;
  els.thresholdStoryHeadline.textContent = derived.thresholdState === "below"
    ? "Threshold is already breached"
    : derived.thresholdState === "at"
      ? "Threshold is exactly aligned"
      : "Threshold still has buffer";
  els.thresholdStoryBody.textContent = derived.narrative;
  els.triggerReadiness.textContent = derived.triggerReadiness;
  els.imbalanceSummary.textContent = `${derived.imbalanceRatio}% · ${derived.imbalanceLeader}`;

  els.poolCompositionChart.style.background = `
    radial-gradient(circle at center, rgba(8, 12, 19, 0) 0 56%, rgba(8, 12, 19, 0.96) 56.5% 100%),
    conic-gradient(from -90deg, rgba(13, 123, 90, 0.92) 0 ${ratio0Pct}, rgba(217, 119, 6, 0.92) ${ratio0Pct} 100%)
  `;

  els.demoStateDump.textContent = JSON.stringify({
    pairAddress: pair.address,
    reserve0: pair.reserve0,
    reserve1: pair.reserve1,
    observedPrice: derived.observedPrice,
    threshold: derived.thresholdValue,
    readiness: derived.triggerReadiness,
    ratio: appState.chain.liquidityProfile?.reserveRatio,
    callback: appState.uiSessionPhase === "fresh"
      ? "Ready for a new order"
      : callbackOrder
      ? {
          address: els.callbackAddress.value.trim() || "Not set",
          orderId: callbackOrder.orderId,
          state: sessionState.callbackState,
          failureReason: callbackOrder.failureReason
        }
      : sessionState.callbackState,
    reactive: appState.uiSessionPhase === "fresh"
      ? "Ready for a new order"
      : reactiveOrder
      ? {
          address: els.reactiveAddress.value.trim() || "Not set",
          orderId: reactiveOrder.orderId,
          state: sessionState.reactiveState,
          failureReason: reactiveOrder.failureReason
        }
      : sessionState.reactiveState
  }, null, 2);
}

function renderPrediction() {
  const prediction = appState.chain.prediction;
  if (!prediction) return;

  if (els.predictionHeadline) els.predictionHeadline.textContent = prediction.direction;
  if (els.predictionBody) els.predictionBody.textContent = prediction.narrative;
  if (els.projectedReserve0) els.projectedReserve0.textContent = prediction.projectedReserve0;
  if (els.projectedReserve1) els.projectedReserve1.textContent = prediction.projectedReserve1;
  if (els.triggerCondition) els.triggerCondition.textContent = titleize(prediction.triggerCondition);
  if (els.thresholdDirection) els.thresholdDirection.textContent = titleize(prediction.thresholdDirection);
  if (els.balanceTendency) els.balanceTendency.textContent = prediction.balanceTendency;
}

function renderRecovery() {
  const recovery = appState.chain.recovery;
  const liquidity = appState.chain.liquidityProfile;
  if (!recovery || !liquidity) {
    els.recoveryHeadline.textContent = "Waiting for chain state";
    els.recoveryBody.textContent = "Add fresh deployment addresses or refresh the dashboard to load the next monitoring session.";
    els.reactiveBalanceDisplay.textContent = "0";
    els.reactiveDebtDisplay.textContent = "0";
    els.reactiveShortfallDisplay.textContent = "0";
    els.allowanceDisplay.textContent = "0 / 0";
    els.allowanceHint.textContent = "Waiting";
    els.observedDiagnostic.textContent = "0";
    els.thresholdDiagnostic.textContent = "0";
    els.thresholdGapDiagnostic.textContent = "0";
    els.orderFlowHint.textContent = "Waiting";
    return;
  }

  if (appState.uiSessionPhase === "fresh") {
    els.recoveryHeadline.textContent = "Ready for a new order";
    els.recoveryBody.textContent = "Deployment addresses stay connected. Live allowance, balance, and debt values below reflect the current contracts while you prepare the next order.";
    els.orderFlowHint.textContent = recovery.allowanceReady
      ? "Create a fresh order when ready"
      : "Approve the sell token, then create a fresh order";
  } else if (appState.uiSessionPhase === "created") {
    els.recoveryHeadline.textContent = "Order created and reactive is live";
    els.recoveryBody.textContent = "Create Order already deployed the matching Reactive contract and repaired subscriptions. The next step is Trigger Demo.";
    els.orderFlowHint.textContent = "Run Trigger Demo next";
  } else {
    els.recoveryHeadline.textContent = recovery.headline;
    els.recoveryBody.textContent = recovery.body;
    els.orderFlowHint.textContent = recovery.orderFlowHint;
  }

  els.reactiveBalanceDisplay.textContent = recovery.reactiveBalance;
  els.reactiveDebtDisplay.textContent = recovery.reactiveDebt;
  els.reactiveShortfallDisplay.textContent = recovery.reactiveShortfall;
  els.allowanceDisplay.textContent = recovery.allowanceDisplay;
  els.allowanceHint.textContent = recovery.allowanceHint;
  els.observedDiagnostic.textContent = recovery.observedPrice;
  els.thresholdDiagnostic.textContent = recovery.thresholdValue;
  els.thresholdGapDiagnostic.textContent = recovery.thresholdGap;

  if (els.envHealthHeadline) els.envHealthHeadline.textContent = liquidity.headline;
  if (els.envHealthBody) els.envHealthBody.textContent = liquidity.narrative;
  if (els.envHealthRecommendation) els.envHealthRecommendation.textContent = liquidity.recommendation;
  if (els.reserveRatioDisplay) els.reserveRatioDisplay.textContent = liquidity.reserveRatio;
  if (els.baselineRatioDisplay) els.baselineRatioDisplay.textContent = liquidity.baselineRatio;
  if (els.poolDriftDisplay) els.poolDriftDisplay.textContent = `${liquidity.driftFromBaselinePct}%`;
}

function renderDelivery() {
  const delivery = appState.chain.delivery;
  if (appState.uiSessionPhase === "fresh") {
    els.latestPairSyncBlock.textContent = "Waiting";
    els.latestReactiveEventBlock.textContent = "Waiting";
    els.latestTriggerAttemptBlock.textContent = "Waiting";
    els.latestCallbackExecutionBlock.textContent = "Waiting";
    els.deliveryHealthChip.textContent = "Ready";
    els.deliveryHealthChip.className = "health-chip is-healthy";
    els.deliveryHealthHeadline.textContent = "Ready for a new order";
    els.deliveryHealthBody.textContent = "The previous proof trail is hidden. Create the next order to collect a fresh execution trail.";
    return;
  }
  if (appState.uiSessionPhase === "created") {
    els.latestPairSyncBlock.textContent = "Waiting";
    els.latestReactiveEventBlock.textContent = "Waiting";
    els.latestTriggerAttemptBlock.textContent = "Waiting";
    els.latestCallbackExecutionBlock.textContent = "Waiting";
    els.deliveryHealthChip.textContent = "Monitoring live";
    els.deliveryHealthChip.className = "health-chip is-warning";
    els.deliveryHealthHeadline.textContent = "Order created and Reactive is already live";
    els.deliveryHealthBody.textContent = "Reactive deployment and subscriptions were completed during Create Order. Run Trigger Demo when you want a fresh qualifying pair update.";
    return;
  }
  if (!delivery) {
    els.latestPairSyncBlock.textContent = "Unknown";
    els.latestReactiveEventBlock.textContent = "Unknown";
    els.latestTriggerAttemptBlock.textContent = "Unknown";
    els.latestCallbackExecutionBlock.textContent = "Unknown";
    els.deliveryHealthChip.textContent = "Unknown";
    els.deliveryHealthChip.className = "health-chip";
    els.deliveryHealthHeadline.textContent = "Waiting for checkpoint data";
    els.deliveryHealthBody.textContent = "Execution checkpoints will reappear after a fresh deployment is connected.";
    return;
  }

  els.latestPairSyncBlock.textContent = delivery.checkpoints.latestPairSyncBlock ?? "Not seen";
  els.latestReactiveEventBlock.textContent = delivery.checkpoints.latestReactiveEventBlock ?? "Not seen";
  els.latestTriggerAttemptBlock.textContent = delivery.checkpoints.latestTriggerAttemptBlock ?? "Not seen";
  els.latestCallbackExecutionBlock.textContent = delivery.checkpoints.latestCallbackExecutionBlock ?? "Not seen";
  els.deliveryHealthChip.textContent = titleize(delivery.health.code);
  els.deliveryHealthChip.className = `health-chip ${deliveryHealthClass(delivery.health.code)}`;
  els.deliveryHealthHeadline.textContent = delivery.health.headline;
  els.deliveryHealthBody.textContent = delivery.health.body;
}

function renderActionLog() {
  if (!els.actionLog) return;
  els.actionLog.innerHTML = "";
  if (!appState.actions.length) {
    const li = document.createElement("li");
    li.textContent = "No actions yet. Preview an action to start the execution log.";
    els.actionLog.appendChild(li);
    return;
  }

  appState.actions.slice(0, 6).forEach((action) => {
    const li = document.createElement("li");
    li.innerHTML = `
      <strong>${action.actionType}</strong>
      <span>${action.status} · ${new Date(action.startedAt).toLocaleTimeString()}</span>
      <span>${action.txHashes?.length ? action.txHashes.join(", ") : "No tx hash captured yet"}</span>
      ${action.error ? `<span>${action.error}</span>` : ""}
    `;
    els.actionLog.appendChild(li);
  });
}

function renderEventList(target, items, emptyLabel) {
  if (!target) return;
  target.innerHTML = "";
  if (!items.length) {
    const li = document.createElement("li");
    li.textContent = emptyLabel;
    target.appendChild(li);
    return;
  }

  items
    .slice(-3)
    .reverse()
    .forEach((event) => {
    const li = document.createElement("li");
    li.innerHTML = `
      <strong>${event.label}</strong>
      <span>${event.detail}</span>
      <span>${event.blockLabel}</span>
    `;
    target.appendChild(li);
    });
}

function renderDebugPanels() {
  if (appState.uiSessionPhase === "fresh") {
    renderEventList(els.pairEventList, [], "Ready for a new pair sync trail after the next order is created.");
    renderEventList(els.callbackEventList, [], "Callback events will appear after the next order is created.");
    renderEventList(els.reactiveEventList, [], "Reactive events will appear after the next order is created.");
    return;
  }
  if (appState.uiSessionPhase === "created") {
    renderEventList(els.pairEventList, [], "Pair sync evidence will matter after the next trigger cycle.");
    renderEventList(els.callbackEventList, [], "Callback execution events will appear after the order is triggered.");
    renderEventList(els.reactiveEventList, [], "Reactive events will appear automatically after Create Order and the next trigger attempt.");
    return;
  }
  const callback = appState.chain.callbackOrder;
  const reactive = appState.chain.reactiveOrder;
  if (els.callbackStateDump) {
    els.callbackStateDump.textContent = callback
      ? JSON.stringify(callback, null, 2)
      : "No callback order";
  }
  if (els.reactiveStateDump) {
    els.reactiveStateDump.textContent = reactive
      ? JSON.stringify(reactive, null, 2)
      : "No reactive tracking";
  }

  renderEventList(els.pairEventList, appState.chain.events.pair, "No recent pair Sync events in the current lookback window.");
  renderEventList(els.callbackEventList, appState.chain.events.callback, "No recent callback events in the current lookback window.");
  renderEventList(els.reactiveEventList, appState.chain.events.reactive, "No recent reactive events in the current lookback window.");
}

function renderFallbackControls() {
  if (!els.manualExecuteButton || !els.manualExecuteHint) return;

  const eligible = canManualExecuteFallback();
  const callbackState = appState.chain.callbackOrder?.stateLabel || "No callback order";
  const deliveryCode = appState.chain.delivery?.health?.code;

  els.manualExecuteButton.disabled = !eligible;

  if (eligible) {
    els.manualExecuteHint.textContent = "Threshold is met, but Reactive did not continue. You can use Manual Execute to complete the callback path for the demo.";
    return;
  }

  if (deliveryCode === "qualifying_sync_without_trigger") {
    els.manualExecuteHint.textContent = "Reactive is stalled, but Manual Execute still needs a live callback order, a satisfied threshold, and valid allowance.";
    return;
  }

  if (callbackState === "Executed" || callbackState === "Failed" || callbackState === "Cancelled") {
    els.manualExecuteHint.textContent = "Manual execution is only relevant while the current callback order is still live.";
    return;
  }

  els.manualExecuteHint.textContent = "Manual execution becomes available when the threshold is met but Reactive does not continue.";
}

function renderAll() {
  syncDerivedAddresses();
  renderHeader();
  renderStatus();
  renderLiquidity();
  renderPrediction();
  renderRecovery();
  renderDelivery();
  renderActionLog();
  renderDebugPanels();
  renderFallbackControls();
}

async function tokenMetadata(address, providerInstance) {
  const token = new ethers.Contract(address, erc20Abi, providerInstance);
  const [symbol, decimals] = await Promise.allSettled([token.symbol(), token.decimals()]);
  return {
    symbol: symbol.status === "fulfilled" ? symbol.value : shortAddress(address),
    decimals: decimals.status === "fulfilled" ? Number(decimals.value) : defaultTokenDecimals,
    contract: token
  };
}

async function readPairState() {
  const pairAddress = normalizedAddress(els.pairAddress.value);
  const pair = new ethers.Contract(pairAddress, pairAbi, callbackReadProvider);
  const [reserves, token0Address, token1Address] = await Promise.all([
    pair.getReserves(),
    pair.token0(),
    pair.token1()
  ]);

  const [token0, token1] = await Promise.all([
    tokenMetadata(token0Address, callbackReadProvider),
    tokenMetadata(token1Address, callbackReadProvider)
  ]);

  const clientWallet = appState.env.CLIENT_WALLET || appState.config.clientWallet || appState.chain.walletAddress || ethers.ZeroAddress;
  const [token0Balance, token1Balance] = await Promise.all([
    token0.contract.balanceOf(clientWallet),
    token1.contract.balanceOf(clientWallet)
  ]);

  const reserve0 = Number(ethers.formatUnits(reserves.reserve0, token0.decimals));
  const reserve1 = Number(ethers.formatUnits(reserves.reserve1, token1.decimals));
  const balance0 = Number(ethers.formatUnits(token0Balance, token0.decimals));
  const balance1 = Number(ethers.formatUnits(token1Balance, token1.decimals));

  appState.chain.pair = {
    address: pairAddress,
    token0Address,
    token1Address,
    token0Symbol: token0.symbol,
    token1Symbol: token1.symbol,
    token0Decimals: token0.decimals,
    token1Decimals: token1.decimals,
    reserve0,
    reserve1
  };
  appState.chain.balances = {
    clientWallet,
    token0: balance0,
    token1: balance1
  };

  appState.chain.derived = computeDerivedMetrics({
    sellToken0: els.sellToken0.checked,
    coefficient: els.coefficient.value,
    threshold: els.threshold.value,
    reserve0,
    reserve1
  });
  appState.chain.liquidityProfile = computeLiquidityProfile({
    reserve0,
    reserve1,
    token0Symbol: token0.symbol,
    token1Symbol: token1.symbol,
    baselineReserve0: appState.config.baselineReserve0,
    baselineReserve1: appState.config.baselineReserve1
  });
  appState.chain.prediction = predictTriggerImpact({
    sellToken0: els.sellToken0.checked,
    inputTokenSide: els.experimentInputToken?.value || "token0",
    coefficient: els.coefficient.value,
    threshold: els.threshold.value,
    reserve0,
    reserve1,
    transferAmount: els.transferAmountTokens.value,
    amount0Out: els.amount0OutTokens.value,
    amount1Out: els.amount1OutTokens.value
  });
}

async function readCallbackState() {
  if (!hasAddress(els.callbackAddress.value)) {
    appState.chain.callbackOrder = null;
    return;
  }
  const callbackAddress = normalizedAddress(els.callbackAddress.value);
  const callback = new ethers.Contract(callbackAddress, callbackAbi, callbackReadProvider);

  const readOrder = async (orderId) => {
    const [storedOrderId, pair, client, sellToken0, amount, coefficient, threshold, state, failureReason] = await callback.getOrderView(orderId);
    appState.chain.callbackOrder = {
      orderId: storedOrderId.toString(),
      pair,
      client,
      sellToken0,
      amountWei: amount.toString(),
      amountTokens: ethers.formatUnits(amount, defaultTokenDecimals),
      coefficient: coefficient.toString(),
      threshold: threshold.toString(),
      stateLabel: stateLabel(state),
      failureReason: failureLabel(failureReason)
    };
    appState.sessionOrderId = storedOrderId.toString();
  };

  try {
    if (appState.sessionOrderId !== null && appState.sessionOrderId !== undefined) {
      try {
        await readOrder(BigInt(appState.sessionOrderId));
        return;
      } catch {
        appState.sessionOrderId = null;
      }
    }

    const hasOrder = await callback.hasOrder();
    if (!hasOrder) {
      appState.chain.callbackOrder = null;
      return;
    }

    const latestOrderId = (await callback.nextOrderId()) - 1n;
    await readOrder(latestOrderId);
  } catch {
    appState.chain.callbackOrder = null;
  }
}

async function readReactiveState() {
  if (!hasAddress(els.reactiveAddress.value)) {
    appState.chain.reactiveOrder = null;
    return;
  }
  const reactiveAddress = normalizedAddress(els.reactiveAddress.value);
  const reactive = new ethers.Contract(reactiveAddress, reactiveAbi, reactiveReadProvider);
  try {
    const [orderId, pair, client, sellToken0, coefficient, threshold, state, failureReason] = await reactive.getTrackedOrder();
    appState.chain.reactiveOrder = {
      orderId: orderId.toString(),
      pair,
      client,
      sellToken0,
      coefficient: coefficient.toString(),
      threshold: threshold.toString(),
      stateLabel: stateLabel(state),
      failureReason: failureLabel(failureReason)
    };
  } catch {
    appState.chain.reactiveOrder = null;
  }
}

function formatNativeAmount(weiValue) {
  return formatTokenAmount(Number(ethers.formatEther(weiValue)));
}

function recommendedFundingWei(shortfallWei) {
  const shortage = shortfallWei > 0n ? shortfallWei : 0n;
  return shortage + (shortage / 4n) + minFundingBufferWei;
}

async function readRecoveryDiagnostics() {
  const pair = appState.chain.pair;
  const derived = appState.chain.derived;
  if (!pair || !derived) return;
  if (!hasAddress(els.reactiveAddress.value) || !hasAddress(els.callbackAddress.value) || !hasAddress(els.systemContractAddress.value)) {
    appState.chain.recovery = null;
    appState.chain.delivery = null;
    return;
  }

  const reactiveAddress = normalizedAddress(els.reactiveAddress.value);
  const callbackAddress = normalizedAddress(els.callbackAddress.value);
  const systemContractAddress = normalizedAddress(els.systemContractAddress.value);
  const walletAddress = appState.env.CLIENT_WALLET || appState.chain.walletAddress || ethers.ZeroAddress;
  const sellTokenAddress = currentOrderSellTokenAddress();
  const sellToken = new ethers.Contract(sellTokenAddress, erc20Abi, callbackReadProvider);
  const payableContract = new ethers.Contract(systemContractAddress, payableAbi, reactiveReadProvider);

  const [reactiveBalanceWei, reactiveDebtWei, allowanceWei] = await Promise.all([
    reactiveReadProvider.getBalance(reactiveAddress),
    payableContract.debt(reactiveAddress),
    sellToken.allowance(walletAddress, callbackAddress)
  ]);

  const requiredAllowanceWei = toWei(els.amountTokens.value);
  const shortfallWei = reactiveDebtWei > reactiveBalanceWei ? reactiveDebtWei - reactiveBalanceWei : 0n;
  const balanceReady = reactiveBalanceWei >= reactiveDebtWei;
  const allowanceReady = allowanceWei >= requiredAllowanceWei;
  const delivery = buildDeliveryDiagnostics({
    reactiveBalanceWei,
    debtWei: reactiveDebtWei,
    thresholdState: derived.thresholdState,
    ...collectDeliveryCheckpointEvents({
      pairEvents: appState.chain.events.pair,
      reactiveEvents: appState.chain.events.reactive,
      callbackEvents: appState.chain.events.callback
    })
  });
  appState.chain.delivery = delivery;

  let headline = "Recovery path is clear";
  let body = "Balances, debt, and allowance look good enough for a clean create → trigger pass.";
  let orderFlowHint = "Next best step: create the next order or trigger the current one depending on the callback state.";

  if (!balanceReady) {
    headline = "Reactive contract needs funding";
    body = "Reactive owes more native token than it currently holds. Fund the contract on Lasna, then call coverDebt before trusting trigger delivery.";
    orderFlowHint = "Run Fund Reactive first, then Cover Debt, then create a fresh order.";
  } else if (!allowanceReady) {
    headline = "Allowance is still blocking execution";
    body = "The callback contract cannot pull enough sell token from the client wallet yet. Approve before you expect callback execution to succeed.";
    orderFlowHint = "Run Approve on Sepolia, then create a fresh order.";
  } else if (appState.chain.callbackOrder?.stateLabel === "Failed") {
    headline = "Current order is terminal";
    body = "The latest callback order is already in a failed state. Create a fresh order before comparing more trigger experiments.";
    orderFlowHint = "Create a new order, then retry the liquidity experiment.";
  } else if (delivery.health.code !== "healthy") {
    headline = delivery.health.headline;
    body = delivery.health.body;
    orderFlowHint = recommendedActionLabel(delivery.recommendedActions[0]);
  }

  appState.chain.recovery = {
    reactiveBalanceWei,
    reactiveDebtWei,
    reactiveShortfallWei: shortfallWei,
    recommendedFundingWei: recommendedFundingWei(shortfallWei),
    reactiveBalance: formatNativeAmount(reactiveBalanceWei),
    reactiveDebt: formatNativeAmount(reactiveDebtWei),
    reactiveShortfall: formatNativeAmount(shortfallWei),
    allowanceDisplay: `${formatTokenAmount(Number(ethers.formatUnits(allowanceWei, defaultTokenDecimals)))} / ${els.amountTokens.value}`,
    allowanceHint: allowanceReady
      ? "Allowance covers the current order amount."
      : "Allowance is below the current order size, so callback execution will fail.",
    allowanceReady,
    observedPrice: derived.observedPrice,
    thresholdValue: derived.thresholdValue,
    thresholdGap: derived.distanceToThreshold,
    headline,
    body,
    orderFlowHint
  };
}

function summarizeEvent(parsed) {
  const args = parsed.args;
  if (parsed.name === "StopOrderCreated") {
    return {
      label: "Created",
      detail: `order ${args.orderId} · threshold ${args.threshold.toString()}`
    };
  }

  if (parsed.name === "StopOrderExecuted") {
    return {
      label: "Executed",
      detail: `order ${args.orderId} · out ${formatTokenAmount(Number(ethers.formatUnits(args.amountOut, defaultTokenDecimals)))}`
    };
  }

  if (parsed.name === "StopOrderExecutionFailed") {
    return {
      label: "Failed",
      detail: `order ${args.orderId} · ${failureLabel(args.reason)}`
    };
  }

  if (parsed.name === "StopOrderCancelled") {
    return {
      label: "Cancelled",
      detail: `order ${args.orderId}`
    };
  }

  if (parsed.name === "StopOrderConfigured") {
    return {
      label: "Configured",
      detail: `order ${args.orderId} · threshold ${args.threshold.toString()}`
    };
  }

  if (parsed.name === "StopOrderTriggerAttempted") {
    return {
      label: "Trigger attempted",
      detail: `order ${args.orderId} · observed ${args.observedPrice.toString()}`
    };
  }

  return {
    label: "Execution recorded",
    detail: `order ${args.orderId} · ${stateLabel(args.state)} / ${failureLabel(args.failureReason)}`
  };
}

function summarizePairSync(log, parsed) {
  return {
    name: parsed.name,
    blockNumber: log.blockNumber,
    label: "Sync",
    detail: `reserve0 ${parsed.args.reserve0.toString()} · reserve1 ${parsed.args.reserve1.toString()}`,
    blockLabel: `Sepolia · block ${log.blockNumber}`
  };
}

async function readRecentEvents() {
  if (!hasAddress(els.pairAddress.value)) {
    appState.chain.events = { pair: [], callback: [], reactive: [] };
    return;
  }
  const pairAddress = normalizedAddress(els.pairAddress.value);
  const callbackAddress = hasAddress(els.callbackAddress.value) ? normalizedAddress(els.callbackAddress.value) : null;
  const reactiveAddress = hasAddress(els.reactiveAddress.value) ? normalizedAddress(els.reactiveAddress.value) : null;

  const [callbackLatestBlock, reactiveLatestBlock] = await Promise.all([
    callbackReadProvider.getBlockNumber(),
    reactiveReadProvider.getBlockNumber()
  ]);

  const [pairLogs, callbackLogs, reactiveLogs] = await Promise.all([
    callbackReadProvider.getLogs({
      address: pairAddress,
      fromBlock: Math.max(0, callbackLatestBlock - eventLookbackBlocks),
      toBlock: callbackLatestBlock
    }),
    callbackAddress ? callbackReadProvider.getLogs({
      address: callbackAddress,
      fromBlock: Math.max(0, callbackLatestBlock - eventLookbackBlocks),
      toBlock: callbackLatestBlock
    }) : Promise.resolve([]),
    reactiveAddress ? reactiveReadProvider.getLogs({
      address: reactiveAddress,
      fromBlock: Math.max(0, reactiveLatestBlock - eventLookbackBlocks),
      toBlock: reactiveLatestBlock
    }) : Promise.resolve([])
  ]);

  appState.chain.events.pair = pairLogs
    .map((log) => {
      try {
        const parsed = pairEventInterface.parseLog(log);
        return summarizePairSync(log, parsed);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  appState.chain.events.callback = callbackLogs
    .map((log) => {
      try {
        const parsed = callbackEventInterface.parseLog(log);
        const summary = summarizeEvent(parsed);
        return {
          name: parsed.name,
          blockNumber: log.blockNumber,
          ...summary,
          blockLabel: `Sepolia · block ${log.blockNumber}`
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  appState.chain.events.reactive = reactiveLogs
    .map((log) => {
      try {
        const parsed = reactiveEventInterface.parseLog(log);
        const summary = summarizeEvent(parsed);
        return {
          name: parsed.name,
          blockNumber: log.blockNumber,
          ...summary,
          blockLabel: `Lasna · block ${log.blockNumber}`
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

async function refreshServiceState() {
  try {
    const response = await fetch("/api/state");
    if (!response.ok) return;
    const payload = await response.json();
    appState.actions = payload.actions || appState.actions;
    appState.env = payload.env || appState.env;
    appState.serviceHealth = payload.serviceHealth || appState.serviceHealth;
  } catch {
    // Keep the current snapshot if the service briefly flakes.
  }
}

async function refreshChainState() {
  setError("");
  try {
    if (!hasAddress(els.pairAddress.value)) {
      appState.chain = emptyChainState();
      renderAll();
      return;
    }
    await Promise.all([readPairState(), readCallbackState(), readReactiveState(), refreshServiceState()]);
    await readRecentEvents();
    await readRecoveryDiagnostics();
    renderAll();
  } catch (error) {
    setError(error.message);
  }
}

function schedulePoll(delay = pollMs) {
  clearTimeout(pollHandle);
  pollHandle = setTimeout(async () => {
    if (document.hidden || !autoRefreshEnabled || appState.busy) {
      schedulePoll(delay);
      return;
    }
    await refreshChainState();
    schedulePoll(delay);
  }, delay);
}

function toWei(value, decimals = defaultTokenDecimals) {
  return ethers.parseUnits(value || "0", decimals).toString();
}

function basePayload() {
  return {
    callbackAddress: els.callbackAddress.value.trim(),
    reactiveAddress: els.reactiveAddress.value.trim(),
    pairAddress: els.pairAddress.value.trim(),
    tokenAddress: currentOrderSellTokenAddress(),
    clientWallet: appState.env.CLIENT_WALLET || appState.chain.walletAddress || "",
    sellToken0: els.sellToken0.checked,
    amountTokens: els.amountTokens.value,
    amount: toWei(els.amountTokens.value),
    coefficient: els.coefficient.value.trim(),
    threshold: els.threshold.value.trim(),
    orderId: appState.chain.callbackOrder?.orderId
  };
}

function triggerPayload() {
  return {
    ...basePayload(),
    experimentTokenAddress: currentExperimentTokenAddress(),
    experimentInputToken: els.experimentInputToken?.value || "token0",
    transferAmountTokens: els.transferAmountTokens.value,
    amount0OutTokens: els.amount0OutTokens.value,
    amount1OutTokens: els.amount1OutTokens.value,
    transferAmount: toWei(els.transferAmountTokens.value),
    amount0Out: toWei(els.amount0OutTokens.value),
    amount1Out: toWei(els.amount1OutTokens.value)
  };
}

function showModal(preview, onConfirm) {
  modalAction = onConfirm;
  els.modalTitle.textContent = preview.title;
  els.modalSummary.textContent = preview.summary;
  els.modalChecklist.innerHTML = "";
  preview.checklist.forEach((item) => {
    const li = document.createElement("li");
    li.textContent = item;
    els.modalChecklist.appendChild(li);
  });
  els.previewModal.classList.remove("hidden");
  els.previewModal.setAttribute("aria-hidden", "false");
}

function closeModal() {
  modalAction = null;
  els.previewModal.classList.add("hidden");
  els.previewModal.setAttribute("aria-hidden", "true");
}

function clearEvidencePanel() {
  appState.chain.delivery = null;
  appState.chain.events = { pair: [], callback: [], reactive: [] };
  if (els.executionHint) {
    els.executionHint.textContent = "Evidence cleared from the dashboard. Run a fresh create / trigger cycle to collect a new trail.";
  }
  renderDelivery();
  renderDebugPanels();
}

async function previewRemoteAction(actionType, payload) {
  const response = await fetch("/api/actions/preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ actionType, ...payload })
  });
  if (!response.ok) {
    throw new Error("Could not generate action preview.");
  }
  return response.json();
}

async function executeRemoteAction(actionType, payload) {
  appState.busy = true;
  try {
    const response = await fetch(`/api/actions/${actionType}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    });
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error || body.errorMessage || body.message || "Action failed");
    }
    if (body.orderId !== undefined && body.orderId !== null) {
      appState.sessionOrderId = String(body.orderId);
    }
    if (actionType === "create-order" && body.reactiveAddress) {
      const nextReactiveAddress = String(body.reactiveAddress);
      appState.config = { ...appState.config, reactiveAddress: nextReactiveAddress };
      els.reactiveAddress.value = nextReactiveAddress;
      persistFormState();
    }
    if (actionType === "create-order") {
      appState.uiSessionPhase = "created";
    } else {
      appState.uiSessionPhase = "live";
    }
    appState.actions = [body, ...appState.actions.filter((item) => item.id !== body.id)];
    await refreshChainState();
    renderActionLog();
  } finally {
    appState.busy = false;
  }
}

async function ensureWalletReady(targetChainId) {
  if (!window.ethereum) {
    throw new Error("MetaMask was not detected in this browser.");
  }

  const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();

  const network = await provider.getNetwork();
  const plan = createWalletActionPlan({
    currentChainId: network.chainId.toString(),
    targetChainId,
    walletConnected: accounts.length > 0
  });

  if (plan.requiresSwitch) {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: plan.targetChainHex }]
    });
    provider = new ethers.BrowserProvider(window.ethereum);
    signer = await provider.getSigner();
  }

  appState.chain.walletAddress = await signer.getAddress();
  renderHeader();
}

async function runWalletAction({ targetChainId, title, submit }) {
  closeModal();
  try {
    await ensureWalletReady(targetChainId);
    const tx = await submit();
    if (els.executionHint) {
      els.executionHint.textContent = `${title} submitted in MetaMask: ${tx.hash}`;
    }
    await tx.wait();
    await refreshChainState();
  } catch (error) {
    const message = describeWalletActionError(error);
    setError(message);
    if (els.executionHint) {
      els.executionHint.textContent = `${title} failed before a usable wallet transaction was submitted.`;
    }
    throw error;
  }
}

async function approveWithWallet() {
  await runWalletAction({
    targetChainId: appState.config.destinationChainId || "11155111",
    title: "Approve",
    submit: async () => {
      const token = new ethers.Contract(normalizedAddress(currentOrderSellTokenAddress()), erc20Abi, signer);
      return token.approve(normalizedAddress(els.callbackAddress.value), toWei(els.amountTokens.value));
    }
  });
}

async function cancelOrderWithWallet() {
  const orderId = appState.chain.callbackOrder?.orderId;
  if (orderId === undefined || orderId === null) {
    throw new Error("No callback order is available to cancel.");
  }

  await runWalletAction({
    targetChainId: appState.config.destinationChainId || "11155111",
    title: "Cancel current order",
    submit: async () => {
      const callback = new ethers.Contract(normalizedAddress(els.callbackAddress.value), callbackAbi, signer);
      return callback.cancelStopOrder(orderId);
    }
  });
}

async function manualExecuteWithWallet() {
  const orderId = appState.chain.callbackOrder?.orderId;
  if (orderId === undefined || orderId === null) {
    throw new Error("No callback order is available for manual execution.");
  }

  appState.uiSessionPhase = "live";
  await runWalletAction({
    targetChainId: appState.config.destinationChainId || "11155111",
    title: "Manual execute",
    submit: async () => {
      const callback = new ethers.Contract(normalizedAddress(els.callbackAddress.value), callbackAbi, signer);
      return callback.manualExecuteStopOrder(orderId);
    }
  });
}

async function fundReactiveWithWallet() {
  const value = appState.chain.recovery?.recommendedFundingWei || minFundingBufferWei;
  await runWalletAction({
    targetChainId: appState.config.reactiveChainId || "5318007",
    title: "Fund Reactive",
    submit: async () => signer.sendTransaction({
      to: normalizedAddress(els.reactiveAddress.value),
      value
    })
  });
}

async function coverDebtWithWallet() {
  await runWalletAction({
    targetChainId: appState.config.reactiveChainId || "5318007",
    title: "Cover Debt",
    submit: async () => {
      const reactive = new ethers.Contract(normalizedAddress(els.reactiveAddress.value), reactiveAbi, signer);
      return reactive.coverDebt();
    }
  });
}

async function previewAndExecute(actionType, payload) {
  const { preview } = await previewRemoteAction(actionType, payload);
  showModal(preview, async () => {
    closeModal();
    if (els.executionHint) {
      els.executionHint.textContent = `Executing ${actionType}...`;
    }
    try {
      await executeRemoteAction(actionType, payload);
      if (els.executionHint) {
        const fallbackNote = actionType === "trigger-demo" && payload && appState.actions[0]?.autoFallbackTriggered
          ? " Auto fallback completed the callback path."
          : "";
        els.executionHint.textContent = `${actionType} completed.${fallbackNote}`;
      }
    } catch (error) {
      setError(error.message);
      if (els.executionHint) {
        els.executionHint.textContent = `${actionType} failed.`;
      }
    }
  });
}

function previewApprove() {
  const preview = {
    title: "Preview approve sell token",
    summary: `Approve ${shortAddress(currentOrderSellTokenAddress())} for callback ${shortAddress(els.callbackAddress.value)} using amount ${els.amountTokens.value} tokens. This stays wallet-driven on Sepolia.`,
    checklist: [
      "MetaMask should switch to Sepolia before requesting the signature.",
      "This only changes allowance for the sell token that matches the current order direction.",
      "Create Order and Trigger Demo execute through the local control service."
    ]
  };
  showModal(preview, approveWithWallet);
}

function previewCancelOrder() {
  const orderId = appState.chain.callbackOrder?.orderId;
  const callbackState = appState.chain.callbackOrder?.stateLabel || "No callback order";

  showModal({
    title: "Preview cancel current order",
    summary: orderId !== undefined
      ? `Cancel callback order ${orderId} on Sepolia so you can start a fresh order without redeploying the callback or reactive contracts.`
      : "No callback order is currently loaded, so there is nothing available to cancel from this dashboard state.",
    checklist: [
      `Current callback state: ${callbackState}. Only Created or Monitoring orders are cancellable on-chain.`,
      "MetaMask should switch to Sepolia before requesting the cancellation signature.",
      "After cancellation confirms, refresh or renew the UI session and create the next order on the same deployment."
    ]
  }, cancelOrderWithWallet);
}

function previewFundReactive() {
  const recovery = appState.chain.recovery;
  const nativeAmount = recovery ? formatNativeAmount(recovery.recommendedFundingWei) : formatNativeAmount(minFundingBufferWei);
  showModal({
    title: "Preview fund reactive",
    summary: `Send roughly ${nativeAmount} native token to ${shortAddress(els.reactiveAddress.value)} on ${appState.config.reactiveChainName || "Lasna"} so the contract can catch up on subscription debt and keep a buffer.`,
    checklist: [
      "MetaMask should switch to the Reactive chain for this transfer.",
      "Funding alone does not clear debt. Run Cover Debt after the transfer confirms.",
      "This transaction moves native token into the Reactive contract balance."
    ]
  }, fundReactiveWithWallet);
}

function previewManualExecute() {
  const orderId = appState.chain.callbackOrder?.orderId;
  const observedPrice = appState.chain.derived?.observedPrice || "Unknown";
  const threshold = appState.chain.derived?.thresholdValue || "Unknown";

  showModal({
    title: "Preview manual execute fallback",
    summary: orderId !== undefined
      ? `Execute callback order ${orderId} directly on Sepolia because the threshold is already met but Reactive delivery has not continued.`
      : "No callback order is currently loaded, so there is nothing available for manual execution.",
    checklist: [
      `Observed price ${observedPrice} vs threshold ${threshold}. Manual execution only makes sense after the threshold is already satisfied.`,
      "MetaMask should switch to Sepolia before requesting the callback transaction.",
      "This demonstrates the callback completion path even when Reactive trigger delivery is currently stalled."
    ]
  }, manualExecuteWithWallet);
}

function previewCoverDebt() {
  showModal({
    title: "Preview cover debt",
    summary: `Call coverDebt() on ${shortAddress(els.reactiveAddress.value)} so the contract pays its outstanding subscription debt from its own balance.`,
    checklist: [
      "Make sure the Reactive contract already holds enough native token.",
      "MetaMask should switch to the Reactive chain before signing.",
      "After coverDebt succeeds, refresh diagnostics to confirm debt no longer exceeds balance."
    ]
  }, coverDebtWithWallet);
}

function renewSession() {
  appState.uiSessionPhase = "fresh";
  appState.sessionOrderId = null;
  appState.actions = [];
  appState.chain = {
    ...appState.chain,
    callbackOrder: null,
    reactiveOrder: null,
    recovery: null,
    delivery: null,
    events: { pair: [], callback: [], reactive: [] }
  };
  setError("");
  if (els.executionHint) {
    els.executionHint.textContent = "UI session cleared. Deployment addresses stayed connected so you can create a fresh order.";
  }
  renderAll();
}

function bindDerivedRecomputations() {
  if (!appState.chain.pair) return;
  const pair = appState.chain.pair;
  appState.chain.derived = computeDerivedMetrics({
    sellToken0: els.sellToken0.checked,
    coefficient: els.coefficient.value,
    threshold: els.threshold.value,
    reserve0: pair.reserve0,
    reserve1: pair.reserve1
  });
  appState.chain.liquidityProfile = computeLiquidityProfile({
    reserve0: pair.reserve0,
    reserve1: pair.reserve1,
    token0Symbol: pair.token0Symbol,
    token1Symbol: pair.token1Symbol,
    baselineReserve0: appState.config.baselineReserve0,
    baselineReserve1: appState.config.baselineReserve1
  });
  appState.chain.prediction = predictTriggerImpact({
    sellToken0: els.sellToken0.checked,
    inputTokenSide: els.experimentInputToken.value,
    coefficient: els.coefficient.value,
    threshold: els.threshold.value,
    reserve0: pair.reserve0,
    reserve1: pair.reserve1,
    transferAmount: els.transferAmountTokens.value,
    amount0Out: els.amount0OutTokens.value,
    amount1Out: els.amount1OutTokens.value
  });
}

function bindEvents() {
  els.demoModeButton.addEventListener("click", () => setMode("demo"));
  els.operatorModeButton.addEventListener("click", () => setMode("operator"));
  els.connectButton.addEventListener("click", async () => {
    try {
      await connectWallet();
    } catch (error) {
      setError(error.message);
    }
  });
  els.refreshButton.addEventListener("click", refreshChainState);
  if (els.renewSessionButton) {
    els.renewSessionButton.addEventListener("click", () => {
      showModal({
        title: "Renew session",
        summary: "Clear the current callback and reactive session from the dashboard so you can start again with a fresh deployment.",
        checklist: [
          "This only clears the current UI session. It does not delete anything on-chain.",
          "Deployment addresses and shared order parameters stay in place so you can create the next order quickly.",
          "Use this when you want a fresh dashboard view without redeploying callback or reactive contracts."
        ]
      }, async () => renewSession());
    });
  }
  if (els.clearEvidenceButton) {
    els.clearEvidenceButton.addEventListener("click", clearEvidencePanel);
  }
  els.approveButton.addEventListener("click", previewApprove);
  if (els.cancelOrderButton) els.cancelOrderButton.addEventListener("click", previewCancelOrder);
  if (els.fundReactiveButton) els.fundReactiveButton.addEventListener("click", previewFundReactive);
  if (els.manualExecuteButton) els.manualExecuteButton.addEventListener("click", previewManualExecute);
  if (els.coverDebtButton) els.coverDebtButton.addEventListener("click", previewCoverDebt);
  els.createPreviewButton.addEventListener("click", () => previewAndExecute("create-order", basePayload()));
  els.triggerPreviewButton.addEventListener("click", () => previewAndExecute("trigger-demo", triggerPayload()));
  if (els.closePreviewButton) els.closePreviewButton.addEventListener("click", closeModal);
  els.cancelPreviewButton.addEventListener("click", closeModal);
  els.confirmPreviewButton.addEventListener("click", async () => {
    if (!modalAction) return;
    try {
      setButtonBusy(els.confirmPreviewButton, true, "Confirm action", "Running...");
      await modalAction();
      closeModal();
    } catch (error) {
      setError(describeWalletActionError(error));
    } finally {
      setButtonBusy(els.confirmPreviewButton, false, "Confirm action", "Running...");
    }
  });
  els.previewModal.addEventListener("click", (event) => {
    if (event.target.dataset.closeModal) {
      closeModal();
    }
  });

  [
    els.callbackAddress,
    els.reactiveAddress,
    els.pairAddress,
    els.systemContractAddress,
    els.amountTokens,
    els.coefficient,
    els.threshold,
    els.transferAmountTokens,
    els.amount0OutTokens,
    els.amount1OutTokens
  ].filter(Boolean).forEach((input) => {
    input.addEventListener("input", async () => {
      persistFormState();
      bindDerivedRecomputations();
      if (appState.chain.pair) {
        await readRecoveryDiagnostics();
        renderAll();
      }
    });
  });

  els.sellToken0.addEventListener("change", async () => {
    if (els.experimentInputToken) {
      els.experimentInputToken.value = els.sellToken0.checked ? "token0" : "token1";
    }
    persistFormState();
    bindDerivedRecomputations();
    if (appState.chain.pair) {
      await readRecoveryDiagnostics();
      renderAll();
    }
  });

  if (els.experimentInputToken) {
    els.experimentInputToken.addEventListener("change", () => {
      persistFormState();
      bindDerivedRecomputations();
      renderAll();
    });
  }

  document.addEventListener("visibilitychange", () => {
    autoRefreshEnabled = !document.hidden;
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && els.previewModal.getAttribute("aria-hidden") === "false") {
      closeModal();
    }
  });

  if (window.ethereum?.on) {
    window.ethereum.on("accountsChanged", async () => {
      try {
        await connectWallet();
      } catch {
        appState.chain.walletAddress = null;
        renderHeader();
      }
    });
  }
}

async function init() {
  setMode(appState.mode);
  bindEvents();
  await loadServiceConfig();
  try {
    await refreshChainState();
  } finally {
    schedulePoll();
  }
}

init();
