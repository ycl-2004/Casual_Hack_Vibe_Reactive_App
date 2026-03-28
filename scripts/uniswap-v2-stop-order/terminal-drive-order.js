#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

import { STOP_ORDER_CONFIG } from "../../src/demos/uniswap-v2-stop-order/frontend/demo-config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../..");
const envPath = path.join(projectRoot, ".env");

const callbackAbi = [
  "function nextOrderId() view returns (uint256)",
  "function getOrderView(uint256 orderId) view returns (uint256,address,address,bool,uint256,uint256,uint256,uint8,uint8)",
  "function manualExecuteStopOrder(uint256 orderId)",
  "function cancelStopOrder(uint256 orderId)"
];

const reactiveAbi = [
  "function getTrackedOrder() view returns (uint256,address,address,bool,uint256,uint256,uint8,uint8)",
  "function coverDebt()",
  "function repairSubscriptions()"
];

const pairAbi = [
  "function getReserves() view returns (uint112 reserve0,uint112 reserve1,uint32 blockTimestampLast)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function swap(uint256,uint256,address,bytes)"
];

const erc20Abi = [
  "function transfer(address,uint256) returns (bool)",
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

const callbackInterface = new ethers.Interface(callbackEventAbi);
const reactiveInterface = new ethers.Interface(reactiveEventAbi);

const stateLabels = ["Created", "Armed", "Triggered", "Executed", "Failed", "Cancelled"];
const failureLabels = ["None", "PriceNotMet", "InsufficientAllowance", "InsufficientBalance", "SwapFailed", "InvalidState", "MissingOrder"];
const syncTopic = "0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1";

function readEnvFile(filePath) {
  const contents = fs.readFileSync(filePath, "utf8");
  return Object.fromEntries(
    contents
      .split(/\r?\n/)
      .filter(Boolean)
      .filter((line) => !line.trim().startsWith("#"))
      .map((line) => {
        const [key, ...rest] = line.split("=");
        return [key.trim(), rest.join("=").trim()];
      })
  );
}

function parseArgs(argv) {
  const result = {
    action: "status",
    orderId: null,
    transferAmountTokens: "0.02",
    amount0OutTokens: "0",
    amount1OutTokens: "0.005",
    fundAmountNative: "0.01",
    dryRun: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--repair-subscriptions") result.action = "repair-subscriptions";
    else if (arg === "--repair-and-push") result.action = "repair-and-push";
    else if (arg === "--repair-fresh-and-push") result.action = "repair-fresh-and-push";
    if (arg === "--push") result.action = "push";
    else if (arg === "--manual-execute") result.action = "manual-execute";
    else if (arg === "--cancel") result.action = "cancel";
    else if (arg === "--fund-cover") result.action = "fund-cover";
    else if (arg === "--rearm") result.action = "rearm";
    else if (arg === "--deploy-fresh-reactive") result.action = "deploy-fresh-reactive";
    else if (arg === "--status") result.action = "status";
    else if (arg === "--dry-run") result.dryRun = true;
    else if (arg === "--order-id") result.orderId = argv[index + 1], index += 1;
    else if (arg === "--transfer") result.transferAmountTokens = argv[index + 1], index += 1;
    else if (arg === "--amount0out") result.amount0OutTokens = argv[index + 1], index += 1;
    else if (arg === "--amount1out") result.amount1OutTokens = argv[index + 1], index += 1;
    else if (arg === "--fund-native") result.fundAmountNative = argv[index + 1], index += 1;
  }

  return result;
}

function fmt(value, decimals = 18) {
  return Number(ethers.formatUnits(value, decimals));
}

function shortHash(hash) {
  return hash ? `${hash.slice(0, 10)}...${hash.slice(-8)}` : "n/a";
}

function loadArtifact(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(projectRoot, relativePath), "utf8"));
}

function normalizeHex(hexValue) {
  return hexValue.startsWith("0x") ? hexValue.slice(2).toLowerCase() : hexValue.toLowerCase();
}

