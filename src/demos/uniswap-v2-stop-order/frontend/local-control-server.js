import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

import { STOP_ORDER_CONFIG } from "./demo-config.js";
import {
  ACTION_DEFAULTS,
  buildActionPreview,
  buildCreateOrderWorkflowCommand,
  buildTriggerDemoWorkflowCommand,
  buildManualExecuteCommand,
  createActionRecord,
  parseLabeledValue,
  parseHexUint,
  projectRootFromFrontend,
  readEnvFile,
  requireEnv,
  runCommand,
  sanitizeEnvSnapshot,
  withCastConnection
} from "./local-service-runtime.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = projectRootFromFrontend(__dirname);
const envPath = path.join(projectRoot, ".env");
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";

const actions = new Map();
let nextActionId = 1;
const fallbackPollAttempts = 5;
const fallbackPollDelayMs = 1500;

const callbackAbi = [
  "function getOrderView(uint256 orderId) view returns (uint256,address,address,bool,uint256,uint256,uint256,uint8,uint8)"
];

const pairAbi = [
  "function getReserves() view returns (uint112 reserve0,uint112 reserve1,uint32 blockTimestampLast)",
  "function token0() view returns (address)",
  "function token1() view returns (address)"
];

const erc20Abi = [
  "function decimals() view returns (uint8)"
];

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function json(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }

  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function currentEnv() {
  return {
    ...readEnvFile(envPath),
    ...process.env
  };
}

function serviceConfig() {
  const env = currentEnv();
  return {
    defaultConfig: {
      ...STOP_ORDER_CONFIG,
      clientWallet: env.CLIENT_WALLET || "",
      orderAmountWei: env.ORDER_AMOUNT || "",
      orderAmountTokens: STOP_ORDER_CONFIG.amountTokens || "1",
      triggerDefaults: {
        ...ACTION_DEFAULTS
      }
    },
    env: sanitizeEnvSnapshot({
      DESTINATION_RPC: env.DESTINATION_RPC,
      REACTIVE_RPC: env.REACTIVE_RPC,
      CLIENT_WALLET: env.CLIENT_WALLET,
      PAIR_ADDR: env.PAIR_ADDR,
      TOKEN_ADDR: env.TOKEN_ADDR,
      SYSTEM_CONTRACT_ADDR: env.SYSTEM_CONTRACT_ADDR,
      SELL_TOKEN0: env.SELL_TOKEN0,
      ORDER_AMOUNT: env.ORDER_AMOUNT,
      COEFFICIENT: env.COEFFICIENT,
      THRESHOLD: env.THRESHOLD,
      DESTINATION_PRIVATE_KEY: env.DESTINATION_PRIVATE_KEY,
      REACTIVE_PRIVATE_KEY: env.REACTIVE_PRIVATE_KEY
    }),
    actions: Array.from(actions.values()).slice(-8).reverse(),
    serviceHealth: {
      envLoaded: fs.existsSync(envPath),
      actionCount: actions.size
    }
  };
}

