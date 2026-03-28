import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

export const ACTION_DEFAULTS = {
  transferAmountTokens: "0.02",
  amount0OutTokens: "0",
  amount1OutTokens: "0.005"
};

export function sanitizeEnvSnapshot(env) {
  return Object.fromEntries(
    Object.entries(env).map(([key, value]) => [
      key,
      key.includes("PRIVATE_KEY") ? "[redacted]" : value
    ])
  );
}

export function readEnvFile(envPath) {
  if (!fs.existsSync(envPath)) {
    throw new Error(`Missing .env file at ${envPath}`);
  }

  const contents = fs.readFileSync(envPath, "utf8");
  const entries = contents
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((line) => !line.trim().startsWith("#"))
    .map((line) => {
      const [key, ...rest] = line.split("=");
      return [key.trim(), rest.join("=").trim()];
    });

  return Object.fromEntries(entries);
}

export function requireEnv(env, keys) {
  const missing = keys.filter((key) => !env[key]);
  if (missing.length) {
    throw new Error(`Missing required environment values: ${missing.join(", ")}`);
  }
}

export function buildActionPreview(actionType, params) {
  if (actionType === "create-order") {
    return {
      title: "Preview create stop order",
      summary: `Create one stop order on ${shortAddress(params.callbackAddress)} for pair ${shortAddress(params.pairAddress)} using amount ${params.amountTokens || params.amount}, coefficient ${params.coefficient}, and threshold ${params.threshold}.`,
      riskLevel: "medium",
      checklist: [
        "Verify the pair and sell token match the current deployment.",
        "Verify the order amount and threshold before broadcasting.",
        "Approve the callback contract first if allowance is missing."
      ]
    };
  }

  return {
    title: "Preview trigger demo",
    summary: `Run the automatic trigger workflow for pair ${shortAddress(params.pairAddress)}. The service will read the live order and reserves, compute the required pair movement, and submit the qualifying transfer and swap on-chain. If the threshold is satisfied but Reactive does not continue, the local control service will auto-complete the callback path with the fallback executor.`,
    riskLevel: "high",
    checklist: [
      "This will perturb reserves on-chain using the latest live state.",
      "The trigger size is computed automatically from the current pair reserves and threshold.",
      "Expect the pair ratio and observed price to change immediately.",
      "The fallback executor only runs when the threshold is met and the callback order still has not advanced."
    ]
  };
}

export function buildCreateOrderCommand({
  callbackAddress,
  pairAddress,
  sellToken0,
  amount,
  coefficient,
  threshold
}) {
  return [
    "cast",
    "send",
    callbackAddress,
    "createStopOrder(address,bool,uint256,uint256,uint256)",
    pairAddress,
    String(sellToken0),
    String(amount),
    String(coefficient),
    String(threshold)
  ];
}

export function buildCreateOrderWorkflowCommand() {
  return [
    "node",
    "scripts/uniswap-v2-stop-order/execute-create-order.js"
  ];
}

export function buildTriggerDemoWorkflowCommand() {
  return [
    "node",
    "scripts/uniswap-v2-stop-order/execute-trigger-demo.js"
  ];
}

export function buildManualExecuteCommand({ callbackAddress, orderId }) {
  return [
    "cast",
    "send",
    callbackAddress,
    "manualExecuteStopOrder(uint256)",
    String(orderId)
  ];
}

export function withCastConnection(command, rpcUrl, privateKey) {
  return [
    ...command.slice(0, 4),
    "--rpc-url",
    rpcUrl,
    "--private-key",
    privateKey,
    ...command.slice(4)
  ];
}

export function shortAddress(value = "") {
  if (!value) return "unknown";
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}

export function parseTransactionHashes(output) {
  return [...output.matchAll(/0x[a-fA-F0-9]{64}/g)].map((match) => match[0]);
}

export function parseHexUint(hexValue) {
  return BigInt(hexValue).toString();
}

export function parseLabeledValue(output, label) {
  const match = output.match(new RegExp(`^export ${label}=(.+)$`, "m"));
  return match ? match[1].trim() : null;
}

export async function runCommand(command, options = {}) {
  const [bin, ...args] = command;

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);

    child.on("close", (code) => {
      const payload = {
        code,
        stdout,
        stderr,
        txHashes: parseTransactionHashes(`${stdout}\n${stderr}`)
      };

      if (code === 0) {
        resolve(payload);
        return;
      }

      reject(new Error(stderr || stdout || `Command failed with code ${code}`));
    });
  });
}

export function createActionRecord(id, actionType, preview, params) {
  return {
    id,
    actionType,
    preview,
    params,
    status: "pending",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    steps: [],
    txHashes: [],
    error: null
  };
}

export function projectRootFromFrontend(frontendDir) {
  return path.resolve(frontendDir, "../../../..");
}