function maskImmutableReferences(bytecode, immutableReferences) {
  const chars = normalizeHex(bytecode).split("");
  for (const refs of Object.values(immutableReferences || {})) {
    for (const ref of refs) {
      const start = ref.start * 2;
      const length = ref.length * 2;
      for (let index = start; index < start + length; index += 1) {
        chars[index] = "0";
      }
    }
  }
  return chars.join("");
}

async function checkReactiveRuntime(providerLasna, address) {
  const artifact = loadArtifact("out/UniswapDemoStopOrderReactive.sol/UniswapDemoStopOrderReactive.json");
  const onchain = await providerLasna.getCode(address);
  const normalizedLocal = maskImmutableReferences(
    artifact.deployedBytecode.object,
    artifact.deployedBytecode.immutableReferences
  );
  const normalizedOnchain = maskImmutableReferences(
    onchain,
    artifact.deployedBytecode.immutableReferences
  );

  return {
    matchesLocalRuntime: normalizedLocal === normalizedOnchain,
    localLength: normalizeHex(artifact.deployedBytecode.object).length / 2,
    onchainLength: normalizeHex(onchain).length / 2
  };
}

async function tokenMeta(address, provider) {
  const token = new ethers.Contract(address, erc20Abi, provider);
  const [symbol, decimals] = await Promise.all([token.symbol(), token.decimals()]);
  return { symbol, decimals: Number(decimals), contract: token };
}

function computeObservedPrice({ sellToken0, coefficient, reserve0, reserve1 }) {
  if (sellToken0) return (reserve1 * coefficient) / reserve0;
  return (reserve0 * coefficient) / reserve1;
}

async function fetchStatus({ providerSepolia, providerLasna, env, orderId, reactiveAddress = STOP_ORDER_CONFIG.reactiveAddress }) {
  const callback = new ethers.Contract(STOP_ORDER_CONFIG.callbackAddress, callbackAbi, providerSepolia);
  const reactive = new ethers.Contract(reactiveAddress, reactiveAbi, providerLasna);
  const pair = new ethers.Contract(STOP_ORDER_CONFIG.pairAddress, pairAbi, providerSepolia);
  const system = new ethers.Contract(STOP_ORDER_CONFIG.systemContractAddress, payableAbi, providerLasna);

  const nextOrderId = await callback.nextOrderId();
  const resolvedOrderId = orderId ?? Number(nextOrderId) - 1;
  const callbackOrder = await callback.getOrderView(resolvedOrderId);
  const trackedOrder = await reactive.getTrackedOrder();
  const [reserves, token0Address, token1Address, debtWei] = await Promise.all([
    pair.getReserves(),
    pair.token0(),
    pair.token1(),
    system.debt(reactiveAddress)
  ]);

  const [token0, token1] = await Promise.all([
    tokenMeta(token0Address, providerSepolia),
    tokenMeta(token1Address, providerSepolia)
  ]);

  const reserve0 = fmt(reserves.reserve0, token0.decimals);
  const reserve1 = fmt(reserves.reserve1, token1.decimals);
  const observedPrice = computeObservedPrice({
    sellToken0: callbackOrder[3],
    coefficient: Number(callbackOrder[5]),
    reserve0,
    reserve1
  });

  const sellTokenAddress = callbackOrder[3] ? token0Address : token1Address;
  const sellTokenMeta = callbackOrder[3] ? token0 : token1;
  const sellToken = new ethers.Contract(sellTokenAddress, erc20Abi, providerSepolia);
  const [allowanceWei, walletBalanceWei, reactiveBalanceWei] = await Promise.all([
    sellToken.allowance(env.CLIENT_WALLET, STOP_ORDER_CONFIG.callbackAddress),
    sellToken.balanceOf(env.CLIENT_WALLET),
    providerLasna.getBalance(reactiveAddress)
  ]);

  return {
    resolvedOrderId,
    nextOrderId: Number(nextOrderId),
    reactiveAddress,
    callbackOrder,
    trackedOrder,
    reserve0,
    reserve1,
    observedPrice,
    token0,
    token1,
    sellTokenMeta,
    sellTokenAddress,
    allowanceWei,
    walletBalanceWei,
    reactiveBalanceWei,
    debtWei,
    runtimeCheck: await checkReactiveRuntime(providerLasna, reactiveAddress)
  };
}

