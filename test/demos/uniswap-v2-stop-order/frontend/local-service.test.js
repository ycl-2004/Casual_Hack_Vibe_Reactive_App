import test from "node:test";
import assert from "node:assert/strict";

import {
  buildActionPreview,
  buildCreateOrderCommand,
  buildManualExecuteCommand,
  buildTriggerDemoWorkflowCommand,
  sanitizeEnvSnapshot
} from "../../../../src/demos/uniswap-v2-stop-order/frontend/local-service-runtime.js";

test("buildActionPreview summarizes trigger execution without exposing secrets", () => {
  const preview = buildActionPreview("trigger-demo", {
    pairAddress: "0xpair",
    tokenAddress: "0xtoken",
    experimentTokenAddress: "0xinput",
    transferAmount: "0.02",
    amount0Out: "0",
    amount1Out: "0.005"
  });

  assert.equal(preview.title, "Preview trigger demo");
  assert.match(preview.summary, /pair/i);
  assert.match(preview.summary, /auto-complete the callback path/i);
  assert.doesNotMatch(preview.summary, /secret|private/i);
  assert.equal(preview.riskLevel, "high");
  assert.match(preview.checklist.at(-1), /fallback executor/i);
});

test("buildCreateOrderCommand maps UI params to cast send arguments", () => {
  const command = buildCreateOrderCommand({
    callbackAddress: "0xcallback",
    pairAddress: "0xpair",
    sellToken0: true,
    amount: "1000000000000000000",
    coefficient: "10000",
    threshold: "9500"
  });

  assert.deepEqual(command.slice(0, 5), [
    "cast",
    "send",
    "0xcallback",
    "createStopOrder(address,bool,uint256,uint256,uint256)",
    "0xpair"
  ]);
  assert.equal(command.at(-1), "9500");
});

test("buildTriggerDemoWorkflowCommand targets the automatic trigger workflow script", () => {
  const command = buildTriggerDemoWorkflowCommand();

  assert.deepEqual(command, [
    "node",
    "scripts/uniswap-v2-stop-order/execute-trigger-demo.js"
  ]);
});

test("buildManualExecuteCommand targets callback fallback entrypoint", () => {
  const command = buildManualExecuteCommand({
    callbackAddress: "0xcallback",
    orderId: "9"
  });

  assert.deepEqual(command, [
    "cast",
    "send",
    "0xcallback",
    "manualExecuteStopOrder(uint256)",
    "9"
  ]);
});

test("sanitizeEnvSnapshot redacts private keys before returning config to UI", () => {
  const snapshot = sanitizeEnvSnapshot({
    DESTINATION_PRIVATE_KEY: "secret-a",
    REACTIVE_PRIVATE_KEY: "secret-b",
    DESTINATION_RPC: "https://rpc.example",
    CLIENT_WALLET: "0xclient"
  });

  assert.deepEqual(snapshot, {
    DESTINATION_PRIVATE_KEY: "[redacted]",
    REACTIVE_PRIVATE_KEY: "[redacted]",
    DESTINATION_RPC: "https://rpc.example",
    CLIENT_WALLET: "0xclient"
  });
});
