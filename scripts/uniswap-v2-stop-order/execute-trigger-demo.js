#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

import { findTriggerPlan } from "../../src/demos/uniswap-v2-stop-order/trigger-plan.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../..");
const envPath = path.join(projectRoot, ".env");

const callbackAbi = [
  "function getOrderView(uint256 orderId) view returns (uint256,address,address,bool,uint256,uint256,uint256,uint8,uint8)"
];

const pairAbi = [
  "function getReserves() view returns (uint112 reserve0,uint112 reserve1,uint32 blockTimestampLast)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function swap(uint256,uint256,address,bytes)"
];

const erc20Abi = [
  "function transfer(address,uint256) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)"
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

function normalizeAddress(value) {
  return ethers.getAddress(value.toLowerCase());
}

function normalizeKey(value) {
  return value.startsWith("0x") ? value : `0x${value}`;
}

async function tokenMeta(address, provider) {
  const token = new ethers.Contract(address, erc20Abi, provider);
  const [symbol, decimals] = await Promise.all([token.symbol(), token.decimals()]);
  return { symbol, decimals: Number(decimals), contract: token };
}

async function loadOrderConfig(env, provider) {
  const callback = new ethers.Contract(normalizeAddress(env.CALLBACK_ADDR), callbackAbi, provider);
  const orderId = Number(env.ORDER_ID ?? 0);
  const order = await callback.getOrderView(orderId);

  return {
    orderId,
    pairAddress: order[1],
    client: order[2],
    sellToken0: order[3],
    amount: order[4],
    coefficient: order[5],
    threshold: order[6],
    state: Number(order[7]),
    failureReason: Number(order[8])
  };
}

async function main() {
  const env = {
    ...readEnvFile(envPath),
    ...process.env
  };

  requireEnv(env, [
    "DESTINATION_RPC",
    "DESTINATION_PRIVATE_KEY",
    "CALLBACK_ADDR",
    "ORDER_ID",
    "CLIENT_WALLET"
  ]);

  const provider = new ethers.JsonRpcProvider(env.DESTINATION_RPC);
  const wallet = new ethers.Wallet(normalizeKey(env.DESTINATION_PRIVATE_KEY), provider);
  const order = await loadOrderConfig(env, provider);
  const pair = new ethers.Contract(order.pairAddress, pairAbi, wallet);
  const [reserves, token0Address, token1Address] = await Promise.all([
    pair.getReserves(),
    pair.token0(),
    pair.token1()
  ]);

  const inputTokenAddress = order.sellToken0 ? token0Address : token1Address;
  const [token0Meta, token1Meta, inputTokenMeta] = await Promise.all([
    tokenMeta(token0Address, provider),
    tokenMeta(token1Address, provider),
    tokenMeta(inputTokenAddress, provider)
  ]);
  const inputTokenWritable = new ethers.Contract(inputTokenAddress, erc20Abi, wallet);

  const triggerPlan = findTriggerPlan({
    sellToken0: order.sellToken0,
    coefficient: order.coefficient,
    threshold: order.threshold,
    reserve0: reserves.reserve0,
    reserve1: reserves.reserve1
  });

  console.log("Trigger demo plan");
  console.log(`- order id: ${order.orderId}`);
  console.log(`- pair: ${order.pairAddress}`);
  console.log(`- client: ${order.client}`);
  console.log(`- sell token side: ${order.sellToken0 ? "token0" : "token1"}`);
  console.log(`- current callback state: ${order.state}`);
  console.log(`- current failure reason: ${order.failureReason}`);
  console.log(`- reserve0: ${ethers.formatUnits(reserves.reserve0, token0Meta.decimals)} ${token0Meta.symbol}`);
  console.log(`- reserve1: ${ethers.formatUnits(reserves.reserve1, token1Meta.decimals)} ${token1Meta.symbol}`);
  console.log(`- observed before: ${triggerPlan.plan.observedPriceBefore.toString()}`);
  console.log(`- threshold: ${order.threshold.toString()}`);

  const balance = await inputTokenMeta.contract.balanceOf(normalizeAddress(env.CLIENT_WALLET));
  if (balance < triggerPlan.recommendedInputAmount) {
    throw new Error(
      `Wallet balance ${ethers.formatUnits(balance, inputTokenMeta.decimals)} ${inputTokenMeta.symbol} is below required trigger input ${ethers.formatUnits(triggerPlan.recommendedInputAmount, inputTokenMeta.decimals)} ${inputTokenMeta.symbol}`
    );
  }

  console.log(`- minimum input: ${ethers.formatUnits(triggerPlan.minimumInputAmount, inputTokenMeta.decimals)} ${inputTokenMeta.symbol}`);
  console.log(`- recommended input: ${ethers.formatUnits(triggerPlan.recommendedInputAmount, inputTokenMeta.decimals)} ${inputTokenMeta.symbol}`);
  console.log(`- amount0Out: ${ethers.formatUnits(triggerPlan.plan.amount0Out, token0Meta.decimals)} ${token0Meta.symbol}`);
  console.log(`- amount1Out: ${ethers.formatUnits(triggerPlan.plan.amount1Out, token1Meta.decimals)} ${token1Meta.symbol}`);
  console.log(`- projected observed after: ${triggerPlan.plan.observedPriceAfter.toString()}`);
  if (triggerPlan.status === "already_satisfied") {
    console.log("- threshold is already satisfied; this plan sends a minimal same-direction nudge so the pair emits a fresh qualifying Sync");
  }

  if (env.TRIGGER_DEMO_DRY_RUN === "1") {
    console.log("- dry run enabled; no transactions sent");
    return;
  }

  console.log("Sending calculated token transfer into the pair...");
  const transferTx = await inputTokenWritable.transfer(order.pairAddress, triggerPlan.recommendedInputAmount);
  console.log(`- transfer tx: ${transferTx.hash}`);
  await transferTx.wait();

  console.log("Executing calculated pair swap...");
  const swapTx = await pair.swap(
    triggerPlan.plan.amount0Out,
    triggerPlan.plan.amount1Out,
    normalizeAddress(env.CLIENT_WALLET),
    "0x"
  );
  console.log(`- swap tx: ${swapTx.hash}`);
  await swapTx.wait();

  const finalReserves = await pair.getReserves();
  const observedAfter = order.sellToken0
    ? (BigInt(finalReserves.reserve1) * BigInt(order.coefficient)) / BigInt(finalReserves.reserve0)
    : (BigInt(finalReserves.reserve0) * BigInt(order.coefficient)) / BigInt(finalReserves.reserve1);

  console.log("Post-trigger reserves");
  console.log(`- reserve0: ${ethers.formatUnits(finalReserves.reserve0, token0Meta.decimals)} ${token0Meta.symbol}`);
  console.log(`- reserve1: ${ethers.formatUnits(finalReserves.reserve1, token1Meta.decimals)} ${token1Meta.symbol}`);
  console.log(`- observed after: ${observedAfter.toString()}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