async function fetchRecentEvidence({ providerSepolia, providerLasna, orderId, reactiveAddress = STOP_ORDER_CONFIG.reactiveAddress }) {
  const latestSepolia = await providerSepolia.getBlockNumber();
  const latestLasna = await providerLasna.getBlockNumber();
  const fromSepolia = Math.max(0, latestSepolia - 4000);
  const fromLasna = Math.max(0, latestLasna - 4000);
  const topicOrderId = ethers.zeroPadValue(ethers.toBeHex(orderId), 32);

  const [pairLogs, callbackLogs, reactiveLogs] = await Promise.all([
    providerSepolia.getLogs({
      address: STOP_ORDER_CONFIG.pairAddress,
      topics: [syncTopic],
      fromBlock: fromSepolia,
      toBlock: latestSepolia
    }),
    providerSepolia.getLogs({
      address: STOP_ORDER_CONFIG.callbackAddress,
      topics: [null, topicOrderId],
      fromBlock: fromSepolia,
      toBlock: latestSepolia
    }),
    providerLasna.getLogs({
      address: reactiveAddress,
      topics: [null, topicOrderId],
      fromBlock: fromLasna,
      toBlock: latestLasna
    })
  ]);

  return {
    pairLogCount: pairLogs.length,
    latestPairSyncBlock: pairLogs.at(-1)?.blockNumber ?? null,
    callbackEvents: callbackLogs.map((log) => ({
      blockNumber: log.blockNumber,
      name: callbackInterface.parseLog(log).name
    })),
    reactiveEvents: reactiveLogs.map((log) => ({
      blockNumber: log.blockNumber,
      name: reactiveInterface.parseLog(log).name
    }))
  };
}

function printStatus(status, evidence) {
  const callbackState = Number(status.callbackOrder[7]);
  const callbackFailure = Number(status.callbackOrder[8]);
  const reactiveState = Number(status.trackedOrder[6]);
  const reactiveFailure = Number(status.trackedOrder[7]);
  const callbackStateLabel = stateLabels[callbackState];
  const reactiveStateLabel = stateLabels[reactiveState];
  const callbackReachedTerminal =
    callbackStateLabel === "Executed" ||
    callbackStateLabel === "Failed" ||
    callbackStateLabel === "Cancelled";

  console.log("Order snapshot");
  console.log(`- orderId: ${status.resolvedOrderId} (nextOrderId=${status.nextOrderId})`);
  console.log(`- callback state: ${callbackState} ${callbackStateLabel}`);
  console.log(`- callback failure: ${callbackFailure} ${failureLabels[callbackFailure]}`);
  console.log(`- reactive address: ${status.reactiveAddress}`);
  console.log(`- reactive state: ${reactiveState} ${reactiveStateLabel}`);
  console.log(`- reactive failure: ${reactiveFailure} ${failureLabels[reactiveFailure]}`);
  if (callbackReachedTerminal) {
    console.log(`- effective reactive outcome: ${callbackStateLabel} (derived from callback terminal state; RN-side tracked storage may stay ${reactiveStateLabel})`);
  }
  console.log(`- sell token: ${status.sellTokenMeta.symbol} ${status.sellTokenAddress}`);
  console.log(`- allowance: ${ethers.formatUnits(status.allowanceWei, status.sellTokenMeta.decimals)} ${status.sellTokenMeta.symbol}`);
  console.log(`- wallet balance: ${ethers.formatUnits(status.walletBalanceWei, status.sellTokenMeta.decimals)} ${status.sellTokenMeta.symbol}`);
  console.log(`- reactive balance: ${ethers.formatEther(status.reactiveBalanceWei)} native`);
  console.log(`- reactive debt: ${ethers.formatEther(status.debtWei)} native`);
  console.log(`- runtime matches local build: ${status.runtimeCheck.matchesLocalRuntime} (local=${status.runtimeCheck.localLength} bytes, onchain=${status.runtimeCheck.onchainLength} bytes)`);
  console.log(`- reserve0: ${status.reserve0}`);
  console.log(`- reserve1: ${status.reserve1}`);
  console.log(`- observed price: ${status.observedPrice}`);
  console.log(`- threshold: ${status.callbackOrder[6].toString()}`);
  console.log(`- threshold met: ${status.observedPrice <= Number(status.callbackOrder[6])}`);
  console.log("Recent evidence");
  console.log(`- latest pair Sync block: ${evidence.latestPairSyncBlock ?? "none in lookback"} (${evidence.pairLogCount} sync logs in lookback)`);
  console.log(`- callback events: ${evidence.callbackEvents.length ? evidence.callbackEvents.map((event) => `${event.name}@${event.blockNumber}`).join(", ") : "none"}`);
  console.log(`- reactive events: ${evidence.reactiveEvents.length ? evidence.reactiveEvents.map((event) => `${event.name}@${event.blockNumber}`).join(", ") : "none"}`);
}