function actionParamsFromPayload(payload, env) {
  const normalizeAddress = (value, fallback = "") => {
    const candidate = value || fallback;
    if (!candidate) return "";
    try {
      return ethers.getAddress(candidate);
    } catch {
      try {
        return ethers.getAddress(candidate.toLowerCase());
      } catch {
        return candidate;
      }
    }
  };

  return {
    callbackAddress: normalizeAddress(payload.callbackAddress, STOP_ORDER_CONFIG.callbackAddress),
    reactiveAddress: normalizeAddress(payload.reactiveAddress, STOP_ORDER_CONFIG.reactiveAddress),
    pairAddress: normalizeAddress(payload.pairAddress, STOP_ORDER_CONFIG.pairAddress || env.PAIR_ADDR),
    tokenAddress: normalizeAddress(payload.tokenAddress, STOP_ORDER_CONFIG.tokenAddress || env.TOKEN_ADDR),
    experimentTokenAddress: normalizeAddress(payload.experimentTokenAddress || payload.tokenAddress, STOP_ORDER_CONFIG.tokenAddress || env.TOKEN_ADDR),
    clientWallet: normalizeAddress(payload.clientWallet, env.CLIENT_WALLET),
    sellToken0: payload.sellToken0 ?? (payload.sellToken0 === false ? false : String(env.SELL_TOKEN0 || STOP_ORDER_CONFIG.sellToken0) === "true"),
    amountTokens: payload.amountTokens,
    amount: payload.amount,
    coefficient: payload.coefficient || env.COEFFICIENT || STOP_ORDER_CONFIG.coefficient,
    threshold: payload.threshold || env.THRESHOLD || STOP_ORDER_CONFIG.threshold,
    transferAmountTokens: payload.transferAmountTokens,
    amount0OutTokens: payload.amount0OutTokens,
    amount1OutTokens: payload.amount1OutTokens,
    transferAmount: payload.transferAmount,
    amount0Out: payload.amount0Out,
    amount1Out: payload.amount1Out,
    orderId: payload.orderId
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function latestOrderId(params, env) {
  const command = [
    "cast",
    "call",
    params.callbackAddress,
    "nextOrderId()(uint256)",
    "--rpc-url",
    env.DESTINATION_RPC
  ];
  const result = await runCommand(command, { cwd: projectRoot, env: process.env });
  const nextId = parseHexUint(result.stdout.trim());
  return (BigInt(nextId) - 1n).toString();
}

async function fetchTriggerOutcome(params, env, orderId) {
  const provider = new ethers.JsonRpcProvider(env.DESTINATION_RPC);
  const callback = new ethers.Contract(params.callbackAddress, callbackAbi, provider);
  const pair = new ethers.Contract(params.pairAddress, pairAbi, provider);

  const [storedOrder] = await Promise.all([
    callback.getOrderView(orderId),
    provider.getBlockNumber()
  ]);
  const [reserves, token0Address, token1Address] = await Promise.all([
    pair.getReserves(),
    pair.token0(),
    pair.token1()
  ]);

  const [token0Decimals, token1Decimals] = await Promise.all([
    new ethers.Contract(token0Address, erc20Abi, provider).decimals(),
    new ethers.Contract(token1Address, erc20Abi, provider).decimals()
  ]);

  const reserve0 = Number(ethers.formatUnits(reserves.reserve0, Number(token0Decimals)));
  const reserve1 = Number(ethers.formatUnits(reserves.reserve1, Number(token1Decimals)));
  const coefficient = Number(storedOrder[5]);
  const threshold = Number(storedOrder[6]);
  const sellToken0 = Boolean(storedOrder[3]);
  const observedPrice = sellToken0
    ? (reserve1 * coefficient) / reserve0
    : (reserve0 * coefficient) / reserve1;

  return {
    callbackState: Number(storedOrder[7]),
    observedPrice,
    threshold,
    thresholdMet: observedPrice <= threshold
  };
}

async function maybeAutoCompleteTrigger(record, params, env, orderId) {
  for (let attempt = 0; attempt < fallbackPollAttempts; attempt += 1) {
    const outcome = await fetchTriggerOutcome(params, env, orderId);
    record.observedPrice = outcome.observedPrice;
    record.threshold = outcome.threshold;
    record.thresholdMet = outcome.thresholdMet;

    if (outcome.callbackState >= 3) {
      record.autoFallbackTriggered = false;
      record.autoFallbackReason = "callback-already-advanced";
      return;
    }

    if (outcome.thresholdMet) {
      const manualCommand = withCastConnection(
        buildManualExecuteCommand({
          callbackAddress: params.callbackAddress,
          orderId
        }),
        env.DESTINATION_RPC,
        env.DESTINATION_PRIVATE_KEY
      );
      const manualResult = await runCommand(manualCommand, { cwd: projectRoot, env: process.env });
      record.steps.push({ label: "manual-execute", ...manualResult });
      record.txHashes.push(...manualResult.txHashes);
      record.autoFallbackTriggered = true;
      record.autoFallbackReason = "threshold-met-reactive-stalled";
      return;
    }

    await wait(fallbackPollDelayMs);
  }

  record.autoFallbackTriggered = false;
  record.autoFallbackReason = "threshold-not-met";
}

async function executeAction(actionType, params, preview) {
  const env = currentEnv();
  const record = createActionRecord(`action-${nextActionId++}`, actionType, preview, params);
  actions.set(record.id, record);
  record.status = "running";

  try {
    if (actionType === "create-order") {
      requireEnv(env, ["DESTINATION_RPC", "DESTINATION_PRIVATE_KEY"]);
      const command = buildCreateOrderWorkflowCommand();
      const workflowEnv = {
        ...process.env,
        ...env,
        CALLBACK_ADDR: params.callbackAddress,
        PAIR_ADDR: params.pairAddress,
        TOKEN_ADDR: params.tokenAddress,
        SELL_TOKEN0: String(params.sellToken0),
        ORDER_AMOUNT: String(params.amount),
        AMOUNT_TOKENS: String(params.amountTokens),
        COEFFICIENT: String(params.coefficient),
        THRESHOLD: String(params.threshold)
      };
      const result = await runCommand(command, { cwd: projectRoot, env: workflowEnv });
      record.steps.push({ label: "create-order", ...result });
      record.txHashes.push(...result.txHashes);
      record.orderId = parseLabeledValue(result.stdout, "ORDER_ID") || await latestOrderId(params, env);
      record.reactiveAddress = parseLabeledValue(result.stdout, "REACTIVE_ADDR") || params.reactiveAddress;
    } else if (actionType === "trigger-demo") {
      requireEnv(env, ["DESTINATION_RPC", "DESTINATION_PRIVATE_KEY"]);
      const orderId = params.orderId || await latestOrderId(params, env);
      record.orderId = orderId;
      const command = buildTriggerDemoWorkflowCommand();
      const workflowEnv = {
        ...process.env,
        ...env,
        CALLBACK_ADDR: params.callbackAddress,
        PAIR_ADDR: params.pairAddress,
        TOKEN_ADDR: params.tokenAddress,
        CLIENT_WALLET: params.clientWallet,
        SELL_TOKEN0: String(params.sellToken0),
        COEFFICIENT: String(params.coefficient),
        THRESHOLD: String(params.threshold),
        ORDER_ID: String(orderId)
      };
      const result = await runCommand(command, { cwd: projectRoot, env: workflowEnv });
      record.steps.push({ label: "trigger-demo", ...result });
      record.txHashes.push(...result.txHashes);
      await maybeAutoCompleteTrigger(record, params, env, orderId);
    } else {
      throw new Error(`Unsupported action type: ${actionType}`);
    }

    record.status = "completed";
  } catch (error) {
    record.status = "failed";
    record.error = error.message;
  }

  record.finishedAt = new Date().toISOString();
  return record;
}

function safeStaticPath(requestPath) {
  const normalized = requestPath === "/" ? "/index.html" : requestPath;
  const candidate = path.normalize(path.join(__dirname, normalized));
  if (!candidate.startsWith(__dirname)) {
    return null;
  }
  return candidate;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);

    if (req.method === "GET" && url.pathname === "/api/config") {
      json(res, 200, serviceConfig());
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/state") {
      json(res, 200, serviceConfig());
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/actions/preview") {
      const body = await readRequestBody(req);
      const env = currentEnv();
      const params = actionParamsFromPayload(body, env);
      const preview = buildActionPreview(body.actionType, params);
      json(res, 200, { preview, params });
      return;
    }

    if (req.method === "POST" && /^\/api\/actions\/(create-order|trigger-demo)$/.test(url.pathname)) {
      const body = await readRequestBody(req);
      const env = currentEnv();
      const actionType = url.pathname.split("/").pop();
      const params = actionParamsFromPayload(body, env);
      const preview = buildActionPreview(actionType, params);
      const record = await executeAction(actionType, params, preview);
      json(res, record.status === "failed" ? 500 : 200, record);
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/actions/")) {
      const id = url.pathname.split("/").pop();
      const action = actions.get(id);
      if (!action) {
        json(res, 404, { error: "Action not found" });
        return;
      }
      json(res, 200, action);
      return;
    }

    const filePath = safeStaticPath(url.pathname);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    res.writeHead(200, { "content-type": mimeTypes[path.extname(filePath)] || "text/plain; charset=utf-8" });
    fs.createReadStream(filePath).pipe(res);
  } catch (error) {
    json(res, 500, { error: error.message });
  }
});

server.listen(port, host, () => {
  console.log(`Stop Order UI server running at http://${host}:${port}`);
});
