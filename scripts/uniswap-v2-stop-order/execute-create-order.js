#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../..");
const envPath = path.join(projectRoot, ".env");
const frontendConfigPath = path.join(projectRoot, "src/demos/uniswap-v2-stop-order/frontend/demo-config.js");

const callbackAbi = [
  "function createStopOrder(address,bool,uint256,uint256,uint256) returns (uint256)",
  "function nextOrderId() view returns (uint256)"
];

const reactiveAbi = [
  "function repairSubscriptions()"
];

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

function requireEnv(env, keys) {
  const missing = keys.filter((key) => !env[key]);
  if (missing.length) {
    throw new Error(`Missing required environment values: ${missing.join(", ")}`);
  }
}

function normalizeKey(value) {
  return value.startsWith("0x") ? value : `0x${value}`;
}

function normalizeAddress(value) {
  return ethers.getAddress(value.toLowerCase());
}

function writeFrontendConfig({
  callbackAddress,
  reactiveAddress,
  pairAddress,
  tokenAddress,
  destinationRpc,
  reactiveRpc,
  coefficient,
  threshold,
  sellToken0,
  amountTokens,
  baselineReserve0 = "10",
  baselineReserve1 = "10"
}) {
  const contents = `export const STOP_ORDER_CONFIG = {
  callbackAddress: "${callbackAddress.toLowerCase()}",
  reactiveAddress: "${reactiveAddress.toLowerCase()}",
  pairAddress: "${pairAddress.toLowerCase()}",
  tokenAddress: "${(tokenAddress || "").toLowerCase()}",
  systemContractAddress: "0x0000000000000000000000000000000000ffffff",
  destinationRpc: "${destinationRpc}",
  reactiveRpc: "${reactiveRpc}",
  destinationChainId: "11155111",
  reactiveChainId: "5318007",
  reactiveChainName: "Lasna",
  amountTokens: "${amountTokens}",
  coefficient: "${coefficient}",
  threshold: "${threshold}",
  sellToken0: ${sellToken0},
  baselineReserve0: "${baselineReserve0}",
  baselineReserve1: "${baselineReserve1}"
};

if (typeof window !== "undefined") {
  window.STOP_ORDER_CONFIG = STOP_ORDER_CONFIG;
}
`;

  fs.writeFileSync(frontendConfigPath, contents);
}

async function main() {
  const env = {
    ...readEnvFile(envPath),
    ...process.env
  };

  requireEnv(env, [
    "DESTINATION_RPC",
    "DESTINATION_PRIVATE_KEY",
    "REACTIVE_RPC",
    "REACTIVE_PRIVATE_KEY",
    "CALLBACK_ADDR",
    "PAIR_ADDR",
    "CLIENT_WALLET",
    "SELL_TOKEN0",
    "ORDER_AMOUNT",
    "COEFFICIENT",
    "THRESHOLD"
  ]);

  const destinationProvider = new ethers.JsonRpcProvider(env.DESTINATION_RPC);
  const reactiveProvider = new ethers.JsonRpcProvider(env.REACTIVE_RPC);
  const destinationWallet = new ethers.Wallet(normalizeKey(env.DESTINATION_PRIVATE_KEY), destinationProvider);
  const reactiveWallet = new ethers.Wallet(normalizeKey(env.REACTIVE_PRIVATE_KEY), reactiveProvider);
  const callbackAddress = normalizeAddress(env.CALLBACK_ADDR);
  const pairAddress = normalizeAddress(env.PAIR_ADDR);
  const clientWallet = normalizeAddress(env.CLIENT_WALLET);
  const tokenAddress = env.TOKEN_ADDR ? normalizeAddress(env.TOKEN_ADDR) : "";

  const callback = new ethers.Contract(callbackAddress, callbackAbi, destinationWallet);
  const nextOrderIdBefore = await callback.nextOrderId();

  console.log("Creating stop order on Sepolia...");
  const createTx = await callback.createStopOrder(
    pairAddress,
    env.SELL_TOKEN0 === "true",
    BigInt(env.ORDER_AMOUNT),
    BigInt(env.COEFFICIENT),
    BigInt(env.THRESHOLD)
  );
  console.log(`- create tx: ${createTx.hash}`);
  await createTx.wait();

  const nextOrderIdAfter = await callback.nextOrderId();
  const orderId = nextOrderIdAfter - 1n;
  if (nextOrderIdAfter !== nextOrderIdBefore + 1n) {
    throw new Error(`Unexpected nextOrderId progression: before=${nextOrderIdBefore} after=${nextOrderIdAfter}`);
  }

  console.log(`Deploying order-specific Reactive for order ${orderId} on Lasna...`);
  const artifact = JSON.parse(
    fs.readFileSync(
      path.join(projectRoot, "out/UniswapDemoStopOrderReactive.sol/UniswapDemoStopOrderReactive.json"),
      "utf8"
    )
  );
  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode.object, reactiveWallet);
  const reactive = await factory.deploy(
    pairAddress,
    callbackAddress,
    orderId,
    clientWallet,
    env.SELL_TOKEN0 === "true",
    BigInt(env.COEFFICIENT),
    BigInt(env.THRESHOLD),
    { value: ethers.parseEther("0.1") }
  );
  const deployTx = reactive.deploymentTransaction();
  console.log(`- reactive deploy tx: ${deployTx.hash}`);
  await reactive.waitForDeployment();
  const reactiveAddress = await reactive.getAddress();

  console.log("Repairing subscriptions explicitly...");
  const reactiveWritable = new ethers.Contract(reactiveAddress, reactiveAbi, reactiveWallet);
  const repairTx = await reactiveWritable.repairSubscriptions();
  console.log(`- repair tx: ${repairTx.hash}`);
  await repairTx.wait();

  writeFrontendConfig({
    callbackAddress,
    reactiveAddress,
    pairAddress,
    tokenAddress,
    destinationRpc: env.DESTINATION_RPC,
    reactiveRpc: env.REACTIVE_RPC,
    coefficient: env.COEFFICIENT,
    threshold: env.THRESHOLD,
    sellToken0: env.SELL_TOKEN0 === "true",
    amountTokens: env.AMOUNT_TOKENS || "1",
    baselineReserve0: env.BASELINE_RESERVE0 || "10",
    baselineReserve1: env.BASELINE_RESERVE1 || "10"
  });

  console.log("");
  console.log("Order created and reactive deployed.");
  console.log(`export ORDER_ID=${orderId}`);
  console.log(`export REACTIVE_ADDR=${reactiveAddress}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