function needsRearm(status) {
  const trackedState = Number(status.trackedOrder[6]);
  if (trackedState !== 1) {
    return true;
  }

  if (Number(status.trackedOrder[0]) !== Number(status.resolvedOrderId)) {
    return true;
  }

  if (status.trackedOrder[1].toLowerCase() !== STOP_ORDER_CONFIG.pairAddress.toLowerCase()) {
    return true;
  }

  if (status.trackedOrder[2].toLowerCase() !== status.callbackOrder[2].toLowerCase()) {
    return true;
  }

  if (Boolean(status.trackedOrder[3]) !== Boolean(status.callbackOrder[3])) {
    return true;
  }

  if (status.trackedOrder[4].toString() !== status.callbackOrder[5].toString()) {
    return true;
  }

  if (status.trackedOrder[5].toString() !== status.callbackOrder[6].toString()) {
    return true;
  }

  return false;
}

function printRepairPlan(status, { willFundDebt, willRepairSubscriptions, willRearm, willPush }) {
  console.log("Dry run plan");
  console.log(`- current reactive address: ${status.reactiveAddress}`);
  console.log(`- debt snapshot: debt=${ethers.formatEther(status.debtWei)} native, balance=${ethers.formatEther(status.reactiveBalanceWei)} native`);
  console.log(`- repair subscription action: ${willRepairSubscriptions ? "call repairSubscriptions()" : "skip"}`);
  console.log(`- re-arm action: ${willRearm ? "deploy a fresh order-specific Reactive instead of mutating the old one" : "skip"}`);
  console.log(`- Sepolia push action: ${willPush ? `transfer ${status.sellTokenMeta.symbol} and swap to perturb the pair` : "skip"}`);
  console.log(`- debt handling: ${willFundDebt ? "fund reactive and call coverDebt()" : "skip"}`);
}

function countEventsByName(events, name) {
  return events.filter((event) => event.name === name).length;
}

async function deployOrderSpecificReactive({ providerLasna, status, env }) {
  const wallet = new ethers.Wallet(env.REACTIVE_PRIVATE_KEY, providerLasna);
  const artifact = loadArtifact("out/UniswapDemoStopOrderReactive.sol/UniswapDemoStopOrderReactive.json");
  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode.object, wallet);
  const deployed = await factory.deploy(
    STOP_ORDER_CONFIG.pairAddress,
    STOP_ORDER_CONFIG.callbackAddress,
    status.resolvedOrderId,
    status.callbackOrder[2],
    status.callbackOrder[3],
    status.callbackOrder[5],
    status.callbackOrder[6],
    { value: ethers.parseEther("0.02") }
  );
  console.log(`- fresh reactive deploy tx: ${shortHash(deployed.deploymentTransaction().hash)}`);
  await deployed.waitForDeployment();
  const freshAddress = await deployed.getAddress();
  console.log(`- fresh reactive address: ${freshAddress}`);

  const repairTx = await deployed.repairSubscriptions();
  console.log(`- fresh repairSubscriptions tx: ${shortHash(repairTx.hash)}`);
  await repairTx.wait();

  return freshAddress;
}

async function rearmReactive({ providerLasna, status, env }) {
  console.log("- old Reactive instances are immutable under the dual-state model; deploying a fresh order-specific instance");
  return deployOrderSpecificReactive({ providerLasna, status, env });
}

async function fundAndCoverDebt({ providerLasna, env, fundAmountNative, reactiveAddress = STOP_ORDER_CONFIG.reactiveAddress }) {
  const wallet = new ethers.Wallet(env.REACTIVE_PRIVATE_KEY, providerLasna);
  const reactive = new ethers.Contract(reactiveAddress, reactiveAbi, wallet);

  const fundTx = await wallet.sendTransaction({
    to: reactiveAddress,
    value: ethers.parseEther(fundAmountNative)
  });
  console.log(`- fund tx: ${shortHash(fundTx.hash)}`);
  await fundTx.wait();

  const coverTx = await reactive.coverDebt();
  console.log(`- coverDebt tx: ${shortHash(coverTx.hash)}`);
  await coverTx.wait();
}

async function repairSubscriptions({ providerLasna, env, reactiveAddress = STOP_ORDER_CONFIG.reactiveAddress }) {
  const wallet = new ethers.Wallet(env.REACTIVE_PRIVATE_KEY, providerLasna);
  const reactive = new ethers.Contract(reactiveAddress, reactiveAbi, wallet);

  const tx = await reactive.repairSubscriptions();
  console.log(`- repairSubscriptions tx: ${shortHash(tx.hash)}`);
  await tx.wait();
}

async function deployFreshReactive({ providerLasna, status, env }) {
  return deployOrderSpecificReactive({ providerLasna, status, env });
}

function evaluateRepairOutcome({ initialStatus, initialEvidence, finalStatus, finalEvidence, willPush }) {
  const initialCallbackState = Number(initialStatus.callbackOrder[7]);
  const finalCallbackState = Number(finalStatus.callbackOrder[7]);
  const initialTriggerCount = countEventsByName(initialEvidence.reactiveEvents, "StopOrderTriggerAttempted");
  const finalTriggerCount = countEventsByName(finalEvidence.reactiveEvents, "StopOrderTriggerAttempted");
  const triggerSeen = finalTriggerCount > initialTriggerCount;
  const callbackLeftCreated = initialCallbackState === 0 && finalCallbackState !== 0;
  const callbackStateChanged = finalCallbackState !== initialCallbackState;
  const success = triggerSeen || callbackLeftCreated;
  const verdict = willPush ? (success ? "success" : "failure") : "completed";

  return {
    triggerSeen,
    callbackLeftCreated,
    callbackStateChanged,
    success,
    verdict
  };
}

async function pushSync({
  providerSepolia,
  env,
  status,
  transferAmountTokens,
  amount0OutTokens,
  amount1OutTokens
}) {
  const wallet = new ethers.Wallet(env.DESTINATION_PRIVATE_KEY, providerSepolia);
  const token = new ethers.Contract(status.sellTokenAddress, erc20Abi, wallet);
  const pair = new ethers.Contract(STOP_ORDER_CONFIG.pairAddress, pairAbi, wallet);

  const transferAmount = ethers.parseUnits(transferAmountTokens, status.sellTokenMeta.decimals);
  const amount0Out = ethers.parseUnits(amount0OutTokens, status.token0.decimals);
  const amount1Out = ethers.parseUnits(amount1OutTokens, status.token1.decimals);

  console.log("Broadcasting terminal-only push");
  console.log(`- transfer: ${transferAmountTokens} ${status.sellTokenMeta.symbol} -> pair`);
  console.log(`- swap outputs: amount0Out=${amount0OutTokens}, amount1Out=${amount1OutTokens}`);

  const transferTx = await token.transfer(STOP_ORDER_CONFIG.pairAddress, transferAmount);
  console.log(`- transfer tx: ${shortHash(transferTx.hash)}`);
  await transferTx.wait();

  const swapTx = await pair.swap(amount0Out, amount1Out, env.CLIENT_WALLET, "0x");
  console.log(`- swap tx: ${shortHash(swapTx.hash)}`);
  await swapTx.wait();
}

async function manualExecute({ providerSepolia, env, orderId }) {
  const wallet = new ethers.Wallet(env.DESTINATION_PRIVATE_KEY, providerSepolia);
  const callback = new ethers.Contract(STOP_ORDER_CONFIG.callbackAddress, callbackAbi, wallet);
  const tx = await callback.manualExecuteStopOrder(orderId);
  console.log(`- manual execute tx: ${shortHash(tx.hash)}`);
  await tx.wait();
}

async function cancelOrder({ providerSepolia, env, orderId }) {
  const wallet = new ethers.Wallet(env.DESTINATION_PRIVATE_KEY, providerSepolia);
  const callback = new ethers.Contract(STOP_ORDER_CONFIG.callbackAddress, callbackAbi, wallet);
  const tx = await callback.cancelStopOrder(orderId);
  console.log(`- cancel tx: ${shortHash(tx.hash)}`);
  await tx.wait();
}

async function prepareRepairFlow({ providerSepolia, providerLasna, env, args, status, evidence }) {
  const willRepairSubscriptions = true;
  const willRearm = needsRearm(status);
  const willPush = args.action === "repair-and-push";
  const willFundDebt = args.action === "repair-and-push" && status.debtWei > 0n;

  if (args.dryRun) {
    console.log("Dry run mode: no transactions will be sent");
    printRepairPlan(status, { willFundDebt, willRepairSubscriptions, willRearm, willPush });
    return { status, evidence, verdict: "dry-run" };
  }

  if (willFundDebt) {
    console.log("Funding current Reactive and covering debt");
    await fundAndCoverDebt({
      providerLasna,
      env,
      fundAmountNative: args.fundAmountNative,
      reactiveAddress: status.reactiveAddress
    });
  } else if (args.action === "repair-and-push" && status.debtWei === 0n) {
    console.log("Debt already clear; skipping fund/coverDebt");
  }

  console.log("Repairing subscriptions");
  await repairSubscriptions({
    providerLasna,
    env,
    reactiveAddress: status.reactiveAddress
  });

  let activeReactiveAddress = status.reactiveAddress;
  if (willRearm) {
    console.log("Refreshing Reactive by deploying a fresh order-specific instance");
    activeReactiveAddress = await rearmReactive({ providerLasna, status, env });
  } else {
    console.log("Tracked order already aligned; skipping re-arm");
  }

  if (willPush) {
    await pushSync({
      providerSepolia,
      env,
      status,
      transferAmountTokens: args.transferAmountTokens,
      amount0OutTokens: args.amount0OutTokens,
      amount1OutTokens: args.amount1OutTokens
    });
  }

  const finalStatus = await fetchStatus({
    providerSepolia,
    providerLasna,
    env,
    orderId: status.resolvedOrderId,
    reactiveAddress: activeReactiveAddress
  });
  const finalEvidence = await fetchRecentEvidence({
    providerSepolia,
    providerLasna,
    orderId: status.resolvedOrderId,
    reactiveAddress: activeReactiveAddress
  });

  const outcome = evaluateRepairOutcome({
    initialStatus: status,
    initialEvidence: evidence,
    finalStatus,
    finalEvidence,
    willPush
  });

  console.log("\nAfter");
  printStatus(finalStatus, finalEvidence);
  console.log(`Repair verdict: ${outcome.verdict}`);
  console.log(`- new trigger seen: ${outcome.triggerSeen}`);
  console.log(`- callback left Created: ${outcome.callbackLeftCreated}`);
  console.log(`- callback state changed: ${outcome.callbackStateChanged}`);
  if (!finalStatus.runtimeCheck.matchesLocalRuntime) {
    console.log("- runtime mismatch warning: on-chain reactive bytecode does not match the local artifact");
  }
  if (willPush && !outcome.success) {
    console.log("- repair verdict detail: subscription repair did not restore delivery");
  }

  return { status: finalStatus, evidence: finalEvidence, verdict: outcome.verdict, reactiveAddress: activeReactiveAddress };
}

async function runFreshRepairFlow({ providerSepolia, providerLasna, env, args, status }) {
  if (args.dryRun) {
    console.log("Dry run mode: no transactions will be sent");
    console.log("Fresh repair plan");
    console.log("- deploy a fresh Reactive on Lasna using the local runtime");
    console.log("- call repairSubscriptions() on the fresh Reactive");
    console.log("- bake the target order into the constructor so ReactVM and RN start aligned");
    console.log(`- Sepolia push action: transfer ${status.sellTokenMeta.symbol} and swap to perturb the pair`);
    return { status, evidence: null, verdict: "dry-run", reactiveAddress: null };
  }

  console.log("Deploying fresh Reactive for repair flow");
  const freshAddress = await deployFreshReactive({ providerLasna, status, env });

  const freshStatus = await fetchStatus({
    providerSepolia,
    providerLasna,
    env,
    orderId: status.resolvedOrderId,
    reactiveAddress: freshAddress
  });
  const freshEvidence = await fetchRecentEvidence({
    providerSepolia,
    providerLasna,
    orderId: status.resolvedOrderId,
    reactiveAddress: freshAddress
  });

  console.log("\nFresh Reactive before push");
  printStatus(freshStatus, freshEvidence);

  await pushSync({
    providerSepolia,
    env,
    status: freshStatus,
    transferAmountTokens: args.transferAmountTokens,
    amount0OutTokens: args.amount0OutTokens,
    amount1OutTokens: args.amount1OutTokens
  });

  const finalStatus = await fetchStatus({
    providerSepolia,
    providerLasna,
    env,
    orderId: status.resolvedOrderId,
    reactiveAddress: freshAddress
  });
  const finalEvidence = await fetchRecentEvidence({
    providerSepolia,
    providerLasna,
    orderId: status.resolvedOrderId,
    reactiveAddress: freshAddress
  });
  const outcome = evaluateRepairOutcome({
    initialStatus: freshStatus,
    initialEvidence: freshEvidence,
    finalStatus,
    finalEvidence,
    willPush: true
  });

  console.log("\nFresh Reactive after push");
  printStatus(finalStatus, finalEvidence);
  console.log(`Fresh repair verdict: ${outcome.verdict}`);
  console.log(`- new trigger seen: ${outcome.triggerSeen}`);
  console.log(`- callback left Created: ${outcome.callbackLeftCreated}`);
  console.log(`- callback state changed: ${outcome.callbackStateChanged}`);
  if (!outcome.success) {
    console.log("- fresh repair verdict detail: fresh deployment still did not restore delivery");
  }

  return { status: finalStatus, evidence: finalEvidence, verdict: outcome.verdict, reactiveAddress: freshAddress };
}

async function main() {
  const env = readEnvFile(envPath);
  const args = parseArgs(process.argv.slice(2));
  const providerSepolia = new ethers.JsonRpcProvider(env.DESTINATION_RPC);
  const providerLasna = new ethers.JsonRpcProvider(env.REACTIVE_RPC);

  const initialStatus = await fetchStatus({
    providerSepolia,
    providerLasna,
    env,
    orderId: args.orderId ? Number(args.orderId) : null
  });
  const initialEvidence = await fetchRecentEvidence({
    providerSepolia,
    providerLasna,
    orderId: initialStatus.resolvedOrderId
  });

  console.log("Before");
  printStatus(initialStatus, initialEvidence);

  if (args.action === "rearm") {
    console.log("Re-arming current Reactive");
    await rearmReactive({ providerLasna, status: initialStatus, env });
  }

  if (args.action === "fund-cover") {
    console.log("Funding current Reactive and covering debt");
    await fundAndCoverDebt({
      providerLasna,
      env,
      fundAmountNative: args.fundAmountNative
    });
  }

  let activeReactiveAddress = STOP_ORDER_CONFIG.reactiveAddress;
  if (args.action === "deploy-fresh-reactive") {
    console.log("Deploying fresh Reactive for comparison");
    activeReactiveAddress = await deployFreshReactive({ providerLasna, status: initialStatus, env });
    console.log(`- note: fresh reactive is ${activeReactiveAddress}`);
  }

  if (args.action === "repair-subscriptions" || args.action === "repair-and-push") {
    await prepareRepairFlow({
      providerSepolia,
      providerLasna,
      env,
      args,
      status: initialStatus,
      evidence: initialEvidence
    });
    return;
  }

  if (args.action === "repair-fresh-and-push") {
    await runFreshRepairFlow({
      providerSepolia,
      providerLasna,
      env,
      args,
      status: initialStatus
    });
    return;
  }

  if (args.action === "manual-execute") {
    console.log("Executing manual fallback on callback contract");
    await manualExecute({
      providerSepolia,
      env,
      orderId: initialStatus.resolvedOrderId
    });

    const finalStatus = await fetchStatus({
      providerSepolia,
      providerLasna,
      env,
      orderId: initialStatus.resolvedOrderId,
      reactiveAddress: activeReactiveAddress
    });
    const finalEvidence = await fetchRecentEvidence({
      providerSepolia,
      providerLasna,
      orderId: initialStatus.resolvedOrderId,
      reactiveAddress: activeReactiveAddress
    });

    console.log("\nAfter manual execute");
    printStatus(finalStatus, finalEvidence);
    return;
  }

  if (args.action === "cancel") {
    console.log("Cancelling current callback order");
    await cancelOrder({
      providerSepolia,
      env,
      orderId: initialStatus.resolvedOrderId
    });

    const finalStatus = await fetchStatus({
      providerSepolia,
      providerLasna,
      env,
      orderId: initialStatus.resolvedOrderId,
      reactiveAddress: activeReactiveAddress
    });
    const finalEvidence = await fetchRecentEvidence({
      providerSepolia,
      providerLasna,
      orderId: initialStatus.resolvedOrderId,
      reactiveAddress: activeReactiveAddress
    });

    console.log("\nAfter cancel");
    printStatus(finalStatus, finalEvidence);
    return;
  }

  if (args.action === "push" || args.action === "rearm" || args.action === "deploy-fresh-reactive" || args.action === "fund-cover") {
    await pushSync({
      providerSepolia,
      env,
      status: initialStatus,
      transferAmountTokens: args.transferAmountTokens,
      amount0OutTokens: args.amount0OutTokens,
      amount1OutTokens: args.amount1OutTokens
    });

    const finalStatus = await fetchStatus({
      providerSepolia,
      providerLasna,
      env,
      orderId: initialStatus.resolvedOrderId,
      reactiveAddress: activeReactiveAddress
    });
    const finalEvidence = await fetchRecentEvidence({
      providerSepolia,
      providerLasna,
      orderId: initialStatus.resolvedOrderId,
      reactiveAddress: activeReactiveAddress
    });

    console.log("\nAfter");
    printStatus(finalStatus, finalEvidence);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
